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
// Align inverse depth to the photo once, before choosing a focal plane.
// Smooth regions use continuous interpolation. At depth steps, compare both
// surfaces to the local photo and downweight uncertain mixed-depth samples.
function registerDepth(rgb,w,h,field){
 const {w:W,h:H,data:m}=field,small=field.type==='lite';
 const map=new Float32Array(w*h),guide=new Int32Array(W*H);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++)
  guide[y*W+x]=3*(Math.min(h-1,Math.floor((y+.5)*h/H))*w+Math.min(w-1,Math.floor((x+.5)*w/W)));
 const jump=new Float32Array(W*H);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const i=y*W+x,z=m[i];
  jump[i]=Math.max(Math.abs(z-m[x?i-1:i]),Math.abs(z-m[x+1<W?i+1:i]),Math.abs(z-m[y?i-W:i]),Math.abs(z-m[y+1<H?i+W:i]))
 }
 const reach=jump.slice();
 if(!small)for(let i=0;i<W*H;i++){
  const x=i%W;
  if(jump[i]<.05)continue;
  if(x>0)reach[i-1]=Math.max(reach[i-1],jump[i]);
  if(x<W-1)reach[i+1]=Math.max(reach[i+1],jump[i]);
  if(i>=W)reach[i-W]=Math.max(reach[i-W],jump[i]);
  if(i+W<W*H)reach[i+W]=Math.max(reach[i+W],jump[i])
 }
 const sx=W/w,sy=H/h;
 for(let y=0,i=0;y<h;y++){
  const yy=Math.min(H-1,Math.max(0,(y+.5)*sy-.5)),v=yy|0,b=yy-v,row=v*W,step=v+1<H?W:0;
  for(let x=0;x<w;x++,i++){
   const xx=Math.min(W-1,Math.max(0,(x+.5)*sx-.5)),u=xx|0,a=xx-u,j=row+u,k=j+(u+1<W?1:0);
   const base=(m[j]*(1-a)+m[k]*a)*(1-b)+(m[j+step]*(1-a)+m[k+step]*a)*b;
   const grad=Math.max(reach[j],reach[k],reach[j+step],reach[k+step]);
   if(!small&&grad<.012){map[i]=base;continue}
   const radius=small?1:grad>.028?3:2,rx=3*i,R=rgb[rx],G=rgb[rx+1],B=rgb[rx+2];
   let total=0,mean=0,lo=2,hi=-1;
   const x1=Math.min(W-1,u+radius+1),y1=Math.min(H-1,v+radius+1);
   for(let t=Math.max(0,v-radius);t<=y1;t++){
    const dy=(t-yy)**2;
    for(let s=Math.max(0,u-radius);s<=x1;s++){
     const n=t*W+s,g=guide[n],z=m[n],d=(s-xx)**2+dy;
     const diff=(R-rgb[g])**2+(G-rgb[g+1])**2+(B-rgb[g+2])**2;
     const support=small?1:1+Math.min(160,jump[n]*jump[n]*3600+reach[n]*reach[n]*180);
     const weight=1/((d+(small?.35:1.54))**2*(1+diff/(small?1250:360))*support);
     total+=weight;mean+=z*weight;
     if(d<11){lo=Math.min(lo,z);hi=Math.max(hi,z)}
    }
   }
   let z=mean/total;
   if(!small){
    const span=hi-lo;
    if(span>.07){
     const fraction=(z-lo)/span;
     z+=.92*smooth((span-.07)/.17)*(lo+span*smooth((fraction-.16)/.68)-z)
    }
    z=base+(z-base)*smooth((grad-.012)/.025);
   }
   map[i]=z;
  }
 }
 return map
}
const stops50=[1.4,1.7,2,2.4,2.8,4,8];
function depthMask(rgb,w,h,focus,size,field,a,side,cache,fNumber){
 const {w:W,h:H,data:m}=field,small=field.type==='lite';
 const ix=Math.min(W-1,Math.floor(focus.x*W)),iy=Math.min(H-1,Math.floor(focus.y*H));
 const z=[],r=small||size<=2?1:3;
 for(let y=Math.max(0,iy-r);y<=Math.min(H-1,iy+r);y++)
  for(let x=Math.max(0,ix-r);x<=Math.min(W-1,ix+r);x++)z.push(m[y*W+x]);
 const center=z.sort((u,v)=>u-v)[z.length>>1];
 // Width in normalized inverse depth. Keep the old middle and wide settings.
 const tol=[0,.012,.029,.105,.15,.215][size]+.024*(fNumber/1.4-1);
 const narrow=size<=2;
 const ramp=small?.08:[0,.032,.044,.092,.092,.092][size];
 const map=cache.map??=registerDepth(rgb,w,h,field);
 // Flood through coherent surfaces. Each path pays for its strongest boundary,
 // not the number of pixels from the focus point. Keep separate near/far signs.
 const n=w*h,cost=small?new Float32Array(n).fill(2):null;
 const fx=Math.min(w-1,Math.floor(focus.x*w)),fy=Math.min(h-1,Math.floor(focus.y*h));
 const seed=fy*w+fx;
 let focal=Math.abs(map[seed]-center)>tol?map[seed]:.82*map[seed]+.18*center;
 if(small){
 const xEdge=new Float32Array(n),yEdge=new Float32Array(n);
 function edge(i,j){
  const z=Math.abs(map[i]-map[j]);
  const k=i*3,p=j*3;
  const color=(Math.abs(rgb[k]-rgb[p])+Math.abs(rgb[k+1]-rgb[p+1])+Math.abs(rgb[k+2]-rgb[p+2]))/3;
  return Math.max(z/(small?.16:.10),Math.min(1,color/(small?68:92)))
 }
 for(let i=0;i<n;i++){
  xEdge[i]=i%w?edge(i,i-1):2;yEdge[i]=i>=w?edge(i,i-w):2;
 }
 // Anchor on the tapped surface, even when the depth predictor misses a fine detail.

  // Reject isolated coarse depressions using evidence from the connected
  // material around the tap. Avoid treating a dark eye as distant scenery.
  const values=[];
  const radius=Math.round(Math.min(w,h)*.165);
  for(let y=Math.max(0,fy-radius);y<=Math.min(h-1,fy+radius);y+=4)
   for(let x=Math.max(0,fx-radius);x<=Math.min(w-1,fx+radius);x+=4)
    values.push(map[y*w+x]);
  values.sort((x,y)=>x-y);
  const upper=values[Math.floor(.92*values.length)];
  focal=Math.max(focal,upper-.045);
 for(let y=Math.max(0,fy-2);y<=Math.min(h-1,fy+2);y++)
  for(let x=Math.max(0,fx-2);x<=Math.min(w-1,fx+2);x++){
   let i=y*w+x;
   if(Math.abs(map[i]-focal)<.08||i===seed)cost[i]=0
  }
 for(let pass=0;pass<3;pass++){
  for(let i=1;i<n;i++)cost[i]=Math.min(cost[i],Math.max(cost[i-1],xEdge[i]),i<w?2:Math.max(cost[i-w],yEdge[i]));
  for(let i=n-2;i>=0;i--)cost[i]=Math.min(cost[i],Math.max(cost[i+1],xEdge[i+1]),i>=n-w?2:Math.max(cost[i+w],yEdge[i+w]));
 }
 }
 for(let i=0;i<n;i++){
  const delta=map[i]-focal,dist=Math.abs(delta);
  const connected=small?1-smooth((cost[i]-.18)/.63):1-smooth((dist-tol)/(.07+tol));
  // Allow natural depth variation across the same face, body or object.
  const near=delta>0;
  const band=tol*(1+connected*(small?1.2:narrow?.42:.75))*(near&&narrow?.89:1);
  const error=Math.max(0,dist-band);
  // A close foreground transitions faster. Preserve the gradual roll-off
  // toward infinity so middle and far backgrounds still separate.
  const spread=error/(near?.58:.69);
  const boost=narrow?(size===1?1.68:1.42):1;
  const t=sat(spread);
  const s=t*boost/(1+t*(boost-1));
  let amount=s*(1.28-.28*s)*smooth(error/ramp);
  if(small){
   // The coarse model alone cannot reliably place steep boundaries.
   // Prefer a little less blur to cutting across a continuous surface.
   const warm=rgb[i*3]-rgb[i*3+2],seedWarm=rgb[seed*3]-rgb[seed*3+2];
   const tint=Math.abs(warm-seedWarm);
   const affinity=1-smooth((tint-24)/82);
   const support=smooth((cost[i]-.32)/.56);
   const nearSide=smooth((map[i]-focal+.36)/.28);
   amount*=1-(narrow?.59:.80)*connected;
   amount=Math.max(amount,.44*support*smooth(dist/.24));
   amount*=1-(narrow?.78:.94)*nearSide*(.7+.3*affinity)*(1-smooth((delta-.29)/.28));
   if(dist>.18&&delta<0)amount=Math.max(amount,.45*support*smooth((dist-.18)/.3));
   const tapDistance=Math.hypot(i%w-fx,Math.floor(i/w)-fy)/Math.min(w,h);
   amount*=narrow?smooth((tapDistance-.018)/.052):smooth((tapDistance-.038)/.083);
  }
  a[i]=amount;side[i]=near?1:-1;
 }
}
// Find compact, high-contrast light sources before resizing discards their
// brightest pixels. Suppress bright walls, edges and significant texture.
function findLights(peaks,rgb,w,h){
 const lights=[],queue=new Int32Array(w*h);
 for(let start=0;start<peaks.length;start++){
  if(!peaks[start])continue;
  let head=0,tail=1,flux=0,X=0,Y=0,R=0,G=0,B=0,top=0;
  let xmin=w,xmax=0,ymin=h,ymax=0;
  queue[0]=start;
  const first=peaks[start];peaks[start]=0;
  // Negative entries mark queued neighbours without losing their colours.
  while(head<tail){
   const i=queue[head++],x=i%w,y=i/w|0;
   const color=i===start?first:peaks[i];peaks[i]=0;
   const r=color&255,g=(color>>>8)&255,b=(color>>>16)&255;
   const bright=.84*Math.max(r,g,b)+.16*(.25*r+.65*g+.1*b);
   const energy=((bright-192)/63)**2;
   top=Math.max(top,.54*bright+.46*Math.max(r,g,b));flux+=energy;
   X+=x*energy;Y+=y*energy;R+=r*energy;G+=g*energy;B+=b*energy;
   xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);ymin=Math.min(ymin,y);ymax=Math.max(ymax,y);
   for(let v=Math.max(0,y-1);v<=Math.min(h-1,y+1);v++){
    for(let u=Math.max(0,x-1);u<=Math.min(w-1,x+1);u++){
     const j=v*w+u;
     if(peaks[j]>0){queue[tail++]=j;peaks[j]|=0x80000000}
    }
   }
  }
  const width=xmax-xmin+1,height=ymax-ymin+1,extent=Math.max(width,height);
  if(extent>26||top<211||flux<.065||extent>3*Math.min(width,height)+1||tail<.26*width*height)continue;
  const x=X/flux,y=Y/flux;
  let count=0,contrast=0;
  const step=2+.68*extent;
  for(let j=0;j<12;j++){
   const t=j*Math.PI/6,xx=Math.round(x+step*Math.cos(t)),yy=Math.round(y+step*Math.sin(t));
   if(xx<0||yy<0||xx>=w||yy>=h)continue;
   const p=(yy*w+xx)*3;
   const local=.25*rgb[p]+.65*rgb[p+1]+.10*rgb[p+2];
   contrast+=smooth((top-local-31)/112);count++
  }
  const strength=smooth((contrast/Math.max(1,count)-.30)/.60)*smooth((top-211)/40);
  if(strength>.01)lights.push({x,y,r:R/flux,g:G/flux,b:B/flux,flux,strength,extent})
 }
 return lights
}
// Scatter the extra radiance of clipped lights at the continuous source
// radius. This avoids the two concentric rims from interpolated blur levels.
function renderLights(lights,layer,mask,side,w,h,rad,planar){
 for(const light of lights){
  const {x,y,r,g,b,flux,strength,extent}=light;
  const at=Math.round(y)*w+Math.round(x),m=mask[at],radius=rad*m;
  if(radius<1.25||extent>2.3*radius)continue;
  const energy=strength*smooth((radius-1.25)/2.25)*smooth((2.3-extent/radius)/1.55)*
   (planar?.72:.58)*flux/(flux+1.15+.018*radius*radius);
  if(energy<.001)continue;
  const reach=radius*1.5,inv=1/(radius*radius),edge=Math.min(.42,.10+.75/radius);
  for(let v=Math.max(0,Math.ceil(y-reach));v<=Math.min(h-1,y+reach);v++){
   const dy=(v-y)**2;
   for(let u=Math.max(0,Math.ceil(x-reach));u<=Math.min(w-1,x+reach);u++){
    const i=v*w+u,p=i*4;
    if(!layer[p+3]||side[at]<=0&&side[i]>0)continue;
    const q=((u-x)**2+dy)*inv;
    if(q>=2.25)continue;
    const d=Math.sqrt(q);
    const disk=(1-.16*q)*smooth((1+edge-d)/(2*edge));
    const glow=.075*smooth(1-d/1.5)+.022*smooth((1.5-d)/.68);
    const visible=side[at]>0?1:1-smooth((m-mask[i]-.07)/.21);
    const amp=energy*(disk+glow)*visible;
    if(amp<=0)continue;
    for(let c=0;c<3;c++){
     const value=layer[p+c],lightChannel=c===0?r:c===1?g:b;
     const add=amp*(lightChannel/255)**2;
     layer[p+c]=Math.sqrt((value*value+65025*add)/(1+add))
    }
   }
  }
 }
}

function maskFor(rgb,w,h,focus,size,strokes,field,side=new Int8Array(w*h),cache={},fNumber=1.4){
 const a=new Float32Array(w*h);
 if(field)depthMask(rgb,w,h,focus,size,field,a,side,cache,fNumber);
 else{
 const n=w*h,fg=new Float32Array(n),bg=new Float32Array(n),prior=new Float32Array(n);
 const radius=Math.min(w,h)*[0,.17,.245,.335,.44,.58][size]*Math.sqrt(fNumber/1.4);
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

 for(let i=0;i<n;i++){
  const g=fg[i]/(fg[i]+bg[i]+.0001);
  a[i]=smooth((.66*g+.34*prior[i]-.32)/.43);
 }
 }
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
 for(let pass=0;pass<(field?1:3);pass++){
  const copy=a.slice();
  for(let i=w+1;i<w*h-w-1;i++)if(i%w&&i%w<w-1){
   let total=4*copy[i],den=4;
   for(let k=0;k<4;k++){
    const j=i+(k===0?-1:k===1?1:k===2?-w:w);
    if(field&&side[i]!==side[j])continue;
    const weight=field?1/(1+100*(copy[i]-copy[j])**2):1;
    total+=weight*copy[j];den+=weight
   }
   a[i]=total/den
  }
 }
 return a;
}
// Linear-light aperture convolution. Prefix sums give each scan line of the disk
// a constant cost, and a weighted denominator keeps in-focus edges out of the background.
function disks(rgb,w,h,mask,radius,planar=false,side=null,sign=-1,level=1,cache={}){
 const cover=sign===1?new Float32Array(w*h):null;
 const stride=5*(w+1),p=cache.prefix??=new Float64Array(stride*h),out=new Float32Array(w*h*3);
 const first=new Int32Array(h).fill(w),last=new Int32Array(h).fill(-1);
 if(cache.planar!==planar||!cache.specular){
  cache.planar=planar;
  const values=cache.specular=new Float32Array(w*h);
  for(let i=0;i<w*h;i++){
   const idx=i*3,x=Math.max(rgb[idx],rgb[idx+1],rgb[idx+2])/255,t=x*x;
   values[i]=1+(planar?1.15:.88)*t*t*t*t*t
  }
 }
 const spec=cache.specular;
 for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){
  const k=y*stride+5*x,idx=3*i;
  const belongs=side?(sign>0?side[i]>0:side[i]<=0):true;
  const m=mask[i];
  if(!belongs||m<=0){
   p[k+5]=p[k];p[k+6]=p[k+1];p[k+7]=p[k+2];p[k+8]=p[k+3];p[k+9]=p[k+4];continue
  }
  const v=smooth(m/.10)*(.003+.997*smooth(1-Math.abs(m-level)/.29))*spec[i];
  for(let c=0;c<3;c++)p[k+5+c]=p[k+c]+rgb[idx+c]*rgb[idx+c]*v;
  p[k+8]=p[k+3]+v;
  const alpha=cover?smooth((m-level*.52)/.16)*smooth((level+.31-m)/.22):0;
  p[k+9]=p[k+4]+alpha;
  if(cover?alpha>.001||Math.abs(m-level)<.27:Math.abs(m-level)<.27){
   if(first[y]>x)first[y]=x;last[y]=x
  }
 }
 const r=Math.max(1,Math.round(radius)),offset=new Int32Array(2*r+1);
 // A circular stop across the frame, including the corners.
 for(let dy=-r;dy<=r;dy++)offset[dy+r]=Math.floor(Math.sqrt((r+.42)**2-dy*dy));
 for(let y=0;y<h;y++){
  let start=first[y],end=last[y];
  if(cover){
   for(let j=Math.max(0,y-r);j<=Math.min(h-1,y+r);j++){
    start=Math.min(start,first[j]);end=Math.max(end,last[j])
   }
   if(end<0)continue;
   start=Math.max(0,start-r);end=Math.min(w-1,end+r);
  }
  const top=Math.max(-r,-y),bottom=Math.min(r,h-1-y);
  for(let x=start,i=y*w+x;x<=end;x++,i++){
  if(!cover&&side&&(side[i]>0||mask[i]<=0||Math.abs(mask[i]-level)>.265))continue;
  let red=0,g=0,b=0,den=0,area=0,alpha=0;
  for(let j=top;j<=bottom;j++){
   const k=(j+y)*stride,d=offset[j+r];
   const lo=k+5*Math.max(0,x-d),hi=k+5*Math.min(w,x+d+1);
   if(hi<=lo)continue;
   if(cover){area+=hi-lo;alpha+=p[hi+4]-p[lo+4]}
   red+=p[hi]-p[lo];g+=p[hi+1]-p[lo+1];b+=p[hi+2]-p[lo+2];den+=p[hi+3]-p[lo+3];
  }
  if(cover)cover[i]=area>0?5*alpha/area:0;
  if(den<1e-7){for(let c=0;c<3;c++)out[i*3+c]=rgb[i*3+c];continue}
  out[i*3]=Math.sqrt(Math.max(0,red/den));out[i*3+1]=Math.sqrt(Math.max(0,g/den));out[i*3+2]=Math.sqrt(Math.max(0,b/den));
 }
 }
 if(cover)out.cover=cover;
 return out;
}
function develop({source,W,H,focus,size,strokes,film,power,ev,grain,field=null,planar=false,lux=false,aperture=1.4},cache={}){
 const fNumber=stops50.includes(aperture)?aperture:1.4;
 const wide=1.4/fNumber;
 if(cache.source!==source){cache.source=source;cache.rgb=cache.map=cache.specular=cache.prefix=cache.layer=null}
 if(cache.field!==field){cache.field=field;cache.map=cache.layer=null}
 const scale=Math.min(1,(W*H>12500000?960:1080)/Math.max(W,H)),w=Math.round(W*scale),h=Math.round(H*scale);
 if(!cache.rgb){
 const peaks=new Int32Array(w*h);
 const rgb=cache.rgb=new Float32Array(w*h*3),counts=new Uint16Array(w*h);
 for(let y=0,i=0;y<H;y++)for(let x=0;x<W;x++,i+=4){
  const k=Math.floor(y*h/H)*w+Math.floor(x*w/W);
  const r=source[i],g=source[i+1],b=source[i+2];
  counts[k]++;rgb[3*k]+=r;rgb[3*k+1]+=g;rgb[3*k+2]+=b;
  const mx=Math.max(r,g,b);
  if(mx>199){
   const bright=.84*mx+.16*(.25*r+.65*g+.10*b);
   if(bright>199&&(bright>>1)>(peaks[k]>>>24))peaks[k]=r|(g<<8)|(b<<16)|((bright>>1)<<24)
  }
 }
 for(let i=0;i<rgb.length;i++)rgb[i]/=counts[Math.floor(i/3)];
 cache.lights=findLights(peaks,rgb,w,h);
 }
 const rgb=cache.rgb;
 const key=JSON.stringify([focus,size,strokes,power,planar,lux,fNumber]);
 if(!cache.layer||cache.key!==key){
 const side=new Int8Array(w*h),mask=maskFor(rgb,w,h,focus,size,strokes,field,side,cache,fNumber);
 // Relative disparity is not metric distance. Calibrate the maximum
 // circle of confusion to the entrance pupil of a virtual 50 mm lens.
 const pupilMM=50/fNumber;
 const rad=Math.min(w,h)*(.000896*pupilMM)*power/100;
 // Retain the shallow F1.4 plane. Lower the slope in the transition
 // region, keeping distant lights large and the depth order monotone.
 for(let i=0;i<mask.length;i++){
  const m=mask[i];
  // A soft transition immediately behind the subject, reaching the full disc at infinity.
  mask[i]=m*(.79+.21*m-(lux?.14*wide*(1-m)*(1-m):0))
 }
 const layer=new Float32Array(w*h*4);
 if(power){
  // Defocus varies continuously on either side of the focal distance.
  // Never sample an in-focus subject into a defocused background.
  const levels=[0,.12,.28,.49,.74,1];
  for(const sign of [-1,1]){
   let max=0;
   for(let i=0;i<w*h;i++)if((side[i]>0)===(sign>0))max=Math.max(max,mask[i]);
   let prev=rgb;
   if(max<=0)continue;
   const spill=sign===1?new Float32Array(w*h*4):null;
   const coverage=spill?new Float32Array(w*h):null;
   for(let j=1;j<levels.length&&levels[j-1]<max;j++){
    const lo=levels[j-1],hi=levels[j],next=disks(rgb,w,h,mask,rad*hi,planar||lux,side,sign,hi,cache);
    for(let i=0;i<w*h;i++){
     const same=(side[i]>0)===(sign>0),m=mask[i],k=4*i;
     if(same&&m>=lo&&m<=hi){
      const t=(m-lo)/(hi-lo),f=.72*t+.28*smooth(t);
      for(let c=0;c<3;c++)layer[k+c]=prev[i*3+c]+(next[i*3+c]-prev[i*3+c])*f;
      if(coverage)coverage[i]=(prev.cover?prev.cover[i]:1)*(1-f)+next.cover[i]*f;
      // Keep original sensor detail through the weak-defocus transition.
      // Do not mix a resized copy into the focal plane.
      const fade=field&&size<=2?smooth((m-.045)/.205):smooth((m-.045)/.245);
      layer[k+3]=fade*smooth(rad*m/1.95)*Math.min(1,power/20)
     }
     if(spill&&next.cover[i]>.003&&(!same||m<hi)){
      // Spread defocused foreground across both sides of an occluding edge.
      // The sign at a single pixel is unreliable on whiskers and thin objects.
      const guard=.99+.01*smooth(m/.13);
      const opacity=next.cover[i]*(same?smooth((hi-m)/.20):1)*Math.min(1,rad/5)*guard;
      if(opacity>spill[k+3]){
       for(let c=0;c<3;c++)spill[k+c]=next[i*3+c];
       spill[k+3]=opacity
      }
     }
    }
    prev=next
   }
   if(spill&&max>.24&&rad>1){
    // Extend the nearest visible backdrop under a defocused foreground.
    // Fade the inside of the silhouette too, not just its outside fringe.
    const n=w*h,nearest=new Int32Array(n),distance=new Uint16Array(n);
    for(let i=0;i<n;i++){
     nearest[i]=i;
     if(side[i]>0&&mask[i]>.105){
      distance[i]=65534;
      if(i%w&&distance[i-1]<distance[i]){nearest[i]=nearest[i-1];distance[i]=distance[i-1]+1}
      if(i>=w&&distance[i-w]<distance[i]){nearest[i]=nearest[i-w];distance[i]=distance[i-w]+1}
     }
    }
    for(let i=n-1;i>=0;i--){
     if(!distance[i])continue;
     if(i%w<w-1&&distance[i+1]<distance[i]){nearest[i]=nearest[i+1];distance[i]=distance[i+1]+1}
     if(i<n-w&&distance[i+w]<distance[i]){nearest[i]=nearest[i+w];distance[i]=distance[i+w]+1}
     if(distance[i]>rad*mask[i]+1||coverage[i]>.997)continue;
     const s=nearest[i],p=s*4,k=i*4,old=layer[p+3],f=(1-smooth(coverage[i]))*smooth((mask[i]-.17)/.18)*smooth((rad-1)/3);
     for(let c=0;c<3;c++){
      const bg=layer[p+c]*old+rgb[3*s+c]*(1-old);
      layer[k+c]+=(bg-layer[k+c])*f
     }
    }
   }
   if(spill)for(let i=0;i<w*h;i++){
    if(side[i]>0&&mask[i]>.17)continue;
    const k=i*4,opacity=smooth(spill[k+3]);
    if(opacity<=0)continue;
    const old=layer[k+3]*(1-opacity);
    for(let c=0;c<3;c++)layer[k+c]=(layer[k+c]*old+spill[k+c]*opacity)/(old+opacity);
    layer[k+3]=old+opacity
   }
  }
 }
 if(power&&rad>1.25)renderLights(cache.lights,layer,mask,side,w,h,rad,planar);
 // Interpolate premultiplied RGB so transparent pixels cannot leave a dark outline.
 for(let k=0;k<layer.length;k+=4){
  const alpha=layer[k+3];layer[k]*=alpha;layer[k+1]*=alpha;layer[k+2]*=alpha
 }
 cache.key=key;cache.layer=layer
 }
 const layer=cache.layer;
 const out=new Uint8ClampedArray(source.length),gain=2**(ev*.5),lut=new Float32Array(4096);
 for(let i=0;i<lut.length;i++){
  let v=i/2048;
  if(lux){
   // Dense midtone contrast, tapered shoulders and restrained highlights.
   let t=v+.075*v*(1-v);
   t=t<.765?t:.765+.235*(1-Math.exp(-4.255*(t-.765)));
   lut[i]=3.5+250*t+23*t*(1-t)*(2*t-1);
   continue
  }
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
   const q1=q+dx,q2=q+dy,q3=q1+dy;
   const a=layer[q+3],b1=layer[q1+3],c1=layer[q2+3],d1=layer[q3+3];
   let m=a*aa+b1*ab+c1*ac+d1*ad;
   let rr=0,gg=0,bb=0;
   if(m>0){
    rr=layer[q]*aa+layer[q1]*ab+layer[q2]*ac+layer[q3]*ad;
    gg=layer[q+1]*aa+layer[q1+1]*ab+layer[q2+1]*ac+layer[q3+1]*ad;
    bb=layer[q+2]*aa+layer[q1+2]*ab+layer[q2+2]*ac+layer[q3+2]*ad;
    // A soft, joint bilateral matte at native resolution. Sample across a
    // wider footprint only in ambiguous outline pixels, never on flat areas.
    const range=Math.max(a,b1,c1,d1)-Math.min(a,b1,c1,d1);
    if(range>.22&&scale<1){
     let den=0,red=0,green=0,blue=0,al=0;
     for(let t=Math.max(0,y0-1);t<=Math.min(h-1,y0+2);t++){
      const ry=(t-yy)**2;
      for(let j=Math.max(0,x0-1);j<=Math.min(w-1,x0+2);j++){
       const n=t*w+j,k=3*n,p=4*n;
       const diff=(rgb[k]-source[i])**2+(rgb[k+1]-source[i+1])**2+(rgb[k+2]-source[i+2])**2;
       const wt=1/((1+diff/340)*(.58+ry+(j-xx)**2)**2);
       den+=wt;al+=wt*layer[p+3];red+=wt*layer[p];green+=wt*layer[p+1];blue+=wt*layer[p+2]
      }
     }
     const f=.97*smooth((range-.22)/.35);
     m+=(al/den-m)*f;rr+=(red/den-rr)*f;gg+=(green/den-gg)*f;bb+=(blue/den-bb)*f
    }
   }
   let detail=0;
   if(m<.85&&x>0&&x+1<W&&y>0&&y+1<H){
    // Luminance-only, with a noise gate and a hard limit on edge halos.
    const line=4*W;
    let contrast=0;
    for(let c=0;c<3;c++){
     const p=i+c;
     contrast+=(c===1?.625:c===0?.25:.125)*(source[p]-.25*(source[p-4]+source[p+4]+source[p-line]+source[p+line]))
    }
    detail=(lux?.66:.56)*Math.max(-14,Math.min(14,contrast))*smooth((Math.abs(contrast)-2)/6);
   }
   const d=(x/W-.5)**2+(y/H-.5)**2,light=gain*(1-(lux?.88:planar?.46:.64)*(.15+.85*wide*wide)*d*d);
   const factor=light*2048/255,sharp=1-m;
   let r=lut[Math.max(0,Math.min(4095,Math.round(((source[i]+detail)*sharp+rr)*factor)))],
       g=lut[Math.max(0,Math.min(4095,Math.round(((source[i+1]+detail)*sharp+gg)*factor)))],
       b=lut[Math.max(0,Math.min(4095,Math.round(((source[i+2]+detail)*sharp+bb)*factor)))];
   let l=.27*r+.62*g+.11*b,s=l/255;
   if(planar){
    const chroma=1.055-.055*smooth((s-.7)/.3);
    r=l+(r-l)*chroma+1.8*s;g=l+(g-l)*chroma+.7;b=l+(b-l)*chroma+1.6*(1-s);
   }
   if(lux){
    const warmth=4*s*(1-s),chroma=1.045-.045*smooth((s-.72)/.27);
    r=l+(r-l)*chroma+2.2*warmth;g=l+(g-l)*chroma+.32*warmth;b=l+(b-l)*chroma-1.15*warmth+1.6*(1-s)**2
   }
   if(film===0){r=r*.96+l*.04+6*s;g=g*.95+l*.05+1;b=b*.93+l*.07+5-15*s}
   if(film===1){r=r*1.05-6;g=g*1.03+1;b=b*1.04+5-8*s}
   if(film===2){r=g=b=(l-122)*1.13+122}
   if(film===4){
    // N DIGITAL 100. Preserve luminance detail and gently mute the midtones.
    // Restrict the rose tint to warm hues, keeping neutral whites clean.
    const y=.27*r+.62*g+.11*b,t=sat(y/255),mid=4*t*(1-t);
    const warm=smooth((r-g-3)/24)*smooth((g-b+5)/24)*(1-smooth((r-b-92)/75));
    const cool=smooth((b-r-5)/45);
    const chroma=.92-.04*mid+.038*warm*mid;
    const tone=y+4.2*(1-t)**3+1.6*mid;
    r=tone+(r-y)*chroma+mid*(1.65*warm-.85*cool);
    g=tone+(g-y)*chroma+mid*(.42*cool-.65*warm);
    b=tone+(b-y)*chroma+mid*(.85+1.55*warm+.6*cool);
   }
   const noise=(rand()+rand()+rand()-1.5)*grain*.21*(.55+1.8*s*(1-s));
   out[i]=r+noise;out[i+1]=g+noise;out[i+2]=b+noise;out[i+3]=255;
  }
 }
 return out;
}
if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
 const cache={};
 self.onmessage=({data:params})=>{
  try{
   if(!params.source)params.source=cache.source;
   if(params.field===undefined)params.field=cache.field;
   const data=develop(params,cache);
   self.postMessage({data},[data.buffer])
  }catch(error){self.postMessage({error:String(error)})}
 }
}
if(typeof module!=='undefined')module.exports={develop,disks,maskFor,normalizeDepth,findLights,renderLights,registerDepth};
