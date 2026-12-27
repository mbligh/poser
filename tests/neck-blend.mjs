import * as T from '../vendor/three/build/three.module.js';
import {GLTFLoader} from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import {STLExporter} from '../vendor/three/examples/jsm/exporters/STLExporter.js';
import {STLLoader} from '../vendor/three/examples/jsm/loaders/STLLoader.js';
import {smoothBody} from '../surface-detail.js';
import {smoothSkinNormals} from '../appearance.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
globalThis.ProgressEvent=class {};
const data=fs.readFileSync('vendor/bundled/MakeHuman.glb');
const gltf=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
let mesh;gltf.scene.traverse(o=>{if(o.isSkinnedMesh)mesh=o;});
gltf.scene.updateMatrixWorld(true);
const g=mesh.geometry,original=g.attributes.position.array.slice(),lookup=new Map(),indices=[];
for(let i=0;i<original.length;i+=3){const key=original.slice(i,i+3).join(',');if(!lookup.has(key))lookup.set(key,lookup.size);indices.push(lookup.get(key));}
const bodyRig={mesh,original,indices},accessories=[{replacement:'Head'}],app=fs.readFileSync('app.js','utf8'),clay=new T.MeshStandardMaterial();
const updateHeadMask=new Function('T','bodyRig','accessories','smoothSkinNormals',app.slice(app.indexOf('function updateHeadMask(){'),app.indexOf('function fitReplacementHead(a){'))+';return updateHeadMask;')(T,bodyRig,accessories,smoothSkinNormals);
updateHeadMask();
const port=await new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const port=s.address().port;s.close(()=>resolve(port));});});
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'poser-neck-test-'));
const server=spawn('./serve',['--port',String(port),'--equipment-dir',dir],{stdio:'ignore'});
let input,output;
const proxy=async(url,options)=>{
 input=Buffer.from(options.body);const r=await fetch('http://127.0.0.1:'+port+url,options);
 if(r.ok)output=Buffer.from(await r.clone().arrayBuffer());
 return r;
};
const blend=new Function('T','STLExporter','STLLoader','bodyRig','clay','fetch',app.slice(app.indexOf('async function applyNeckBlend('),app.indexOf('async function previewDetail('))+';return applyNeckBlend;')(T,STLExporter,STLLoader,bodyRig,clay,proxy);
function triangles(stl){
 const count=stl.readUInt32LE(80);assert.equal(stl.length,84+count*50);
 return Array.from({length:count},(_,i)=>Array.from({length:3},(_,j)=>Array.from({length:3},(_,k)=>stl.readFloatLE(96+i*50+j*12+k*4))));
}
function far(tris,predicate){return new Set(tris.flat().filter(v=>predicate(v[1])).map(v=>v.join(',')));}
function topology(tris){
 const edges=new Map();
 for(const tri of tris)for(let j=0;j<3;j++){
  const key=[tri[j].join(','),tri[(j+1)%3].join(',')].sort().join(':');edges.set(key,(edges.get(key)||0)+1);
 }
 assert([...edges.values()].every(n=>n===2),'Fused STL must be watertight');
}
function fixture(level,offset=0,open=false){
 const head={mesh:new T.Object3D(),neckBlend:.5};
 const group=new T.Group(),body=new T.Mesh(level?smoothBody(mesh,original,level):g.clone());
 body.userData.sourceMesh=mesh;
 const headGeometry=new T.SphereGeometry(2.25/(32/1.7),96,64).translate(0,.708+offset,.06);
 if(open){
  const pos=headGeometry.attributes.position,idx=headGeometry.index.array,kept=[];
  for(let i=0;i<idx.length;i+=3){
   const tri=Array.from(idx.subarray(i,i+3));if(tri.every(j=>pos.getY(j)>.598))kept.push(...tri);
  }
  headGeometry.setIndex(kept);
 }
 const hat=new T.Mesh(headGeometry);
 hat.userData.sourceMesh=head.mesh;
 const unrelated=new T.Mesh(new T.BoxGeometry(.2,.2,.2));group.add(body,hat,unrelated);
 return {head,group,unrelated};
}
try{
 for(let i=0;i<100;i++){try{if((await fetch('http://127.0.0.1:'+port+'/api/equipment')).ok)break;}catch{}await new Promise(r=>setTimeout(r,50));}
 for(const level of [0,1]){
  const {head,group,unrelated}=fixture(level);
  await blend(group,{height:32},head);
  assert.equal(group.children.length,2);assert(group.children.includes(unrelated),'Equipment stays separate and untouched');
  const n=input.readUInt32LE(0),body=triangles(input.subarray(4,4+n)),hat=triangles(input.subarray(4+n)),result=triangles(output);
  topology(result);
  const unchanged=[...far(body,y=>y<9),...far(hat,y=>y>14)],out=far(result,y=>y<9||y>14);
  assert(unchanged.every(key=>out.has(key)),'Remote surface vertex coordinates must be identical');
  console.log('Quality',level,'closed union,',unchanged.length,'unchanged distant vertices');
 }
 const open=fixture(1,0,true);open.head.neckBlend=2;
 const capped=await blend(open.group,{height:32},open.head);
 assert.equal(capped,1,'Open neck ring must be capped');
 const n=input.readUInt32LE(0),body=triangles(input.subarray(4,4+n)),hat=triangles(input.subarray(4+n)),result=triangles(output);
 topology(result);
 const distant=[...far(body,y=>y<8),...far(hat,y=>y>14)],out=far(result,y=>y<8||y>14);
 assert(distant.every(key=>out.has(key)),'Capping and maximum blend preserve distant vertices');
 console.log('Open head capped and fused at maximum width;',distant.length,'unchanged distant vertices');
 const {head,group}=fixture(0,1);
 await assert.rejects(blend(group,{height:32},head),/No neck intersection/);
 console.log('Disjoint replacement correctly rejected');
}finally{
 server.kill();await new Promise(resolve=>server.once('exit',resolve));fs.rmSync(dir,{recursive:true,force:true});
}
