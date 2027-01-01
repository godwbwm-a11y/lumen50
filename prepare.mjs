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
try{
 const [model,license]=await Promise.all([fetchBytes(base),fetchBytes('https://www.apache.org/licenses/LICENSE-2.0.txt')]);
 if(createHash('sha256').update(model).digest('hex')!==sha)throw Error('unexpected weights');
 await mkdir('dist/models',{recursive:true});
 await writeFile('dist/models/LICENSE.txt',license);
 await writeFile('dist/models/NOTICE.txt','Depth Anything V2 Small, ONNX Community conversion, unmodified. Apache 2.0\nhttps://huggingface.co/onnx-community/depth-anything-v2-small\nhttps://github.com/DepthAnything/Depth-Anything-V2\n');
 await writeFile('dist/models/depth-v2-q8.onnx',model);
 console.log('Depth model staged');
}catch(e){console.warn('Model mirror unavailable, browser will use upstream.',e.message)}
