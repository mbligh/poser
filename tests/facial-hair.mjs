import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {addSkinUV} from '../appearance.js';
import {createTopology} from '../topology.js';
import {facialHairKinds,facialHairPresets,createFacialHair,validFacialHair,disposeFacialHair} from '../facial-hair.js';
import {snapshotGLB,posedPoints,disposeGLBSnapshot,encodeGLB} from '../glb-export.js';
import {fitEyeSize} from '../eye-fit.js';
const read=p=>readFileSync(new URL('../vendor/bundled/'+p,import.meta.url));
globalThis.fetch=async url=>new Response(read(url.split('bundled/')[1]));
const raw=read('MakeHuman.glb'),{scene}=await new GLTFLoader().parseAsync(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength),'');
let mesh;scene.traverse(o=>{if(o.isSkinnedMesh)mesh=o;});scene.updateMatrixWorld(true);
const pack=read('shapes-v2.bin'),offset=pack.readUInt32LE(0),{count,skin,nearest,bones,targets}=JSON.parse(pack.subarray(4,4+offset));
const keys=new Int32Array(pack.buffer,pack.byteOffset+4+offset,count*3),base=Float32Array.from(keys,x=>x/100000);
const lookup=new Map(skin.map(id=>[keys.subarray(id*3,id*3+3).join(','),id]));
const pos=mesh.geometry.attributes.position;
const ids=Array.from({length:pos.count},(_,i)=>lookup.get(new T.Vector3().fromBufferAttribute(pos,i).toArray().map(x=>Math.round(x*1e5)).join(',')));
const indices=await addSkinUV(mesh,ids),skinIndex=[];indices.forEach((id,i)=>skinIndex[id]=i);
mesh.geometry.computeBoundingBox();
const baseHeight=mesh.geometry.boundingBox.getSize(new T.Vector3()).y;
const rig={mesh,count,base,points:base.slice(),nearest,skinIndex,indices,restIndex:mesh.geometry.index,restGroups:mesh.geometry.groups.map(g=>({...g})),baseHeight};
const plan=gunzipSync(read('hm08-detail-v1.bin')),rows=new Int16Array(plan.buffer,plan.byteOffset,plan.length/2);
const detailed=createTopology(rig,'hm08_detailed',rows);mesh.add(detailed);
const length=(count+bones.length)*3;
const target=name=>new Int16Array(pack.buffer,pack.byteOffset+4+offset+count*12+targets.indexOf(name)*length*2,length);
const female=target('femaleyoung');
const morph=fitEyeSize(rig,(p,id)=>p.add(new T.Vector3(...female.subarray(id*3,id*3+3)).multiplyScalar(1e-5)));
const morphed=base.slice();
for(let i=0;i<count;i++)morph(new T.Vector3().fromArray(base,i*3),i).toArray(morphed,i*3);
for(const kind of facialHairKinds){
 assert(validFacialHair(kind,''));
 assert.equal(facialHairPresets[kind].length,kind==='eyebrows'?15:6);
 for(const [id] of facialHairPresets[kind].slice(1)){
  assert(existsSync(new URL('../vendor/bundled/facial-hair/'+id+'-thumb.webp',import.meta.url)));
  const source=JSON.parse(gunzipSync(read('facial-hair/'+id+'.json.gz')));
  assert.equal(source.license,'CC0');assert.equal(source.author,'Mindfront');
  rig.points.set(base);
  const hair=createFacialHair(rig,source,id),g=hair.geometry;
  assert.equal(hair.skeleton,mesh.skeleton);
  assert.equal(hair.material.opacity,1);assert.equal(hair.material.side,T.DoubleSide);assert.equal(hair.material.specularIntensity,0);
  const obj=source.obj.split('\n').filter(s=>s.startsWith('v ')).map(s=>s.trim().split(/\s+/).slice(1).map(x=>Number(x)*.1));
  const triangles=source.obj.split('\n').filter(s=>s.startsWith('f ')).reduce((n,s)=>n+s.trim().split(/\s+/).length-3,0);
  assert.equal(g.index.count/3,triangles);
  assert.equal(g.attributes.uv.count,g.attributes.position.count);
  const a=g.attributes.position;
  for(let i=0;i<a.count;i++){
   const p=new T.Vector3().fromBufferAttribute(a,i);
   assert(p.distanceTo(new T.Vector3(...obj[g.userData.skinRefs[i]]))<.00004,id+' original fit');
   const w=g.attributes.skinWeight;
   assert(Math.abs(w.getX(i)+w.getY(i)+w.getZ(i)+w.getW(i)-1)<1e-5);
  }
  const before=a.array.slice();
  rig.points.set(morphed);hair.userData.fitFacialHair();detailed.userData.fitTopology();
  assert(a.array.every(Number.isFinite));assert.notDeepEqual(a.array,before);
  mesh.add(hair);scene.updateMatrixWorld(true);
  const initial=posedPoints(hair),head=mesh.skeleton.bones.find(b=>b.name==='head'||b.userData.name==='head');
  assert(head);const saved=head.quaternion.clone();head.rotateY(.3);scene.updateMatrixWorld(true);
  const posed=posedPoints(hair);
  assert.notDeepEqual(posed,initial);
  if(id.endsWith('-01')){
   const snap=snapshotGLB(scene,null,{include:o=>o===hair});
   assert.equal(snap.children.length,1);
   assert.equal(snap.children[0].geometry.attributes.uv.count,a.count);
   assert.deepEqual(snap.children[0].geometry.attributes.position.array,posed);
   // GLTFExporter uses FileReader only for final binary Blob conversion.
   globalThis.FileReader=class{readAsArrayBuffer(blob){blob.arrayBuffer().then(result=>{this.result=result;this.onloadend?.();});}};
   const data=await encodeGLB(snap);
   assert.equal(new DataView(data).getUint32(0,true),0x46546c67);
   disposeGLBSnapshot(snap);
  }
  head.quaternion.copy(saved);
  disposeFacialHair(hair);
  console.log(id,triangles,'triangles; source geometry, fit, pose and UVs verified');
 }
}
