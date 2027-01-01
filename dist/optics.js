'use strict';
// Standalone worker. All pixels, including brush strokes, stay on the device.
const sat=x=>Math.min(1,Math.max(0,x)),smooth=x=>(x=sat(x),x*x*(3-2*x));
// Relative inverse depth. Normalize robustly without stretching near-flat scenes.
function normalizeDepth(field){
 const sorted=field.data.slice().sort(),n=sorted.length;
 const lo=sorted[Math.floor(n*.02)],hi=sorted[Math.floor(n*.98)];
 if(!Number.isFinite(sorted[0]+sorted[n-1])||hi-lo<1e-6)throw Error('invalid field');
 const span=Math.max(field.type==='lite'?.42:1e-6,hi-lo);
 for(let i=0;i<n;i++)field.data[i]=sat((field.data[i]-lo)/span);
 return field
}
function depthMask(rgb,w,h,focus,size,field,a){
 const {w:W,h:H,data:m}=field,small=field.type==='lite';
 const ix=Math.min(W-1,Math.floor(focus.x*W)),iy=Math.min(H-1,Math.floor(focus.y*H));
 const z=[],r=small?1:3;
 for(let y=Math.max(0,iy-r);y<=Math.min(H-1,iy+r);y++)
  for(let x=Math.max(0,ix-r);x<=Math.min(W-1,ix+r);x++)z.push(m[y*W+x]);
 const center=z.sort((u,v)=>u-v)[z.length>>1];
 const tol=[0,.033,.059,.092,.145,.22][size];
 function guide(u,v){return 3*(Math.min(h-1,Math.floor((v+.5)*h/H))*w+Math.min(w-1,Math.floor((u+.5)*w/W)))}
 const map=new Float32Array(w*h);
 for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){
  let xx=(x+.5)*W/w-.5,yy=(y+.5)*H/h-.5,dx=Math.floor(xx),dy=Math.floor(yy);
  let sum=0,d=0;
  for(let v=Math.max(0,dy-1);v<=Math.min(H-1,dy+2);v++)for(let u=Math.max(0,dx-1);u<=Math.min(W-1,dx+2);u++){
   let j=guide(u,v),k=i*3;
   let diff=(rgb[k]-rgb[j])**2+(rgb[k+1]-rgb[j+1])**2+(rgb[k+2]-rgb[j+2])**2;
   let dist=(u-xx)**2+(v-yy)**2;
   const weight=1/((.35+dist)**2*(1+diff/(small?1250:850)));
   sum+=weight;d+=m[v*W+u]*weight
  }
  map[i]=d/sum
 }
 for(let i=0;i<w*h;i++){
  const delta=map[i]-center;
  const defocus=sat((Math.abs(delta)-tol)/(small?.58:.68))**.86;
  // Mix the lightweight neural model with the edge prior to protect fine details.
  const prior=a[i];
  const px=(i%w)/w-focus.x,py=Math.floor(i/w)/h-focus.y;
  const normalized=Math.hypot(px*w,py*h*(py>0?.68:.96))/(Math.min(w,h)*[0,.17,.245,.335,.44,.58][size]);
  const protect=smooth((normalized-.37)/.64);
  a[i]=small?Math.min(1,(defocus*.52+prior*.48)*(.12+.88*protect)):defocus;
  if(small&&a[i]<.13)a[i]*=smooth(a[i]/.13)
 }
}
function aperture(w,h,r){
 const stride=2*r+1,table=new Int16Array(7*28*stride*2);
 for(let zone=0;zone<=6;zone++)for(let angle=0;angle<28;angle++){
  const theta=angle*Math.PI/28,co=Math.cos(theta),si=Math.sin(theta);
  const t=(1-.26*zone/6)**-2-1,A=1+t*co*co,B=t*co*si,C=1+t*si*si;
  for(let y=-r;y<=r;y++){
   const i=((zone*28+angle)*stride+y+r)*2;
   const inside=(r+.42)**2-(C-B*B/A)*y*y;
   if(inside<0){table[i]=1;table[i+1]=0;continue}
   const d=Math.sqrt(inside/A),k=-B*y/A;
   table[i]=Math.ceil(k-d);table[i+1]=Math.floor(k+d)
  }
 }
 const indexes=new Uint32Array(w*h);
 for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){
  const dx=x/w-.5,dy=y/h-.5;
  let zone=Math.min(6,Math.round(12*(dx*dx+dy*dy)));
  const angle=(Math.round(Math.atan2(dy*h,dx*w)*28/Math.PI)+28)%28;
  indexes[i]=(zone*28+angle)*stride*2
 }
 return {table,indexes}
}

function maskFor(rgb,w,h,focus,size,strokes,field){
 const n=w*h,fg=new Float32Array(n),bg=new Float32Array(n),prior=new Float32Array(n);
 const radius=Math.min(w,h)*[0,.17,.245,.335,.44,.58][size];
 const fx=focus.x*w,fy=focus.y*h;
 for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){
  const dx=(x-fx)/radius,dy=(y-fy)/(radius*(y>fy?1.48:1.05)),d=Math.hypot(dx,dy);
  fg[i]=d<.35?0:1e6;bg[i]=d>1.64?0:1e6;
  prior[i]=smooth((d-.43)/1.17);
 }
 // Approximate distances through similar colours. Strong edges are expensive to cross.
 const horiz=new Float32Array(n),vert=new Float32Array(n);
 function weight(i,j){
  const a=i*3,b=j*3;
  const d=Math.abs(rgb[a]-rgb[b])+Math.abs(rgb[a+1]-rgb[b+1])+Math.abs(rgb[a+2]-rgb[b+2]);
  return 1+Math.min(92,Math.pow(d/32,1.65));
 }
 for(let i=0;i<n;i++){
  horiz[i]=i%w?weight(i,i-1):1e7;vert[i]=i>=w?weight(i,i-w):1e7;
 }
 function sweep(f){
  for(let t=0;t<3;t++){
   for(let i=1;i<n;i++) f[i]=Math.min(f[i],f[i-1]+horiz[i],i<w?1e7:f[i-w]+vert[i]);
   for(let i=n-2;i>=0;i--) f[i]=Math.min(f[i],f[i+1]+horiz[i+1],i>=n-w?1e7:f[i+w]+vert[i+w]);
  }
 }
 sweep(fg);sweep(bg);
 const a=new Float32Array(n);
 for(let i=0;i<n;i++){
  const g=fg[i]/(fg[i]+bg[i]+.0001);
  a[i]=smooth((.66*g+.34*prior[i]-.32)/.43);
 }
 if(field)depthMask(rgb,w,h,focus,size,field,a);
 for(const s of strokes){
  let last=s.pts[0];
  for(const p of s.pts){
   const count=1+Math.floor(Math.hypot(w*(p.x-last.x),h*(p.y-last.y))/3);
   for(let j=1;j<=count;j++){
    const xx=w*(last.x+(p.x-last.x)*j/count),yy=h*(last.y+(p.y-last.y)*j/count),r=Math.min(w,h)*.052;
    for(let y=Math.max(0,Math.floor(yy-r));y<Math.min(h,yy+r+1);y++)
     for(let x=Math.max(0,Math.floor(xx-r));x<Math.min(w,xx+r+1);x++){
      const v=smooth((1-Math.hypot(x-xx,y-yy)/r)*2.8),k=y*w+x;
      a[k]=s.keep?Math.min(a[k],1-v):Math.max(a[k],v);
     }
   }
   last=p;
  }
 }
 for(let pass=0;pass<3;pass++){
  const copy=a.slice();
  for(let i=w+1;i<n-w-1;i++)if(i%w&&i%w<w-1)
   a[i]=(4*copy[i]+copy[i-1]+copy[i+1]+copy[i-w]+copy[i+w])*.125;
 }
 return a;
}
// Linear-light aperture convolution. Prefix sums give each scan line of the disk
// a constant cost, and a weighted denominator keeps in-focus edges out of the background.
function disks(rgb,w,h,mask,radius,planar=false){
 const stride=4*(w+1),p=new Float32Array(stride*h),out=new Float32Array(w*h*3);
 for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){
  const k=y*stride+4*x,idx=3*i;
  let hi=Math.max(rgb[idx],rgb[idx+1],rgb[idx+2])/255;
  let v=(.0003+smooth(mask[i]*1.85))*(1+(planar?2.75:1.65)*Math.pow(hi,planar?10:8));
  for(let c=0;c<3;c++)p[k+4+c]=p[k+c]+rgb[idx+c]*rgb[idx+c]*v;
  p[k+7]=p[k+3]+v;
 }
 const r=Math.max(1,Math.round(radius)),offset=new Int32Array(2*r+1);
 const iris=planar&&r>=3?aperture(w,h,r):null;
 for(let dy=-r;dy<=r;dy++)offset[dy+r]=Math.floor(Math.sqrt((r+.42)**2-dy*dy));
 for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){
  let red=0,g=0,b=0,den=0;
  for(let j=Math.max(-r,-y);j<=Math.min(r,h-1-y);j++){
   const k=(j+y)*stride,d=offset[j+r],idx=iris?iris.indexes[i]+2*(j+r):0;
   const left=iris?iris.table[idx]:-d,right=iris?iris.table[idx+1]:d;
   const lo=k+4*Math.max(0,x+left),hi=k+4*Math.min(w,x+right+1);
   if(hi<=lo)continue;
   red+=p[hi]-p[lo];g+=p[hi+1]-p[lo+1];b+=p[hi+2]-p[lo+2];den+=p[hi+3]-p[lo+3];
  }
  out[i*3]=Math.sqrt(Math.max(0,red/den));out[i*3+1]=Math.sqrt(Math.max(0,g/den));out[i*3+2]=Math.sqrt(Math.max(0,b/den));
 }
 return out;
}
function develop({source,W,H,focus,size,strokes,film,power,ev,grain,field=null,planar=false}){
 const scale=Math.min(1,600/Math.max(W,H)),w=Math.round(W*scale),h=Math.round(H*scale);
 const rgb=new Float32Array(w*h*3),counts=new Uint16Array(w*h);
 for(let y=0,i=0;y<H;y++)for(let x=0;x<W;x++,i+=4){
  const k=Math.floor(y*h/H)*w+Math.floor(x*w/W);
  counts[k]++;rgb[3*k]+=source[i];rgb[3*k+1]+=source[i+1];rgb[3*k+2]+=source[i+2];
 }
 for(let i=0;i<rgb.length;i++)rgb[i]/=counts[Math.floor(i/3)];
 const mask=maskFor(rgb,w,h,focus,size,strokes,field),rad=Math.min(w,h)*(planar?.035:.038)*power/100;
 const layer=new Float32Array(w*h*4);
 if(power){
  // Continuously interpolate blur radius across inverse-depth planes.
  const levels=field?[0,.16,.39,.68,1]:[0,.36,1];
  let prev=rgb;
  for(let j=1;j<levels.length;j++){
   const lo=levels[j-1],hi=levels[j],next=disks(rgb,w,h,mask,rad*hi,planar);
   for(let i=0;i<w*h;i++){
    if(mask[i]>hi||mask[i]<lo)continue;
    const f=smooth((mask[i]-lo)/(hi-lo));
    for(let k=0;k<3;k++)layer[4*i+k]=prev[i*3+k]+(next[i*3+k]-prev[i*3+k])*f;
    layer[4*i+3]=smooth(mask[i]/(field?.145:.36))*Math.min(1,power/16)
   }
   prev=next
  }
 }
 const out=new Uint8ClampedArray(source.length),gain=2**(ev*.5),lut=new Float32Array(4096);
 for(let i=0;i<lut.length;i++){
  let v=i/2048;
  if(planar){
   // Gentle high-key midtones and a shoulder to retain highlight separation.
   let t=v+.22*v*(1-v);
   t=t<.795?t:.795+.205*(1-Math.exp(-4.88*(t-.795)));
   lut[i]=4+250*t+8*t*(1-t)*(2*t-1);
   continue
  }
  v=v<.74?v:.74+.26*(1-Math.exp(-3.85*(v-.74)));
  lut[i]=7+241*v+13*v*(1-v)*(2*v-1);
 }
 let seed=7389625;
 function rand(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
 for(let y=0,i=0;y<H;y++){
  const yy=Math.max(0,(y+.5)*h/H-.5),y0=Math.floor(yy),v=yy-y0,dy=y0===h-1?0:4*w;
  for(let x=0;x<W;x++,i+=4){
   const xx=Math.max(0,(x+.5)*w/W-.5),x0=Math.floor(xx),u=xx-x0,dx=x0===w-1?0:4;
   const q=(y0*w+x0)*4,aa=(1-u)*(1-v),ab=u*(1-v),ac=(1-u)*v,ad=u*v;
   const at=k=>layer[k]*aa+layer[k+dx]*ab+layer[k+dy]*ac+layer[k+dx+dy]*ad;
   const m=at(q+3);
   const d=(x/W-.5)**2+(y/H-.5)**2,light=gain*(1-(planar?.46:.64)*d*d);
   const tone=c=>lut[Math.min(4095,Math.round((source[i+c]*(1-m)+at(q+c)*m)*light*2048/255))];
   let r=tone(0),g=tone(1),b=tone(2);
   let l=.27*r+.62*g+.11*b,s=l/255;
   if(planar){
    const chroma=1.055-.055*smooth((s-.7)/.3);
    r=l+(r-l)*chroma+1.8*s;g=l+(g-l)*chroma+.7;b=l+(b-l)*chroma+1.6*(1-s);
   }
   if(film===0){r=r*.96+l*.04+6*s;g=g*.95+l*.05+1;b=b*.93+l*.07+5-15*s}
   if(film===1){r=r*1.05-6;g=g*1.03+1;b=b*1.04+5-8*s}
   if(film===2){r=g=b=(l-122)*1.13+122}
   const noise=(rand()+rand()+rand()-1.5)*grain*.21*(.55+1.8*s*(1-s));
   out[i]=r+noise;out[i+1]=g+noise;out[i+2]=b+noise;out[i+3]=255;
  }
 }
 return out;
}
if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope)self.onmessage=e=>{
 try {const data=develop(e.data);self.postMessage({data},[data.buffer])}
 catch(error){self.postMessage({error:String(error)})}
};
if(typeof module!=='undefined')module.exports={develop,disks,maskFor,normalizeDepth,aperture};
