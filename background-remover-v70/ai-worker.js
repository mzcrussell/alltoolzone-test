import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/+esm';
ort.env.wasm.wasmPaths='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
ort.env.wasm.numThreads=1;
const models={
 matting:{url:'https://huggingface.co/FixedSeed/lattice-vision/resolve/main/birefnet-lite-matting-512-fp16.onnx',size:512,direct:false},
 hd:{url:'https://huggingface.co/clevr-tools/birefnet-lite-web/resolve/f01535d/birefnet_lite_768_fp16w.onnx',size:768,direct:false,bytes:104329641},
 portrait:{url:'https://huggingface.co/onnx-community/modnet-webnn/resolve/7d01775/onnx/model.onnx',size:256,direct:true,bytes:25888640},
 fast:{url:'https://huggingface.co/clevr-tools/birefnet-lite-web/resolve/main/birefnet_lite_512_fp16w.onnx',size:512,direct:false}
};
let session=null,loadedKey='',gpuRuntime=null,activeBackend='WASM';
async function modelBytes(m){
 let cache=null;try{cache=await caches.open('alltoolzone-birefnet-v1');}catch{}
 let response=null;try{response=await cache?.match(m.url);}catch{}
 if(!response){response=await fetch(m.url);if(!response.ok)throw Error('Model HTTP '+response.status);try{await cache?.put(m.url,response.clone());}catch{}}
 const bytes=await response.arrayBuffer();
 if(bytes.byteLength<1000000||(m.bytes&&bytes.byteLength!==m.bytes)){try{await cache?.delete(m.url);}catch{}throw Error('Invalid model file');}
 return bytes;
}
function validate(tensor,m){
 const values=tensor.type==='float16'&&tensor.data instanceof Uint16Array
 ?Float32Array.from(tensor.data,v=>{const sign=v&32768?-1:1,exp=(v>>>10)&31,frac=v&1023;return exp===31?(frac?NaN:sign*Infinity):sign*(exp?Math.pow(2,exp-15)*(1+frac/1024):Math.pow(2,-14)*frac/1024);})
 :Float32Array.from(tensor.data);
 if(values.length!==m.size*m.size)throw Error('Unexpected AI output dimensions');
 let lo=Infinity,hi=-Infinity;
 for(let i=0;i<values.length;i++){const v=values[i];if(!Number.isFinite(v))throw Error('Invalid AI mask values');if(v<lo)lo=v;if(v>hi)hi=v;}
 if(hi-lo<0.0001)throw Error('Nearly constant AI mask');
 if(m.direct&&(lo<-.01||hi>1.01))throw Error('Unexpected portrait alpha values');
 return {values,range:[lo,hi]};
}
async function createSession(runtime,bytes,backend){
 return runtime.InferenceSession.create(bytes,{executionProviders:[backend],graphOptimizationLevel:'all'});
}
async function runInference(runtime,current,m,pixels){
 const input=new runtime.Tensor('float32',pixels,[1,3,m.size,m.size]);
 const result=await current.run({[current.inputNames[0]]:input});
 return validate(result[current.outputNames[0]],m);
}
self.onmessage=async event=>{
 const {pixels,mode,acceleration}=event.data;
 const m=models[mode];
 if(!m){self.postMessage({error:'Unknown image type'});return;}
 const start=performance.now();
 const wantsGPU=acceleration==='gpu';
 let backend='WASM',result=null,setup=0,inference=0;
 try{
   let bytes=null;
   const requestedKey=mode+':'+(wantsGPU?'gpu':'wasm');
   if(loadedKey!==requestedKey||!session){
     if(session){try{await session.release();}catch{}session=null;loadedKey='';}
     self.postMessage({status:'Loading selected AI model…'});
     bytes=await modelBytes(m);
     if(wantsGPU){
       try{
         if(!self.navigator.gpu)throw Error('WebGPU not supported');
         const adapter=await self.navigator.gpu.requestAdapter();
         if(!adapter)throw Error('No WebGPU adapter');
         if(!gpuRuntime)gpuRuntime=await import('https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/webgpu/+esm');
         gpuRuntime.env.wasm.wasmPaths='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
         session=await createSession(gpuRuntime,bytes,'webgpu');
         backend='WebGPU';
       }catch(gpuError){
         self.postMessage({status:'GPU unavailable ('+(gpuError?.message||'initialization failed')+'). Using stable CPU…'});
         session=await createSession(ort,bytes,'wasm');
         backend='WASM fallback';
       }
     }else{session=await createSession(ort,bytes,'wasm');backend='WASM';}
     loadedKey=requestedKey;activeBackend=backend;
   }else{backend=activeBackend;}
   setup=performance.now()-start;
   self.postMessage({status:'AI is detecting the subject ('+backend+')…'});
   let t=performance.now();
   try{result=await runInference(backend==='WebGPU'?gpuRuntime:ort,session,m,pixels);inference=performance.now()-t;}
   catch(error){
     if(backend!=='WebGPU')throw error;
     self.postMessage({status:'GPU inference failed; recovering with stable CPU…'});
     try{await session.release();}catch{}
     session=null;loadedKey='';
     if(!bytes)bytes=await modelBytes(m);
     session=await createSession(ort,bytes,'wasm');
     backend='WASM fallback';
     setup=performance.now()-start;
     t=performance.now();
     result=await runInference(ort,session,m,pixels);
     inference=performance.now()-t;
     loadedKey=requestedKey;activeBackend=backend;
   }
   self.postMessage({values:result.values,size:m.size,direct:m.direct,range:result.range,backend,setup,inference},[result.values.buffer]);
 }catch(error){
   if(session){try{await session.release();}catch{}session=null;}loadedKey='';
   self.postMessage({error:error?.message||String(error)});
 }
};
