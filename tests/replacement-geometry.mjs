import * as T from '../vendor/three/build/three.module.js';
import {GLTFLoader} from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import {smoothBody} from '../surface-detail.js';
import {smoothSkinNormals} from '../appearance.js';
import fs from 'node:fs';import assert from 'node:assert/strict';
globalThis.ProgressEvent=class {};
const data=fs.readFileSync('vendor/bundled/MakeHuman.glb');
const gltf=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
let mesh;gltf.scene.traverse(o=>{if(o.isSkinnedMesh)mesh=o;});
gltf.scene.updateMatrixWorld(true);
const g=mesh.geometry,original=g.attributes.position.array.slice(),lookup=new Map(),indices=[];
for(let i=0;i<original.length;i+=3){const key=original.slice(i,i+3).join(',');if(!lookup.has(key))lookup.set(key,lookup.size);indices.push(lookup.get(key));}
const bodyRig={mesh,original,indices},accessories=[];
const app=fs.readFileSync('app.js','utf8');
const updateHeadMask=new Function('T','bodyRig','accessories','smoothSkinNormals',app.slice(app.indexOf('function updateHeadMask(){'),app.indexOf('function fitReplacementHead(a){'))+';return updateHeadMask;')(T,bodyRig,accessories,smoothSkinNormals);
function topology(){
 const edges=new Map();for(let i=0;i<g.index.count;i+=3)for(let j=0;j<3;j++){
  const a=indices[g.index.getX(i+j)],b=indices[g.index.getX(i+(j+1)%3)],k=[a,b].sort((a,b)=>a-b).join(':');
  const counts=edges.get(k)||[0,0];counts[0]++;counts[1]+=a<b?1:-1;edges.set(k,counts);
 }
 return [g.index.count/3,[...edges.values()].filter(([n])=>n===1).length,[...edges.values()].filter(([n,w])=>n===2&&w).length,[...edges.values()].filter(([n])=>n>2).length];
}
const before=topology();accessories.push({replacement:'Head'});updateHeadMask();const after=topology();console.log({before,after});
assert(after[0]<before[0]);assert(after[1]<=before[1]);assert(after[2]<=before[2]);assert.equal(after[3],0);
for(let level=1;level<=2;level++){
 const smooth=smoothBody(mesh,original,level);smooth.computeBoundingBox();console.log(level,smooth.boundingBox.max.y,smooth.index.count);
 assert(smooth.boundingBox.max.y<.612);assert(smooth.index.array.every(i=>i<smooth.attributes.position.count));
}
accessories.length=0;updateHeadMask();assert.deepEqual(topology(),before);assert.deepEqual(g.attributes.position.array,original);
console.log('Actual MakeHuman head removal, closed cap, smooth preview/export and restore passed');
