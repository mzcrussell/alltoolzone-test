// AllToolZone V6.0 hybrid local color matting: operates locally on the existing AI alpha mask.
self.onmessage = event => {
 try {
  const {w,h,src,rgb,trim=0,clean=0,feather=0,profile='balanced'}=event.data;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||src.length!==w*h*4||rgb.length!==src.length)throw Error('Invalid refinement image');
  const dst=new Uint8ClampedArray(src);
  if(!(trim||clean||feather)||profile==='original'){self.postMessage({dst},[dst.buffer]);return;}
  const radius=Math.max(5,Math.min(26,Math.round(Math.max(w,h)/85)));
  const step=Math.max(1,Math.floor(radius/3));
  const dirs=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]];
  const clamp=v=>Math.max(0,Math.min(1,v));
  const clampByte=v=>Math.max(0,Math.min(255,v));
  const isGreen=profile==='green', isHair=profile==='hair', isProduct=profile==='product';
  // Protect the confident foreground; sample two local colors only where the mask changes.
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const i=(y*w+x)*4,a=src[i+3]/255;
   if(a===0)continue;
   let low=a;
   for(let d=0;d<8;d++){
    const [dx,dy]=dirs[d],xx=Math.max(0,Math.min(w-1,x+dx*radius)),yy=Math.max(0,Math.min(h-1,y+dy*radius));
    low=Math.min(low,src[(yy*w+xx)*4+3]/255);
   }
   if(low>.985&&a>.985)continue;
   let fg=-1,bg=-1,fd=Infinity,bd=Infinity;
   for(let distance=1;distance<=radius*3;distance+=step){
    for(let k=0;k<8;k++){
     const [dx,dy]=dirs[k],xx=x+dx*distance,yy=y+dy*distance;
     if(xx<0||xx>=w||yy<0||yy>=h)continue;
     const j=(yy*w+xx)*4,v=src[j+3],dist=distance*(dx&&dy?1.41421356237:1);
     if(v>=252&&j!==i&&dist<fd){fd=dist;fg=j;}
     if(v<=7&&dist<bd){bd=dist;bg=j;}
    }
    if(fg>=0&&bg>=0)break;
   }
   let alpha=a;
   let confidence=0,estimate=a;
   if(fg>=0&&bg>=0){
    let dot=0,norm=0;
    for(let c=0;c<3;c++){
     const delta=rgb[fg+c]-rgb[bg+c];
     dot+=(rgb[i+c]-rgb[bg+c])*delta;
     norm+=delta*delta;
    }
    if(norm>1800){
     estimate=clamp(dot/norm);
     let residual=0;
     for(let c=0;c<3;c++){const v=rgb[i+c]-rgb[bg+c]-estimate*(rgb[fg+c]-rgb[bg+c]);residual+=v*v;}
     confidence=clamp(1-Math.sqrt(residual)/(Math.sqrt(norm)*.40+13));
     const db=Math.hypot(rgb[i]-rgb[bg],rgb[i+1]-rgb[bg+1],rgb[i+2]-rgb[bg+2]);
     const df=Math.hypot(rgb[i]-rgb[fg],rgb[i+1]-rgb[fg+1],rgb[i+2]-rgb[fg+2]);
     const evidence=clamp((df-db+15)/100)*clamp(1-db/110);
     const minConfidence=isGreen?.17:.27;
     if(confidence>minConfidence&&estimate<a){
      const profileStrength=isGreen?1.50:isProduct?1.30:isHair?.65:1;
      let pull=trim*profileStrength*confidence*(.35+.65*evidence);
      // Strong background evidence can override an opaque mask near a boundary.
      if(db<32&&df>db+65&&estimate<.16&&confidence>.65)pull=Math.max(pull, .85+.15*trim);
      if(isHair&&a>.70&&evidence<.65)pull*=.55; // keep solid hair strands
      alpha=a-(a-estimate)*clamp(pull);
      // Remove translucent background-colored remnants surrounding the subject.
      if(estimate<.23&&db<49&&df>db+30&&low<.85){
       const bgMatch=clamp((49-db)/49)*clamp((df-db-30)/95);
       alpha*=1-clamp((isGreen?.72:isProduct?.80:.50)*trim*bgMatch*confidence*1.8);
      }
     }else if(isHair&&confidence>.45&&estimate>a&&a>.07&&a<.75){
      alpha+=Math.min(.15,(estimate-a)*feather*.6*confidence);
     }
     // Recover a foreground edge color from a locally sampled background color.
     if(clean>0&&alpha>.06&&alpha<.985&&confidence>.19){
      // Bounded interpolation toward a sampled foreground, avoiding unstable division by alpha.
      const recoveryStrength=clamp(clean*confidence*(1-alpha)*1.4);
      for(let c=0;c<3;c++){
       const correction=Math.max(-55,Math.min(55,rgb[fg+c]-rgb[i+c]));
       dst[i+c]=clampByte(rgb[i+c]+correction*recoveryStrength);
      }
      // Remove a green halo only when the local background is greener than the local foreground.
      const bgExcess=rgb[bg+1]-Math.max(rgb[bg],rgb[bg+2]);
      const fgExcess=rgb[fg+1]-Math.max(rgb[fg],rgb[fg+2]);
      const currentExcess=dst[i+1]-Math.max(dst[i],dst[i+2]);
      if(bgExcess>14&&fgExcess<10&&currentExcess>Math.max(0,fgExcess)){
       const extra=currentExcess-Math.max(0,fgExcess);
       dst[i+1]=clampByte(dst[i+1]-extra*clean*confidence*(isGreen?1:.55));
      }
     }
    }
   }
   if(feather&&alpha>.02&&alpha<.98){
    let sum=a*2,weight=2;
    for(let k=0;k<8;k++){
     const [dx,dy]=dirs[k],xx=x+dx,yy=y+dy;if(xx<0||xx>=w||yy<0||yy>=h)continue;
     const j=(yy*w+xx)*4,other=src[j+3]/255;
     if(Math.abs(other-a)>.38)continue;
     const dist=Math.abs(rgb[i]-rgb[j])+Math.abs(rgb[i+1]-rgb[j+1])+Math.abs(rgb[i+2]-rgb[j+2]);
     const kcol=1/(1+dist/35);sum+=other*kcol;weight+=kcol;
    }
    alpha=clamp(alpha+feather*(isHair?.16:isProduct?.06:.11)*(sum/weight-a));
   }
   // Continuous low-alpha taper avoids a hard cutoff.
   if(alpha<.08)alpha*=alpha/.08;
   dst[i+3]=Math.round(255*clamp(alpha));
  }
  // Small edge-aware alpha smoothing pass; never alter RGB or confident interior.
  const smooth=new Uint8ClampedArray(dst);
  const strength=isProduct?.24:isHair?.38:.32;
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const i=(y*w+x)*4,a=dst[i+3];if(a===0||a===255)continue;
    let sum=a*4,weight=4;
    for(const [dx,dy] of dirs){
      const j=((y+dy)*w+x+dx)*4;
      const delta=Math.abs(rgb[i]-rgb[j])+Math.abs(rgb[i+1]-rgb[j+1])+Math.abs(rgb[i+2]-rgb[j+2]);
      const k=1/(1+delta/45);sum+=dst[j+3]*k;weight+=k;
    }
    smooth[i+3]=Math.min(src[i+3],Math.round(a+(sum/weight-a)*strength));
  }
  self.postMessage({dst:smooth},[smooth.buffer]);
 }catch(error){self.postMessage({error:error?.message||String(error)});}
};