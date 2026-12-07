self.onmessage=e=>{try{const {w,h,src,rgb,trim,clean,feather}=e.data;const dst=new Uint8ClampedArray(src); const radius=Math.max(3,Math.min(18,Math.round(Math.max(w,h)/130)));
 const dirs=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]];
 const clamp=v=>Math.max(0,Math.min(1,v));
 if(trim||clean||feather)for(let y=0;y<h;y++){
 for(let x=0;x<w;x++){
 const i=(y*w+x)*4,a=src[i+3]/255;if(!a)continue;
 let low=a;
 for(const [dx,dy] of dirs){const xx=Math.max(0,Math.min(w-1,x+dx*radius)),yy=Math.max(0,Math.min(h-1,y+dy*radius));low=Math.min(low,src[(yy*w+xx)*4+3]/255);}
 if(low>.97&&a>.97)continue;
 let f=-1,b=-1,fd=Infinity,bd=Infinity;
 for(let d=1;d<=radius*3;d+=Math.max(1,Math.floor(radius/3))){
 for(const [dx,dy] of dirs){const xx=x+dx*d,yy=y+dy*d;if(xx<0||xx>=w||yy<0||yy>=h)continue;const j=(yy*w+xx)*4,m=src[j+3],dist=d*Math.hypot(dx,dy);
 if(m>=250&&j!==i&&dist<fd){f=j;fd=dist;}
 if(m<=8&&dist<bd){b=j;bd=dist;}
 }if(f>=0&&b>=0)break;
 }
 let alpha=a,confidence=0,estimate=a;
 if(f>=0&&b>=0){
 let dot=0,norm=0;for(let c=0;c<3;c++){const v=rgb[f+c]-rgb[b+c];dot+=(rgb[i+c]-rgb[b+c])*v;norm+=v*v;}
 if(norm>1600){
 estimate=clamp(dot/norm);let residual=0;for(let c=0;c<3;c++){const e=rgb[i+c]-rgb[b+c]-estimate*(rgb[f+c]-rgb[b+c]);residual+=e*e;}
 confidence=clamp(1-Math.sqrt(residual)/(Math.sqrt(norm)*.4+12));
 const protection=estimate>.45&&a<.8?.45:1;
 alpha=a+(Math.min(a,estimate)-a)*trim*confidence*protection;
 // Strong local background match, restricted to the uncertain boundary.
 const db=Math.hypot(rgb[i]-rgb[b],rgb[i+1]-rgb[b+1],rgb[i+2]-rgb[b+2]);
 const df=Math.hypot(rgb[i]-rgb[f],rgb[i+1]-rgb[f+1],rgb[i+2]-rgb[f+2]);
 if(a<.995&&estimate<.30&&db<35&&df>db+45){
 const evidence=clamp(1-db/35)*clamp((df-db-45)/70);
 alpha*=1-Math.min(1,trim*1.5)*evidence*.85;
 }
 if(clean&&estimate<.98&&alpha>.02){const mix=clean*confidence*Math.min(.95,(1-estimate)*1.5);for(let c=0;c<3;c++){const recovered=estimate>.15?Math.max(0,Math.min(255,(rgb[i+c]-(1-estimate)*rgb[b+c])/estimate)):rgb[f+c];dst[i+c]=rgb[i+c]*(1-mix)+recovered*mix;}}
 }
 }
 // Smooth only between neighbors with similar source color and mask.
 if(feather&&a>.02&&a<.98){
 let sum=a*2,weight=2;
 for(const [dx,dy] of dirs){const xx=x+dx,yy=y+dy;if(xx<0||xx>=w||yy<0||yy>=h)continue;const j=(yy*w+xx)*4,na=src[j+3]/255;if(Math.abs(na-a)>.45)continue;let delta=0;for(let c=0;c<3;c++)delta+=Math.abs(rgb[i+c]-rgb[j+c]);const k=1/(1+delta/35);sum+=na*k;weight+=k;}
 alpha+=feather*.35*(sum/weight-a);
 }
 // Conservative local spill suppression only when background and foreground samples support it.
 if(clean&&f>=0&&b>=0&&a<.97&&confidence>.25&&alpha>.02){
 const bgGreen=rgb[b+1]-Math.max(rgb[b],rgb[b+2]),fgGreen=rgb[f+1]-Math.max(rgb[f],rgb[f+2]);
 if(bgGreen>12&&fgGreen<8){const excess=Math.max(0,dst[i+1]-Math.max(dst[i],dst[i+2])-Math.max(0,fgGreen));dst[i+1]-=excess*clean*confidence*(1-a*.5);}
 }
 dst[i+3]=Math.round(255*clamp(alpha));
 }
 
 }
 

self.postMessage({dst},[dst.buffer]);}catch(e){self.postMessage({error:e.message||String(e)});}};