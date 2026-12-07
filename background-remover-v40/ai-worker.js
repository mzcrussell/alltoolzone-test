import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/+esm';
ort.env.wasm.wasmPaths='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
ort.env.wasm.numThreads=1;
const url='https://huggingface.co/clevr-tools/birefnet-lite-web/resolve/main/birefnet_lite_512_fp16w.onnx';
let session;
self.onmessage=async e=>{try{const t=performance.now();if(!session){self.postMessage({status:'Downloading or reading cached AI model…'});let cache;try{cache=await caches.open('alltoolzone-birefnet-v1');}catch{}let response;try{response=await cache?.match(url);}catch{}if(!response){response=await fetch(url);if(!response.ok)throw Error('Model HTTP '+response.status);try{await cache?.put(url,response.clone());}catch{}}const bytes=await response.arrayBuffer();if(bytes.byteLength<1000000){await cache?.delete(url);throw Error('Incomplete model');}self.postMessage({status:'Initializing AI model in worker…'});session=await ort.InferenceSession.create(bytes,{executionProviders:['wasm'],graphOptimizationLevel:'all'});}
const setup=performance.now()-t;self.postMessage({status:'AI is detecting the subject in worker…'});const start=performance.now();const {pixels,professional}=e.data;const input=new ort.Tensor('float32',pixels,[1,3,512,512]);const out=await session.run({[session.inputNames[0]]:input});const values=new Float32Array(out[session.outputNames[0]].data);if(values.length!==512*512||!values.every(Number.isFinite))throw Error('Invalid AI mask');if(professional){
self.postMessage({status:'Professional mode: second AI pass (mirrored image)…'});
const n=512,p=n*n,flip=new Float32Array(pixels.length);
for(let c=0;c<3;c++)for(let y=0;y<n;y++)for(let x=0;x<n;x++)flip[c*p+y*n+x]=pixels[c*p+y*n+n-1-x];
const second=await session.run({[session.inputNames[0]]:new ort.Tensor('float32',flip,[1,3,n,n])});
const v=second[session.outputNames[0]].data;
if(v.length!==p||!v.every(Number.isFinite))throw Error('Invalid second AI mask');
const sigmoid=x=>1/(1+Math.exp(-Math.max(-30,Math.min(30,x))));
for(let y=0;y<n;y++)for(let x=0;x<n;x++){const i=y*n+x;const q=Math.max(1e-6,Math.min(1-1e-6,(sigmoid(values[i])+sigmoid(v[y*n+n-1-x]))/2));values[i]=Math.log(q/(1-q));}
}
self.postMessage({values,setup,inference:performance.now()-start},[values.buffer]);}catch(e){self.postMessage({error:e.message||String(e)});}};