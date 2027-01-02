// Stage the same verified public weights for browsers unable to reach the model host.
import {mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const base='https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model_quantized.onnx';
const sha='fcf51f1b230362b28690bb9d1809bf0431f29cad20534e3f589bd7285547f20d';
const fetchBytes=async url=>{
 const res=await fetch(url,{signal:AbortSignal.timeout(45000)});
 if(!res.ok)throw Error(String(res.status));
 return Buffer.from(await res.arrayBuffer())
};
// Only the build host contacts upstream servers. Serve the exact pinned
// release, notices and the model from this site's origin.
const runtime='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
const github='https://raw.githubusercontent.com/microsoft/onnxruntime/v1.22.0/';
const files=['ort.wasm.min.mjs','ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm'];
await Promise.all(['runtime','models'].map(name=>mkdir('dist/'+name,{recursive:true})));
async function stage(file,urls){
 let last;
 for(const url of urls){
  try{
   const data=await fetchBytes(url);
   if(file.endsWith('.wasm')&&data.readUInt32BE(0)!==0x0061736d)throw Error('invalid wasm');
   if(file.endsWith('onnx')&&createHash('sha256').update(data).digest('hex')!==sha)throw Error('unexpected weights');
   await writeFile('dist/'+file,data);return
  }catch(e){last=e}
 }
 throw Error(file+' '+last.message)
}
await Promise.all([
 stage('models/depth-v2-q8.onnx',[base,base+'?download=true']),
 stage('models/LICENSE.txt',['https://www.apache.org/licenses/LICENSE-2.0.txt','https://raw.githubusercontent.com/DepthAnything/Depth-Anything-V2/main/LICENSE']),
 ...files.map(name=>stage('runtime/'+name,[runtime+name,'https://unpkg.com/onnxruntime-web@1.22.0/dist/'+name])),
 ...['LICENSE','ThirdPartyNotices.txt'].map(name=>stage('runtime/'+(name==='LICENSE'?'LICENSE.txt':name),[github+name,'https://cdn.jsdelivr.net/gh/microsoft/onnxruntime@v1.22.0/'+name])),
 writeFile('dist/models/NOTICE.txt','Depth Anything V2 Small, ONNX Community conversion, unmodified. Apache 2.0\\nhttps://huggingface.co/onnx-community/depth-anything-v2-small\\nhttps://github.com/DepthAnything/Depth-Anything-V2\\n'.replaceAll('\\n','\n'))
]);
