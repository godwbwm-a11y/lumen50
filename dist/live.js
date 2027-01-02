'use strict';
// The camera stays live. A single worker samples depth independently,
// dropping intermediate requests while busy. No frames leave the device.
function liveEstimator(){
 importScripts('./optics.js','./depth.js');
 let last,previous;
 self.onmessage=({data:{pixels,focus,size,aperture,w,h,lux}})=>{
  try{
   const field=normalizeDepth(LiteDepth.estimate(pixels));
   const rgb=new Float32Array(3*w*h);
   for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){
    const k=4*(Math.floor((y+.5)*64/h)*64+Math.floor((x+.5)*64/w));
    rgb[3*i]=pixels[k];rgb[3*i+1]=pixels[k+1];rgb[3*i+2]=pixels[k+2]
   }
   const mask=maskFor(rgb,w,h,focus,size,[],field,new Int8Array(w*h),{},aperture);
   const key=[focus.x,focus.y,size,aperture,w,h,lux].join('/');
   const alpha=new Uint8ClampedArray(mask.length*4);
   for(let i=0;i<mask.length;i++){
    let v=mask[i];
    v*=.79+.21*v-(lux?.14*(1.4/aperture)*(1-v)**2:0);
    if(previous&&last===key&&Math.abs(v-previous[i])<.17)v=.52*v+.48*previous[i];
    mask[i]=v;
    alpha[i*4+3]=255*smooth((v-.085)/.55);
    alpha[i*4]=255*Math.min(1,Math.max(0,(v-.22)/.67))
   }
   last=key;previous=mask;
   self.postMessage({w,h,alpha},[alpha.buffer])
  }catch{self.postMessage({invalid:true})}
 }
}
function startFinder(input,target,read,onFail){
 let active=true,busy=false,last=-1e4,frameTime=-1e4,raf,task,failures=0,ready=false;
 const make=(w,h,frequent=false)=>{
  const c=document.createElement('canvas');c.width=w;c.height=h;
  return c.getContext('2d',{willReadFrequently:frequent})
 };
 const mask=make(1,1),far=make(1,1),small=make(64,64,true),base=make(1,1),layer=make(1,1);
 const ctx=target.getContext('2d');
 const stop=()=>{active=false;task?.terminate();if(raf)cancelAnimationFrame(raf);target.hidden=true};
 const fail=()=>{if(active){stop();onFail()}};
 try{
  if(!('filter' in ctx))throw Error('Canvas filter unavailable');
  task=new Worker('./live.js');
  task.onerror=fail;
  task.onmessage=({data})=>{
   busy=false;
   if(!active)return;
   if(data.invalid){if(++failures>=6)fail();return}
   failures=0;
   const {w,h,alpha}=data;
   for(const a of [mask,far]){
    if(a.canvas.width!==w||a.canvas.height!==h){a.canvas.width=w;a.canvas.height=h}
    a.putImageData(new ImageData(alpha,w,h),0,0);
    if(a===mask)for(let i=0;i<alpha.length;i+=4)alpha[i+3]=alpha[i]
   }
   ready=true
  };
  function draw(now){
   if(!active)return;
   raf=requestAnimationFrame(tick);
   if(now-frameTime<39||document.hidden)return;
   frameTime=now;
   const {zoom,ratio,focus,size,power,aperture,filter,lux}=read();
   const vw=input.videoWidth||input.naturalWidth,vh=input.videoHeight||input.naturalHeight;
   if(!vw||!vh||!ratio)return;
   const edge=Math.min(960,Math.max(240,Math.round(Math.max(vw,vh)/zoom)));
   const w=Math.round(edge*Math.min(1,ratio)),h=Math.round(edge/Math.max(1,ratio));
   const sw=Math.min(vw,vh*ratio)/zoom,sh=sw/ratio;
   if(target.width!==w||target.height!==h){
    for(const c of [target,base.canvas,layer.canvas]){c.width=w;c.height=h}
    ready=false;target.hidden=true
   }
   if(!busy&&now-last>=115){
    small.drawImage(input,(vw-sw)/2,(vh-sh)/2,sw,sh,0,0,64,64);
    const pixels=small.getImageData(0,0,64,64).data;
    busy=true;last=now;
    task.postMessage({pixels,w:Math.round(w/5),h:Math.round(h/5),focus,size,aperture,lux},[pixels.buffer])
   }
   if(!ready||mask.canvas.width!==Math.round(w/5)||mask.canvas.height!==Math.round(h/5))return;
   base.drawImage(input,(vw-sw)/2,(vh-sh)/2,sw,sh,0,0,w,h);
   if(target.style.filter!==filter)target.style.filter=filter;
   // Leave the focal plane fully transparent. Only the defocused portions
   // sit over the native video, which continues at the camera frame rate.
   ctx.clearRect(0,0,w,h);
   const radius=Math.min(w,h)*.032*power/100*1.4/aperture;
   function compose(m,sigma){
    if(sigma<.24)return;
    layer.globalCompositeOperation='source-over';layer.clearRect(0,0,w,h);
    layer.filter='blur('+sigma.toFixed(2)+'px)';
    layer.drawImage(base.canvas,0,0);
    layer.filter='none';layer.globalCompositeOperation='destination-in';
    layer.drawImage(m.canvas,0,0,w,h);ctx.drawImage(layer.canvas,0,0)
   }
   compose(mask,.18*radius);compose(far,.5*radius);
   target.hidden=false
  }
  function tick(now){try{draw(now)}catch{fail()}}
  raf=requestAnimationFrame(tick)
 }catch{fail()}
 return stop
}
if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope)liveEstimator();
