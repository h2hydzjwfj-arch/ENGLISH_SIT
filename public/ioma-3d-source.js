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

  function resize() {
    if (!renderer || !camera || !host) return;
    var w = Math.max(1, host.clientWidth);
    var h = Math.max(1, host.clientHeight);
    if (w < 2 || h < 2) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  }

  function animate(now) {
    if (!running) return;
    frame = window.requestAnimationFrame(animate);
    var dt = Math.min((now - (lastFrame || now)) / 1000, 0.05);
    lastFrame = now;
    if (mixer && !reduceMotion) mixer.update(dt);
    if (renderer && scene && camera) renderer.render(scene, camera);
  }

  function syncLoop() {
    var shouldRun = !!(isVisible && renderer && document.visibilityState !== 'hidden');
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
    play(STATES[currentState], false);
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
        host.appendChild(renderer.domElement);
        scene.add(new THREE.HemisphereLight(0xffffff, 0xb5c0b7, 2.1));
        var light = new THREE.DirectionalLight(0xffffff, 2.4);
        light.position.set(-2, 4, 6);
        scene.add(light);
        var fill = new THREE.DirectionalLight(0xffffff, 1);
        fill.position.set(3, 2, -3);
        scene.add(fill);

        var loader = new GLTFLoader();
        loader.load('/ioma_v2.glb', function (gltf) {
          var model = gltf.scene;
          scene.add(model);
          model.traverse(function (object) {
            if (object.isMesh || object.isSkinnedMesh) object.frustumCulled = false;
          });
          var box = new THREE.Box3().setFromObject(model);
          if (box.isEmpty()) throw new Error('The 3D model has no visible geometry');
          var center = box.getCenter(new THREE.Vector3());
          var size = box.getSize(new THREE.Vector3());
          resize();
          var fov = THREE.MathUtils.degToRad(camera.fov);
          var aspect = Math.max(camera.aspect, 0.1);
          var distance = Math.max(
            size.y / (2 * Math.tan(fov / 2)),
            size.x / (2 * Math.tan(fov / 2) * aspect)
          ) * 1.28;
          camera.position.set(center.x, center.y + size.y * 0.03, center.z + Math.max(0.5, distance));
          camera.lookAt(center);
          camera.updateProjectionMatrix();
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
          setState(currentState);
          syncLoop();
          resolve({ animations: Object.keys(actions), model: '/ioma_v2.glb' });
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
    syncLoop();
  }

  window.Ioma3D = {
    mount: mount,
    setState: setState,
    setVisible: setVisible,
    gesture: gesture
  };
})();