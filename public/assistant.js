(function(){
'use strict';
if(window.IomaGuide)return;
const app=document.getElementById('app'),root=document.createElement('aside');
root.id='ioma-guide';root.hidden=true;root.setAttribute('aria-label','Ioma — преподаватель');
root.innerHTML='<div class="ioma-guide-dialog" aria-live="polite"><div class="ioma-guide-name">Ioma <span>Твой преподаватель</span></div><div class="ioma-guide-message"></div><div class="ioma-guide-actions"></div></div><div class="ioma-guide-stage" tabindex="0" role="group" aria-label="Переместить Ioma: перетащите персонажа или используйте стрелки"><div class="ioma-guide-ground"></div><div class="ioma-guide-model"></div><div class="ioma-guide-loading" role="status">Загрузка Ioma…</div></div>';
document.body.append(root);
const stage=root.querySelector('.ioma-guide-stage'),host=root.querySelector('.ioma-guide-model'),message=root.querySelector('.ioma-guide-message'),actions=root.querySelector('.ioma-guide-actions'),loading=root.querySelector('.ioma-guide-loading');
let pos={side:'right',y:.5},key='',queued=false,started=false,drag=null,modelReady=false,viewer=null,animations=[],busy=false;
try{const saved=JSON.parse(localStorage.getItem('ioma.guide.position.v1')||'null');if(saved)pos={side:saved.side==='left'?'left':'right',y:Math.max(0,Math.min(1,Number.isFinite(Number(saved.y))?Number(saved.y):.5))};}catch{}
function save(){try{localStorage.setItem('ioma.guide.position.v1',JSON.stringify(pos));}catch{}}
function layout(){
 if(root.hidden)return;
 const mobile=innerWidth<=800;
 document.body.classList.toggle('ioma-guide-left',!mobile&&pos.side==='left');
 if(mobile){root.style.top='auto';root.style.bottom='0';root.style.left='0';root.style.right='0';document.body.style.setProperty('--dock-measured',Math.ceil(root.getBoundingClientRect().height)+'px');}
 else{root.style.bottom='auto';root.style.left=pos.side==='left'?'calc(var(--sidebar-width) + 12px)':'auto';root.style.right=pos.side==='right'?'12px':'auto';root.style.top=(12+Math.max(0,innerHeight-root.offsetHeight-24)*pos.y)+'px';}
}
function moveMood(mood){
 if(!modelReady||!window.Ioma3D)return;
 // Only authored clips, no procedural scaling or limb stretching.
 window.Ioma3D.setState('idle');
 const preferred=mood==='happy'?['Celebrate','Wave']:mood==='pointing'?['Point','Shrug']:[];
 for(const clip of preferred){if(animations.includes(clip)&&window.Ioma3D.gesture(clip))break;}
}
function mount(){
 if(started)return;started=true;
 if(window.Ioma3D){
 window.Ioma3D.setVisible(true);window.Ioma3D.mount(host).then(info=>{animations=info?.animations||[];modelReady=true;loading.hidden=true;window.Ioma3D.setVisible(!root.hidden);window.Ioma3D.setState('idle');}).catch(fallback);
 }else fallback();
}
function fallback(){
 host.replaceChildren();customElements.whenDefined('model-viewer').then(()=>{viewer=document.createElement('model-viewer');viewer.setAttribute('src','/ioma_v2.glb');viewer.setAttribute('alt','Ioma');viewer.setAttribute('camera-orbit','0deg 75deg 105%');viewer.setAttribute('field-of-view','32deg');viewer.setAttribute('interaction-prompt','none');viewer.setAttribute('exposure','1');viewer.addEventListener('load',()=>{loading.hidden=true;},{once:true});viewer.addEventListener('error',()=>{loading.textContent='Модель недоступна. Уроки работают.';},{once:true});host.append(viewer);});
 loading.textContent='Загрузка 3D…';setTimeout(()=>{if(!loading.hidden)loading.textContent='Модель загружается. Можно продолжать урок.';},10000);
}
function sync(){
 const data=window.EnglishStudyAssistant?.guideMessage?.();
 const show=!!data;
 if(root.hidden===show){root.hidden=!show;document.body.classList.toggle('ioma-docked',show);if(!show)document.body.classList.remove('ioma-guide-left');if(modelReady)window.Ioma3D?.setVisible(show);}
 if(!show){key='';return;}
 if(!started)mount();
 if(data.key!==key||message.textContent!==data.text){
 key=data.key;message.textContent=data.text;actions.replaceChildren();
 for(const choice of data.choices||[]){const b=document.createElement('button');b.type='button';b.className=choice.id==='yes'||choice.id==='retry'?'primary-button':'secondary-button';b.dataset.choice=choice.id;b.textContent=choice.label;b.disabled=busy;actions.append(b);}
 moveMood(data.mood);
 }
 layout();
}
actions.addEventListener('click',async e=>{const b=e.target.closest('button[data-choice]');if(!b||busy||b.disabled)return;e.preventDefault();e.stopPropagation();busy=true;for(const el of actions.querySelectorAll('button'))el.disabled=true;try{await window.EnglishStudyAssistant.choose(b.dataset.choice);}catch(err){console.error('[Ioma choice]',err); }finally{busy=false;sync();for(const el of actions.querySelectorAll('button'))el.disabled=false;}});
function schedule(){if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;sync();});}
stage.addEventListener('pointerdown',e=>{if(innerWidth<=800||e.button!==0)return;drag={x:e.clientX,y:e.clientY,top:root.getBoundingClientRect().top,id:e.pointerId};stage.setPointerCapture(e.pointerId);stage.classList.add('dragging');});
stage.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;const space=Math.max(1,innerHeight-root.offsetHeight-24);pos.y=Math.max(0,Math.min(1,(drag.top+e.clientY-drag.y-12)/space));if(Math.abs(e.clientX-drag.x)>55){pos.side=e.clientX<innerWidth/2?'left':'right';}layout();});
function endDrag(){if(!drag)return;drag=null;stage.classList.remove('dragging');save();}
stage.addEventListener('pointerup',endDrag);stage.addEventListener('pointercancel',endDrag);stage.addEventListener('lostpointercapture',endDrag);
stage.addEventListener('keydown',e=>{if(innerWidth<=800||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home'].includes(e.key))return;e.preventDefault();if(e.key==='ArrowLeft')pos.side='left';if(e.key==='ArrowRight')pos.side='right';if(e.key==='ArrowUp')pos.y=Math.max(0,pos.y-.1);if(e.key==='ArrowDown')pos.y=Math.min(1,pos.y+.1);if(e.key==='Home')pos={side:'right',y:.5};layout();save();});
new MutationObserver(schedule).observe(app,{childList:true,subtree:true});
if(window.ResizeObserver)new ResizeObserver(()=>{if(!root.hidden)layout();}).observe(root);
window.addEventListener('resize',schedule);window.IomaGuide={sync};schedule();
})();