import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// The 3D runtime is deliberately separate from the assistant's chat and navigation logic.
// No AI provider or microphone credentials are needed to load and animate the character.
(function () {
  'use strict';
  if (window.Ioma3D) return;

  var mountPromise = null;
  var host = null;
  var renderer = null;
  var scene = null;
  var camera = null;
  var mixer = null;
  var actions = Object.create(null);
  var activeAction = null;
  var activeName = '';
  var currentState = 'idle';
  var isVisible = false;
  var running = false;
  var frame = 0;
  var lastFrame = 0;
  var observer = null;
  var hemiLight=null,keyLight=null,fillLight=null;
  function setTheme(theme){
    if(!renderer||!hemiLight||!keyLight||!fillLight)return;
    var dark=theme==='dark';
    hemiLight.color.setHex(dark?0xdbe8ff:0xf5f9ff);hemiLight.groundColor.setHex(dark?0x626873:0xc9d5e1);hemiLight.intensity=dark?1.45:1.85;
    keyLight.color.setHex(dark?0xe2edff:0xfffaf4);keyLight.intensity=dark?2.0:2.25;
    fillLight.color.setHex(0xbfdcff);fillLight.intensity=dark?1.25:0.85;
    renderer.toneMappingExposure=dark?1.02:1.12;
    if(fullBounds&&isVisible)resize();
  }
  var modelRoot = null, fullBounds = null, folded = false, firstFrame = null, lastWidth=0, lastHeight=0;
  var checkedPoses=Object.create(null);
  var zoomDistance=2,conversation=false,frameTarget=null,frameCurrent=null;
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var STATES = {
    idle: 'Idle',
    active: 'Listen',
    moving: 'Run',
    attentive: 'Listen',
    thinking: 'Shrug',
    speaking: 'Talk',
    happy: 'Celebrate',
    pointing: 'Point'
  };

  // Fit the actual geometry to BOTH viewport axes, including front-to-back depth.
  // Never compute a camera from the 1x1 hidden login container.
  function fitCamera(bounds, aspect, upperBody) {
    var center=bounds.getCenter(new THREE.Vector3()),size=bounds.getSize(new THREE.Vector3());
    var zoom=Math.max(1,Math.min(4,zoomDistance/(conversation?1.2:1)));
    // Zoom toward the head, not toward the model origin. At 2 the full figure is visible.
    var crop=upperBody?.58:Math.min(1,zoom/2);
    center.y=bounds.max.y-size.y*crop*.5;
    size.y*=crop;
    var tanV=Math.tan(THREE.MathUtils.degToRad(camera.fov/2)),tanH=tanV*Math.max(.01,aspect);
    var distance=Math.max(size.y*.5*1.14/tanV,size.x*.5*1.14/tanH)+size.z*.5;
    if(zoom>2)distance*=zoom/2;
    var verticalOffset=Math.min(size.y*.11,distance*.12);
    frameTarget={x:center.x,y:center.y,z:center.z,distance:Math.max(.1,distance),offset:verticalOffset,depth:size.z,height:bounds.max.y-bounds.min.y};
    camera.near=Math.max(.001,(frameTarget.distance-size.z*.5)*.035);
    camera.far=Math.max(camera.near+1,distance+size.z*2+frameTarget.height*2+1);
    if(!frameCurrent||reduceMotion){frameCurrent={...frameTarget};applyCamera(1);}
    camera.updateProjectionMatrix();
  }
  function applyCamera(alpha){
    if(!frameTarget||!frameCurrent)return;
    for(var k of ['x','y','z','distance','offset'])frameCurrent[k]+=(frameTarget[k]-frameCurrent[k])*alpha;
    camera.position.set(frameCurrent.x,frameCurrent.y+frameCurrent.offset,frameCurrent.z+frameCurrent.distance);
    camera.lookAt(frameCurrent.x,frameCurrent.y,frameCurrent.z);
  }

  function resize() {
    if (!renderer || !camera || !host) return false;
    var w=host.clientWidth,h=host.clientHeight;
    if(w<2||h<2||!host.getClientRects().length)return false;
    if(w!==lastWidth||h!==lastHeight){camera.aspect=w/h;renderer.setSize(w,h,false);lastWidth=w;lastHeight=h;}
    if(!fullBounds)return false;
    fitCamera(fullBounds,camera.aspect,folded);
    renderer.render(scene,camera);
    if(firstFrame){var resolve=firstFrame;firstFrame=null;resolve({animations:Object.keys(actions),model:'/ioma_v2.glb'});}
    return true;
  }

  function animate(now) {
    if (!running) return;
    frame = window.requestAnimationFrame(animate);
    var dt = Math.min((now - (lastFrame || now)) / 1000, 0.05);
    lastFrame = now;
    if (mixer && !reduceMotion) mixer.update(dt);
    applyCamera(reduceMotion?1:1-Math.exp(-dt*10));
    if (renderer && scene && camera) renderer.render(scene, camera);
  }

  function syncLoop() {
    var shouldRun = !!(isVisible && renderer && fullBounds && document.visibilityState !== 'hidden');
    if (shouldRun && !running) {
      running = true;
      lastFrame = 0;
      frame = window.requestAnimationFrame(animate);
    } else if (!shouldRun && running) {
      running = false;
      window.cancelAnimationFrame(frame);
      lastFrame = 0;
    }
  }

  function play(name, once) {
    if (!mixer || !actions[name] || reduceMotion) return false;
    if (activeName === name && !once) return true;
    var next = actions[name];
    if (activeAction && activeAction !== next) activeAction.stop();
    next.enabled = true;
    next.reset();
    next.setEffectiveTimeScale(name === 'Idle' ? 0.65 : 1);
    next.setEffectiveWeight(1);
    next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
    next.clampWhenFinished = !!once;
    next.stopFading();
    next.play();
    activeAction = next;
    activeName = name;
    return true;
  }

  function setState(state) {
    currentState = STATES[state] ? state : 'idle';
    var name=STATES[currentState];
    if(play(name,false)&&modelRoot&&fullBounds&&!checkedPoses[name]){
      checkedPoses[name]=true;
      mixer.update(0);modelRoot.updateMatrixWorld(true);
      var posed=new THREE.Box3().setFromObject(modelRoot,true);
      if(!posed.isEmpty()&&Number.isFinite(posed.min.x)&&Number.isFinite(posed.max.y)){fullBounds.union(posed);resize();}
    }
  }

  function gesture(name) {
    if (!actions[name]) return false;
    return play(name, true);
  }

  function mount(element) {
    if (mountPromise) return mountPromise;
    if (!element) return Promise.reject(new Error('No character container'));
    host = element;
    mountPromise = new Promise(function (resolve, reject) {
      try {
        scene = new THREE.Scene();
        camera = new THREE.PerspectiveCamera(34, 1, 0.01, 100);
        renderer = new THREE.WebGLRenderer({
          alpha: true, antialias: true, powerPreference: 'low-power'
        });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setClearColor(0x000000, 0);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.25;
        renderer.domElement.setAttribute('aria-hidden', 'true');
        renderer.domElement.addEventListener('webglcontextlost',function(event){event.preventDefault();isVisible=false;syncLoop();host.parentElement.classList.remove('ready');host.parentElement.classList.add('fallback');});
        renderer.domElement.addEventListener('webglcontextrestored',function(){isVisible=!!host.getClientRects().length;if(resize()){host.parentElement.classList.remove('fallback');host.parentElement.classList.add('ready');}syncLoop();});
        host.appendChild(renderer.domElement);
        hemiLight=new THREE.HemisphereLight(0xf5f9ff,0xc9d5e1,1.85);scene.add(hemiLight);
        keyLight=new THREE.DirectionalLight(0xfffaf4,2.25);keyLight.position.set(-2,4,6);scene.add(keyLight);
        fillLight=new THREE.DirectionalLight(0xbfdcff,.85);fillLight.position.set(3,2,-3);scene.add(fillLight);
        setTheme(document.documentElement.getAttribute('data-theme'));

        var loader = new GLTFLoader();
        loader.load('/ioma_v2.glb', function (gltf) {
          var model = gltf.scene;
          modelRoot=model;
          scene.add(model);
          model.traverse(function (object) {
            if (object.isMesh || object.isSkinnedMesh) object.frustumCulled = false;
          });
          model.updateMatrixWorld(true);
          var box = new THREE.Box3().setFromObject(model,true);
          if(box.isEmpty()||!Number.isFinite(box.min.x)||!Number.isFinite(box.max.y)){reject(new Error('The 3D model has no visible geometry'));return;}
          fullBounds=box.clone();
          mixer = new THREE.AnimationMixer(model);
          (gltf.animations || []).forEach(function (clip) {
            // Preserve bind-pose scale: malformed scale animation can stretch skinned limbs.
            var safe = clip.clone();
            safe.tracks = safe.tracks.filter(function(track) { return !/\.scale$/.test(track.name); });
            actions[clip.name] = mixer.clipAction(safe);
          });
          mixer.addEventListener('finished', function (event) {
            if (event.action === activeAction) {
              activeName = '';
              play(STATES[currentState] || 'Idle', false);
            }
          });
          // Capture the posed geometry as well as bind pose, with a stable camera envelope.
          setState(currentState);
          mixer.update(0);model.updateMatrixWorld(true);
          var posed=new THREE.Box3().setFromObject(model,true);
          if(!posed.isEmpty()&&Number.isFinite(posed.min.x)&&Number.isFinite(posed.max.y))fullBounds.union(posed);
          firstFrame=resolve;
          resize();syncLoop();
        }, undefined, function (error) {
          reject(error || new Error('Could not load model'));
        });
        if (window.ResizeObserver) {
          observer = new ResizeObserver(resize);
          observer.observe(host);
        } else {
          window.addEventListener('resize', resize);
        }
        document.addEventListener('visibilitychange', syncLoop);
        resize();
      } catch (error) {
        reject(error);
      }
    });
    return mountPromise;
  }

  function setVisible(visible) {
    isVisible = !!visible;
    if(isVisible)resize();
    syncLoop();
  }

  window.Ioma3D = {
    mount: mount,
    setState: setState,
    setVisible: setVisible,
    setTheme:setTheme,
    setZoom:function(value){zoomDistance=Math.max(1,Math.min(4,Number(value)||2));resize();},
    setConversation:function(value){conversation=!!value;resize();},
    setFolded: function(value){folded=!!value;resize();},
    gesture: gesture
  };
})();