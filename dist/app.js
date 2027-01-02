'use strict';
const $=id=>document.getElementById(id);
const video=$('video'),frame=$('frame'),result=$('result'),paint=$('paint'),sheet=$('sheet');
const stocks=[
 ['컬러 400','400','#efb129','#b73914','따뜻한 색감과 부드러운 하이라이트'],
 ['데이라이트 100','100','#7ac0a0','#154942','맑은 푸른빛과 또렷한 대비'],
 ['모노 400','400','#d8d7d1','#363738','흑백 필름의 깊은 명암'],
 ['클리어 100','100','#a6d5ed','#205994','투명한 흰색과 맑은 피부색'],
 ['N DIGITAL 100','100','#c9cbca','#535f70','옅은 회색빛과 부드러운 살구색 피부톤']
];
let track,stream,source,worker,installEvent,notice,stroke,paused=false,waiting=false,job=0;
let mode='standby',film=0,timer=0,ev=0,focus={x:.48,y:.31},strokes=[],tool='point',saved=false,dirty=false;
let lens="p",aperture=1.4,liveEnabled=true,stopFinder=null,galleryPending=false,importing=false;
let planar=true,aiMode='full',liteField,fullField,fullTask,field=null,fullBusy=false;
let fullTimer=0,fullID=0,showMap=false;
const opticPrefs={p:{film:3,grain:14,power:75},s:{film:0,grain:35,power:75},l:{film:3,grain:10,power:75}};
function lensUI(){
 $('lens').textContent=lens.toUpperCase()+' 50';
 $('lens').setAttribute('aria-label',({p:'클리어 P',s:'클래식',l:'포트레이트 L 즈미룩스'})[lens]+' 모드, 렌즈 변경');
 $('lens').setAttribute('data-profile',lens.toUpperCase());
 for(const [id,value] of [['planar','p'],['classic','s'],['summilux','l']])$(id).setAttribute('aria-pressed',String(lens===value));
 $('fstop').textContent='F'+aperture;
 $('fstop').setAttribute('aria-label','조리개 F'+aperture);
 for(const n of stops50)$('f'+Math.round(n*10)).setAttribute('aria-pressed',String(aperture===n));
 $('liveToggle').setAttribute('aria-pressed',String(liveEnabled));$('liveToggle').textContent=liveEnabled?'켜짐':'꺼짐'
}
function switchLens(value){
 const old=opticPrefs[lens];
 old.film=film;old.grain=+$('grain').value;old.power=+$('power').value;
 lens=value;planar=value==='p';
 const pref=opticPrefs[value];$('grain').value=pref.grain;$('power').value=pref.power;
 lensUI();choose(pref.film);sheet.close()
}
$('lens').onclick=()=>modal('profiles','렌즈 선택');
$('planar').onclick=()=>switchLens('p');$('classic').onclick=()=>switchLens('s');$('summilux').onclick=()=>switchLens('l');
function irisPanel(open){
 show('apertures',open);$('fstop').setAttribute('aria-expanded',String(open));
 show('exposure',!open&&$('brushTools').hidden)
}
$('fstop').onclick=()=>{
 if(!$('brushTools').hidden){show('brushTools',false);pickTool('point')}
 irisPanel($('apertures').hidden)
};
for(const n of stops50)$('f'+Math.round(n*10)).onclick=()=>{
 aperture=n;lensUI();irisPanel(false);
 if(mode==='edit'){showMap=false;updateDepthUI();render()}
};
function runFinder(){
 stopFinder?.();stopFinder=null;
 if(mode!=='live'||!liveEnabled||aiMode==='off')return;
 const demo=window.location?.hash==='#live-check'&&!track;
 if(typeof startFinder!=='function'||typeof Worker==='undefined')return;
 stopFinder=startFinder(demo?$('poster'):video,$('preview'),()=>({
  zoom:demo?1:digitalZoom,ratio:frame.clientWidth/frame.clientHeight,focus,size:+$('size').value,
  power:+$('power').value,aperture,filter:video.style.filter,lux:lens==='l'
 }),()=>toast('실시간 심도 미지원 · 촬영 후 보케가 적용됩니다',3200))
}
$('liveToggle').onclick=()=>{liveEnabled=!liveEnabled;lensUI();runFinder()};
function updateDepthUI(){
 $('ai').textContent=fullBusy?'분석 중…':aiMode==='lite'?'AI 경량':aiMode==='full'?'AI 정밀':'AI 끔';
 $('ai').setAttribute('aria-label','심도 설정 · '+$('ai').textContent);
 for(const x of ['lite','full','off'])$('ai_'+x).setAttribute('aria-pressed',String(aiMode===x));
 show('mapBtn',mode==='edit'&&!!field);
 if(!field)showMap=false;
 show('depthMap',mode==='edit'&&showMap&&!!field);
 $('mapBtn').setAttribute('aria-pressed',String(showMap));
}
function drawMap(){
 const c=$('depthMap');
 if(!field||mode!=='edit')return;
 c.width=field.w;c.height=field.h;
 const pixels=new Uint8ClampedArray(4*field.data.length);
 field.data.forEach((z,i)=>{pixels[4*i]=pixels[4*i+1]=pixels[4*i+2]=z*255;pixels[4*i+3]=255});
 c.getContext('2d').putImageData(new ImageData(pixels,field.w,field.h),0,0)
}
$('mapBtn').onclick=()=>{
 showMap=!showMap;
 if(showMap){drawMap();toast('밝을수록 가까운 곳입니다')}
 else show('toast',false);
 updateDepthUI()
};
$('ai').onclick=()=>modal('depthOptions','심도 추정');
function downsample(w,h){
 const c=document.createElement('canvas');c.width=w;c.height=h;
 const ctx=c.getContext('2d');ctx.imageSmoothingQuality='high';ctx.drawImage(source,0,0,w,h);
 return ctx.getImageData(0,0,w,h).data
}
function clearAI(release=false){
 clearTimeout(fullTimer);fullID++;
 if(fullBusy||release){fullTask?.terminate();fullTask=null}
 fullBusy=false;showMap=false;
}
function applyAI(initial=false){
 clearAI();
 if(mode!=='edit'){updateDepthUI();runFinder();return}
 if(aiMode==='lite'){
  try{liteField??=normalizeDepth(LiteDepth.estimate(downsample(64,64)));field=liteField}
  catch{aiMode='off';field=null;toast('심도를 구할 수 없어 기본 보케를 적용합니다',3400);initial=false}
 }else if(aiMode==='off')field=null;
 else if(fullField)field=fullField;
 else return requestFull(initial);
 updateDepthUI();render(initial)
}
function makeDepthWorker(){
 const link=URL.createObjectURL(new Blob(['('+fullWorker.toString()+')()'],{type:'text/javascript'}));
 try{return new Worker(link)}finally{URL.revokeObjectURL(link)}
}
function requestFull(initial,serial=false){
 const key=++fullID;fullBusy=true;
 worker?.terminate();worker=null;sentField=null;rendering=false;job++;field=null;
 show('busy',false);$('shutter').disabled=true;$('message').textContent='';updateDepthUI();
 toast('정밀 AI 준비 중 · 최초 약 40MB',90000);
 const fallback=()=>{
  if(key!==fullID)return;
  if(!serial&&globalThis.crossOriginIsolated){
   clearAI(true);return requestFull(initial,true)
  }
  clearAI(true);aiMode='lite';applyAI(false);
  if(field)toast('정밀 모델을 실행하지 못해 경량 AI로 전환했어요.',4200)
 };
 try{
  fullTask??=makeDepthWorker();
  fullTask.onerror=fallback;
  fullTask.onmessage=({data})=>{
   if(data.id!==key||key!==fullID)return;
   if(data.stage){toast('AI가 사진 속 거리를 분석하고 있어요',90000);return}
   if(data.error){console.warn('Depth inference failed',data.reason);return fallback()}
   try{fullField=normalizeDepth(data)}catch{return fallback()}
   field=fullField;clearTimeout(fullTimer);fullBusy=false;show('toast',false);
   updateDepthUI();render(initial)
  };
  fullTimer=setTimeout(fallback,serial||!globalThis.crossOriginIsolated?90000:55000);
  const scale=518/Math.max(source.width,source.height),w=Math.max(1,Math.round(source.width*scale)),h=Math.max(1,Math.round(source.height*scale)),rgba=downsample(w,h);
  fullTask.postMessage({id:key,serial,rgba,w,h,mirror:window.location?.protocol==='https:'?new URL('./models/depth-v2-q8.onnx',window.location.href).href:null},[rgba.buffer])
 }catch{fallback()}
}
for(const option of ['lite','full','off'])$('ai_'+option).onclick=()=>{
 aiMode=option;sheet.close();show('toast',false);applyAI()
};
function resetProfile(){
 clearAI(true);aiMode='full';planar=true;lens='p';aperture=1.4;liveEnabled=true;irisPanel(false);
 Object.assign(opticPrefs.l,{film:3,grain:10,power:75});
 Object.assign(opticPrefs.p,{film:3,grain:14,power:75});
 Object.assign(opticPrefs.s,{film:0,grain:35,power:75});
 $('size').value=2;$('power').value=75;$('grain').value=14;$('light').value=0;
 lensUI();choose(3);applyAI()
}

const settings=()=>({field,planar,lux:lens==="l",aperture,film,ev,focus,strokes,power:+$('power').value,size:+$('size').value,grain:+$('grain').value});
function show(id,on){$(id).toggleAttribute('hidden',!on)}
function toast(msg,time=1850){clearTimeout(notice);$('toast').textContent=msg;show('toast',true);notice=setTimeout(()=>show('toast',false),time)}
function modal(id,title){
 for(const name of ['options','films','trouble','discard','profiles','depthOptions'])show(name,name===id);
 $('title').textContent=title;
 if(!sheet.open)sheet.showModal()
}
$('dismiss').onclick=()=>sheet.close();
sheet.onclick=e=>{if(e.target===sheet&&e.clientY<sheet.getBoundingClientRect().top)sheet.close()};
$('settings').onclick=()=>{show('editModes',mode==='edit');modal('options','카메라 설정')};
$('done').onclick=()=>sheet.close();
$('gridBtn').onclick=()=>{
 show('thirds',$('thirds').hidden);
 $('gridBtn').setAttribute('aria-pressed',String(!$('thirds').hidden))
};
$('timerBtn').onclick=()=>{
 timer=timer===0?3:timer===3?10:0;
 $('timerBtn').querySelector('small').textContent=timer||'';
 $('timerBtn').setAttribute('aria-label','타이머 '+(timer?timer+'초':'끔'));
 $('timerBtn').setAttribute('aria-pressed',String(!!timer));
 toast(timer?timer+'초 후 촬영':'타이머 끔')
};
function choose(f){
 film=f;const stock=stocks[f],btn=$('filmBtn');
 btn.style.setProperty('--film',stock[2]);btn.style.setProperty('--band',stock[3]);
 btn.querySelector('b').textContent=stock[1];$('filmName').textContent=stock[0];
 btn.setAttribute('data-stock',String(f));
 [...$('films').children].forEach((v,i)=>v.setAttribute('aria-pressed',i===f));
 adjust()
}
stocks.forEach(([name,num,color,band,desc],i)=>{
 const b=document.createElement('button');
 b.innerHTML='<span class="roll"><b>'+num+'</b></span><span>'+name+'<small>'+desc+'</small></span>';
 b.style.setProperty('--film',color);b.style.setProperty('--band',band);
 b.onclick=()=>{choose(i);sheet.close()};$('films').append(b)
});
$('filmBtn').onclick=()=>modal('films','필름 선택');
for(let i=0;i<=36;i++)$('ticks').append(document.createElement('i'));
function adjust(){
 ev=+$('light').value/3;
 $('ev').textContent='EV '+(ev>0?'+':'')+ev.toFixed(1);
 $('light').setAttribute('aria-valuetext',ev.toFixed(1)+' EV');
 $('exposure').style.setProperty('--pos',((ev+2)*25)+'%');
 $('powerValue').textContent=$('power').value+'%';$('grainValue').textContent=$('grain').value+'%';
 $('sizeValue').textContent=['','매우 좁게','좁게','중간','넓게','매우 넓게'][+$('size').value];
 const nPreview=planar?'brightness(1.085) contrast(.97) saturate(.93)':'contrast(.98) saturate(.88)';
 const filter='brightness('+Math.pow(2,ev*.5)+') '+['sepia(.09) saturate(1.04)','contrast(1.06) saturate(1.1)','grayscale(1) contrast(1.12)','brightness(1.085) saturate(1.06)',nPreview][film];
 video.style.filter=filter+(lens==='l'?' contrast(1.09) brightness(.94) saturate(1.03)':'');
 if(mode==='edit'){dirty=true;saved=false}
}
for(const id of ['power','grain','size','light']){
 $(id).oninput=adjust;
 $(id).onchange=()=>{if(!sheet.open&&mode==='edit')render()}
}
sheet.onclose=()=>{if(dirty&&mode==='edit')render()};
$('reset').onclick=resetProfile;
lensUI();choose(3);updateDepthUI();
function setFocus(p,animate=false){
 focus=p;const box=$('focus');
 box.style.left=100*p.x+'%';box.style.top=100*p.y+'%';
 if(animate)box.animate([{scale:1.25,opacity:.5},{scale:1,opacity:1}],{duration:210});
 if(mode==='live')focusCamera(p)
}
function layout(){
 const edit=mode==='edit',standby=mode==='standby';
 for(const id of ['start','standby','poster'])show(id,standby);
 show('resolution',edit);show('video',mode==='live');show('result',edit);show('paint',edit);
 for(const id of ['liveTools','torch','marks'])show(id,!edit);show('focus',mode==='live');
 for(const id of ['editTools','back','saveIcon'])show(id,edit);
 show('thirds',!edit&&$('gridBtn').getAttribute('aria-pressed')==='true');
 $('shutter').setAttribute('aria-label',edit?'JPEG 저장':standby?'카메라 켜기':'촬영');
 $('message').textContent=edit?'JPEG 저장':'';
 lensUI();updateDepthUI();
 frame.style.setProperty('--ratio',edit?source.width/source.height:mode==='live'&&matchMedia('(orientation:landscape) and (max-height:570px)').matches?4/3:.75);
 show('brushTools',false);irisPanel(false);pickTool('point')
}
window.addEventListener('resize',()=>{if(mode==='live')layout()});
function stop(){
 stopFinder?.();stopFinder=null;
 torchOn=false;$('torch').disabled=true;$('torch').setAttribute('aria-pressed','false');$('lamp').textContent='조명';
 cameraPrefs={};
 const old=stream;track=null;stream=null;video.srcObject=null;
 old?.getTracks().forEach(t=>t.stop())
}
function fail(msg){
 stop();mode='standby';layout();$('reason').textContent=msg;
 modal('trouble','카메라를 열 수 없어요')
}
const fixedZoom=50/24;
let digitalZoom=fixedZoom,torchOn=false,cameraPrefs={},pending=Promise.resolve(),points=null;
function applyCamera(t,delta){
 const task=async()=>{
  if(t!==track||!t||t.readyState==='ended')return false;
  const next={...cameraPrefs,...delta};
  try{
   await t.applyConstraints({advanced:[next]});
   if(t!==track)return false;
   cameraPrefs=next;return true
  }catch{return false}
 };
 pending=pending.then(task,task);
 return pending
}
async function configureCamera(t){
 const cap=t.getCapabilities?.()||{},range=cap.zoom;
 cameraPrefs={};digitalZoom=fixedZoom;
 if(range&&range.min<=fixedZoom&&range.max>=1){
  const hi=Math.min(range.max,fixedZoom);
  const zoom=range.step?range.min+Math.floor((hi-range.min)/range.step+1e-5)*range.step:hi;
  if(zoom>=1)await applyCamera(t,{zoom})
 }
 if(t!==track)return;
 const reported=t.getSettings?.().zoom;
 if(reported>0)digitalZoom=Math.max(1,fixedZoom/reported);
 video.style.transform='scale('+digitalZoom+')';
 if(cap.focusMode?.includes('continuous'))await applyCamera(t,{focusMode:'continuous'});
 if(t!==track)return;
 $('torch').disabled=!cap.torch;
}
$('torch').onclick=async()=>{
 const t=track;
 if(mode!=='live'||!t||waiting)return;
 const on=!torchOn;
 $('torch').disabled=true;
 const ok=await applyCamera(t,{torch:on});
 if(track!==t)return;
 $('torch').disabled=false;
 if(ok&&t.getSettings?.().torch===on){
  torchOn=on;$('torch').setAttribute('aria-pressed',String(on));
  $('lamp').textContent=on?'조명 켜짐':'조명'
 }else toast('이 카메라는 조명 제어를 지원하지 않아요.')
};
function focusCamera(p){
 const t=track;if(!t||!navigator.mediaDevices?.getSupportedConstraints?.().pointsOfInterest)return;
 const vw=video.videoWidth,vh=video.videoHeight;
 const scale=Math.max(frame.clientWidth/vw,frame.clientHeight/vh)*digitalZoom;
 if(!Number.isFinite(scale)||!scale)return;
 const x=.5+(p.x-.5)*frame.clientWidth/vw/scale,y=.5+(p.y-.5)*frame.clientHeight/vh/scale;
 applyCamera(t,{pointsOfInterest:[{x,y}]})
}
async function requestCamera(){
 if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia)throw Object.assign(Error(),{name:'SecurityError'});
 const base={facingMode:{exact:'environment'}};
 try{
  return await navigator.mediaDevices.getUserMedia({audio:false,video:{...base,width:{ideal:3840},height:{ideal:2880},aspectRatio:{ideal:4/3}}})
 }catch(e){
  if(e.name!=='OverconstrainedError'&&e.name!=='NotFoundError')throw e;
  const s=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1440}}});
  if(s.getVideoTracks()[0]?.getSettings?.().facingMode==='user'){
   s.getTracks().forEach(t=>t.stop());throw Object.assign(Error(),{name:'NotFoundError'})
  }
  return s
 }
}
async function start(){
 if(waiting||importing||picking||mode==='edit'||document.hidden)return;
 if(sheet.open)sheet.close();
 waiting=true;$('start').disabled=true;toast('후면 카메라 연결 중…',15000);
 try{
  stop();stream=await requestCamera();
  if(document.hidden||importing||mode==='edit'){stop();return}
  track=stream.getVideoTracks()[0];video.srcObject=stream;
  const target=track;await video.play();
  if(!track||target!==track)return;
  await configureCamera(target);
  if(!track||target!==track)return;
  target.onended=()=>{if(mode==='live'&&track===target){stop();mode='standby';layout();toast('카메라 연결이 종료됐어요')}};
  mode='live';layout();setFocus({x:.5,y:.5});runFinder();toast('피사체를 누른 뒤 셔터를 누르세요')
 }catch(e){
  if(importing||mode==='edit')return;
  show('toast',false);
  const reason={
   SecurityError:'카메라를 사용하려면 HTTPS로 배포된 주소를 Chrome에서 열어 주세요. 파일 미리보기에서는 카메라가 제한됩니다.',
   NotAllowedError:'Chrome의 사이트 설정에서 카메라 권한을 허용해 주세요. 다른 앱 안에서 열었다면 Chrome에서 직접 여세요.',
   NotFoundError:'후면 카메라를 확인할 수 없어요. 갤럭시의 Chrome에서 열어 주세요.',
   NotReadableError:'카메라를 사용 중인 다른 앱을 닫고 다시 시도해 주세요.'
  };
  if(mode!=='edit'&&!document.hidden)fail(reason[e.name]||'카메라에 연결하지 못했어요. Chrome에서 카메라 권한을 확인해 주세요.')
 }finally{waiting=false;$('start').disabled=false}
}
$('start').onclick=$('retry').onclick=start;

// Match the preview without interpolating pixels into a larger image.
// Keep a bounded memory footprint on mobile for sensors above 16 MP.
function photoGeometry(width,height,zoom,ratio,rotate=false){
 const w=rotate?height:width,h=rotate?width:height;
 const sw=Math.min(w,h*ratio)/zoom,sh=sw/ratio;
 const scale=Math.min(1,Math.sqrt(16000000/(sw*sh)));
 return {sw,sh,W:Math.max(1,Math.round(sw*scale)),H:Math.max(1,Math.round(sh*scale))}
}
function crop(image,width,height,zoom,ratio,rotate=false){
 const {sw,sh,W,H}=photoGeometry(width,height,zoom,ratio,rotate);
 const c=document.createElement('canvas');c.width=W;c.height=H;
 const g=c.getContext('2d',{willReadFrequently:true});
 g.imageSmoothingQuality='high';
 if(rotate){
  const ccw=globalThis.screen?.orientation?.angle===180||height>width;
  g.translate(W/2,H/2);g.rotate(ccw?-Math.PI/2:Math.PI/2);
  g.drawImage(image,(width-sh)/2,(height-sw)/2,sh,sw,-H/2,-W/2,H,W)
 }else g.drawImage(image,(width-sw)/2,(height-sh)/2,sw,sh,0,0,W,H);
 return c
}
async function deadline(p,ms){
 let handle;
 try{return await Promise.race([p,new Promise((_,reject)=>{handle=setTimeout(()=>reject(Error('timeout')),ms)})])}
 finally{clearTimeout(handle)}
}
async function stillBitmap(t){
 const camera=new ImageCapture(t);
 let options;
 try{
  const caps=await deadline(camera.getPhotoCapabilities(),1500);
  if(caps.imageWidth?.max>0&&caps.imageHeight?.max>0)
   options={imageWidth:caps.imageWidth.max,imageHeight:caps.imageHeight.max}
 }catch{}
 if(t!==track)throw Error('inactive');
 let blob;
 try{blob=await deadline(options?camera.takePhoto(options):camera.takePhoto(),9000)}
 catch(err){
  if(!options||t!==track||err.message==='timeout')throw err;
  blob=await deadline(camera.takePhoto(),6000)
 }
 return createImageBitmap(blob,{imageOrientation:'from-image'})
}
let picking=false;
let captureType='사진';
async function capture(){
 if(waiting||importing||mode!=='live'||!track)return;
 waiting=true;const t=track;
 try{
  for(let n=timer;n>0;n--){
   $('count').textContent=n;show('count',true);await new Promise(r=>setTimeout(r,1000));
   if(track!==t||mode!=='live')return
  }
  show('count',false);
  await pending;
  if(track!==t)return;
  const vw=video.videoWidth,vh=video.videoHeight;
  if(!vw||!vh)throw Error('empty');
  const ratio=frame.clientWidth>frame.clientHeight?4/3:3/4;
  const zoom=digitalZoom;
  let backup=crop(video,vw,vh,zoom,ratio);
  frame.animate([{opacity:.2},{opacity:1}],{duration:230});
  $('message').textContent='촬영 중';$('shutter').disabled=true;
  captureType='미리보기 대체';
  let bmp;
  if(window.ImageCapture){
   try{
    bmp=await stillBitmap(t);
    const rotate=(bmp.width>bmp.height)!==(vw>vh)&&bmp.width!==bmp.height;
    const {W,H}=photoGeometry(bmp.width,bmp.height,zoom,ratio,rotate);
    if(W*H>=backup.width*backup.height*.985){
     const high=crop(bmp,bmp.width,bmp.height,zoom,ratio,rotate);
     backup.width=1;backup=high;captureType='사진'
    }
   }catch{}finally{bmp?.close?.()}
  }
  if(mode==='live'&&t===track)edit(backup,focus)
 }catch{toast('촬영에 실패했어요. 다시 시도해 주세요.')}
 finally{show('count',false);waiting=false;if(mode!=='edit'){$('message').textContent='';$('shutter').disabled=false}}
}
function edit(c,p){
 clearAI();if(source&&source!==c)source.width=1;
 stop();worker?.terminate();worker=null;sentField=null;rendering=false;source=c;mode='edit';strokes=[];saved=false;clearTimeout(notice);show('toast',false);
 result.width=c.width;result.height=c.height;
 const previewScale=Math.min(1,1280/Math.max(c.width,c.height));
 paint.width=Math.round(c.width*previewScale);paint.height=Math.round(c.height*previewScale);
 $('resolution').textContent=captureType+' · '+c.width+' × '+c.height;
 result.getContext('2d').drawImage(c,0,0);layout();setFocus(p);fullField=liteField=field=null;applyAI(true)
}
let sentField,rendering=false;
function render(initial=false){
 if(fullBusy)return;
 if(mode!=='edit')return;
 dirty=false;saved=false;
 if(rendering){worker?.terminate();worker=null}
 const id=++job;rendering=true;
 show('busy',true);$('shutter').disabled=true;$('message').textContent='현상 중';
 const W=source.width,H=source.height;

 function finish(data){
  if(job!==id)return;
  rendering=false;show('busy',false);$('shutter').disabled=false;
  if(!data){worker?.terminate();worker=null;toast('현상에 실패해 원본을 표시합니다');result.getContext('2d').drawImage(source,0,0);$('message').textContent='원본 저장';return}
  result.getContext('2d').putImageData(new ImageData(data,W,H),0,0);
  $('message').textContent='JPEG 저장';
  if(initial)toast(captureType==='미리보기 대체'?'고해상도 사진을 받지 못해 미리보기를 사용했어요':'사진을 누르면 그 거리에 초점을 맞춥니다',2600)
 }
 function local(){
  if(job!==id)return;
  worker?.terminate();worker=null;
  try{finish(develop({...settings(),W,H,source:source.getContext('2d').getImageData(0,0,W,H).data}))}
  catch{finish(null)}
 }
 try{
  const params={...settings(),W,H},transfer=[];
  if(!worker){
   worker=new Worker('./optics.js');
   params.source=source.getContext('2d').getImageData(0,0,W,H).data;
   transfer.push(params.source.buffer)
  }else if(sentField===field)delete params.field;
  sentField=field;
  worker.onmessage=e=>e.data.error?local():finish(e.data.data);
  worker.onerror=local;worker.postMessage(params,transfer)
 }catch{local()}
}
function pickTool(id){
 tool=id;for(const b of ['point','keep','blur'])$(b).setAttribute('aria-pressed',String(b===id));
 $('brush').textContent=$('brushTools').hidden?'브러시 열기':'브러시 닫기'
}
$('brush').onclick=()=>{
 irisPanel(false);const opening=$('brushTools').hidden;show('brushTools',opening);show('exposure',!opening);
 pickTool(opening?'keep':'point');sheet.close();
 if(opening)toast('사진 위에 손가락으로 칠하세요')
};
for(const id of ['point','keep','blur'])$(id).onclick=()=>pickTool(id);
$('undo').onclick=()=>{if(strokes.pop())render();else toast('취소할 보정이 없어요')};
function position(e){
 const b=frame.getBoundingClientRect();
 return {x:Math.min(1,Math.max(0,(e.clientX-b.left)/b.width)),y:Math.min(1,Math.max(0,(e.clientY-b.top)/b.height))}
}
function mark(p){
 const g=paint.getContext('2d'),w=paint.width,h=paint.height,prev=stroke.pts.at(-1)||p;
 g.lineWidth=Math.min(w,h)*.091;g.lineCap='round';g.strokeStyle=stroke.keep?'#72e3bd88':'#ff724988';
 g.beginPath();g.moveTo(prev.x*w,prev.y*h);g.lineTo(p.x*w+.01,p.y*h);g.stroke();stroke.pts.push(p)
}
frame.onpointerdown=e=>{
 if(mode==='standby'||importing||e.target.closest('button')||!e.isPrimary||waiting)return;
 const p=position(e);
 if(mode==='edit'&&tool!=='point'){
  frame.setPointerCapture(e.pointerId);stroke={keep:tool==='keep',pts:[]};mark(p);return
 }
 setFocus(p,true);
 if(showMap){showMap=false;updateDepthUI()}
 if(mode==='edit'){show('focus',true);setTimeout(()=>{if(mode==='edit')show('focus',false)},450);render()}
};
frame.onpointermove=e=>{if(stroke&&e.isPrimary)mark(position(e))};
frame.onpointerup=frame.onpointercancel=()=>{if(stroke){strokes.push(stroke);stroke=null;paint.width=paint.width;render()}};
$('compareBtn').onpointerdown=e=>{
 e.currentTarget.setPointerCapture(e.pointerId);paint.getContext('2d').drawImage(source,0,0,paint.width,paint.height);show('toast',false)
};
$('compareBtn').onlostpointercapture=()=>{paint.width=paint.width};
function exitEdit(){
 clearAI();sentField=fullField=liteField=field=null;job++;worker?.terminate();worker=null;if(source)source.width=1;source=null;mode='standby';show('busy',false);show('toast',false);$('shutter').disabled=false;
 result.width=paint.width=1;
 layout();setFocus({x:.5,y:.5});start()
}
function openGallery(){
 if(importing||waiting&&mode==='live')return;
 const el=$('photoInput');picking=true;el.value='';el.click()
}
function leaveEditor(gallery){
 galleryPending=gallery;
 if(mode==='edit'&&!saved){
  $('leave').textContent=gallery?'저장 없이 사진 선택':'저장 없이 돌아가기';
  modal('discard',gallery?'다른 사진을 선택할까요?':'촬영 화면으로 돌아갈까요?')
 }else if(gallery)openGallery();else exitEdit()
}
$('gallery').onclick=()=>leaveEditor(true);
$('galleryAlt').onclick=()=>{sheet.close();openGallery()};
$('back').onclick=()=>leaveEditor(false);
$('stay').onclick=()=>sheet.close();$('leave').onclick=()=>{sheet.close();if(galleryPending)openGallery();else exitEdit()};
$('photoInput').oncancel=()=>{picking=false;if(paused&&!document.hidden&&mode==='standby'){paused=false;start()}};
$('photoInput').onchange=async e=>{
 picking=false;
 const file=e.target.files?.[0];if(!file||importing)return;
 importing=true;paused=false;let bmp;
 try{
  if(file.type==='image/svg+xml'||file.size>100*1024*1024)throw Error('unsupported');
  bmp=await createImageBitmap(file,{imageOrientation:'from-image'});
  const {width:w,height:h}=bmp;
  if(!w||!h||Math.max(w/h,h/w)>12)throw Error('shape');
  const scale=Math.min(1,Math.sqrt(16000000/(w*h)),8192/Math.max(w,h));
  const c=document.createElement('canvas');c.width=Math.round(w*scale);c.height=Math.round(h*scale);
  const g=c.getContext('2d',{willReadFrequently:true});g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);
  g.imageSmoothingQuality='high';g.drawImage(bmp,0,0,c.width,c.height);
  if(sheet.open)sheet.close();
  captureType='갤러리';edit(c,{x:.5,y:.5})
 }catch{toast('열 수 없는 사진입니다. JPEG 또는 PNG를 선택해 주세요.',3400)}
 finally{bmp?.close();e.target.value='';importing=false}
};
$('shareApp').onclick=async()=>{
 const url=new URL('./#start',window.location.href).href;
 try{
  if(navigator.share)return await navigator.share({title:'LUMEN 50',url});
  await navigator.clipboard.writeText(url);sheet.close();toast('앱 주소를 복사했어요')
 }catch(e){if(e.name!=='AbortError')window.prompt('공유할 앱 주소',url)}
};
function save(){
 if(showMap){showMap=false;updateDepthUI()}
 const revision=job;
 result.toBlob(blob=>{
  if(!blob||revision!==job)return toast('사진을 다시 저장해 주세요');
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=('LUMEN50_'+lens.toUpperCase()+Math.round(aperture*10)+'_')+Date.now()+'.jpg';
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  saved=true;toast('JPEG 다운로드 요청 · '+result.width+' × '+result.height,2600)
 },'image/jpeg',.985)
}
$('shutter').onclick=()=>mode==='edit'?save():mode==='standby'?start():capture();
document.addEventListener('visibilitychange',()=>{
 if(document.hidden&&mode==='live'){paused=true;stop();mode='standby';layout()}
 else if(!document.hidden&&!picking&&paused){paused=false;if(mode==='standby'&&!waiting)start()}
});
window.addEventListener('pagehide',()=>{if(mode==='live'){paused=true;mode='standby';layout()}stop()});
window.addEventListener('pageshow',e=>{if(e.persisted&&paused&&!picking&&mode==='standby'&&!document.hidden){paused=false;start()}});
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installEvent=e});
$('install').onclick=async()=>{
 if(installEvent){await installEvent.prompt();installEvent=null}
 else{if(matchMedia('(display-mode: standalone)').matches)$('installHelp').textContent='이미 앱으로 실행 중입니다.';show('installHelp',true)}
};
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});
layout();
// Reproducible optics check uses only the built-in poster; never requests a camera.
if(['#depth-check','#n-digital'].includes(window.location?.hash)){
 const sampleN=window.location.hash==='#n-digital';
 if(sampleN)choose(4);
 const poster=$('poster');
 poster.decode().then(()=>{
  captureType=sampleN?'AI 예시 · 필름 테스트':'AI 예시 · 심도 테스트';
  edit(crop(poster,poster.naturalWidth,poster.naturalHeight,1,.75),{x:.50,y:.32})
 }).catch(()=>toast('테스트를 열지 못했습니다'))
}else if(window.location?.hash==='#live-check'){
 $('poster').decode().then(()=>{
  mode='live';layout();setFocus({x:.5,y:.32});runFinder();$('shutter').disabled=true;
  $('standby').textContent='AI 예시 · 실시간 미리보기';show('standby',true)
 })
}else if(window.location?.hash!=='#start'&&window.isSecureContext && navigator.mediaDevices?.getUserMedia && !document.hidden)start();
