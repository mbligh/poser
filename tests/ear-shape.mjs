import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {addSkinUV} from '../appearance.js';
import {roundEarContours} from '../ear-shape.js';
import {createTopology} from '../topology.js';

const read=p=>readFileSync(new URL('../vendor/bundled/'+p,import.meta.url));
globalThis.fetch=async url=>new Response(read(url.split('bundled/')[1]));
const raw=read('MakeHuman.glb'),{scene}=await new GLTFLoader().parseAsync(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength),'');
let mesh;scene.traverse(o=>{if(o.isSkinnedMesh)mesh=o;});scene.updateMatrixWorld(true);
const pack=read('shapes-v2.bin'),offset=pack.readUInt32LE(0),{count,skin,nearest,bones,targets}=JSON.parse(pack.subarray(4,4+offset));
const keys=new Int32Array(pack.buffer,pack.byteOffset+4+offset,count*3),base=Float32Array.from(keys,x=>x/100000);
const lookup=new Map(skin.map(id=>[keys.subarray(id*3,id*3+3).join(','),id]));
const pos=mesh.geometry.attributes.position;
const ids=Array.from({length:pos.count},(_,i)=>lookup.get(new T.Vector3().fromBufferAttribute(pos,i).toArray().map(x=>Math.round(x*1e5)).join(',')));
assert(ids.every(id=>id!==undefined));
const indices=await addSkinUV(mesh,ids),skinIndex=[];indices.forEach((id,i)=>skinIndex[id]=i);
mesh.geometry.computeBoundingBox();
const baseHeight=mesh.geometry.boundingBox.getSize(new T.Vector3()).y;
const pivots=mesh.skeleton.bones.map(bone=>({bone,index:bones.indexOf(bone.userData.name||bone.name),world:bone.getWorldPosition(new T.Vector3())}));
const rig={mesh,count,base,points:base.slice(),skinIndex,nearest,indices,restIndex:mesh.geometry.index,restGroups:mesh.geometry.groups.map(g=>({...g})),baseHeight,pivots};
const skinTris=[],skinIds=new Set();
for(const group of rig.restGroups)if(group.materialIndex===0)for(let i=group.start;i<group.start+group.count;i+=3){
 const t=[0,1,2].map(k=>indices[rig.restIndex.getX(i+k)]);skinTris.push(t);t.forEach(id=>skinIds.add(id));
}
const v=(points,id)=>new T.Vector3().fromArray(points,3*id);
const length=(count+bones.length)*3;
const target=name=>new Int16Array(pack.buffer,pack.byteOffset+4+offset+count*12+targets.indexOf(name)*length*2,length);
const mirror=(id,side)=>side?lookup.get(v(base,id).multiply(new T.Vector3(-1,1,1)).multiplyScalar(1e5).toArray().map(Math.round).join(',')):id;
const plan=gunzipSync(read('hm08-detail-v1.bin')),rows=new Int16Array(plan.buffer,plan.byteOffset,plan.length/2),dense=createTopology(rig,'hm08_detailed',rows);
const canonical=[...new Set(indices)];
function normal(points,tri){const [a,b,c]=tri.map(id=>v(points,id));return b.sub(a).cross(c.sub(a)).normalize();}
function evaluate(name,delta,pointed=0,strict=true){
 const morph=(p,id)=>{
  if(delta)p.add(new T.Vector3(...delta.subarray(id*3,id*3+3)).multiplyScalar(1e-5));
  if(pointed)p.add(new T.Vector3(...target('ears').subarray(id*3,id*3+3)).multiplyScalar(pointed*1e-5));
  return p;
 };
 const fn=roundEarContours(rig,morph,pointed),before=base.slice(),after=base.slice();
 for(let id=0;id<count;id++){morph(v(base,id),id).toArray(before,id*3);fn(v(base,id),id).toArray(after,id*3);}
 const changed=new Set([...skinIds].filter(id=>v(before,id).distanceTo(v(after,id))>1e-7));
 const max=Math.max(...[...changed].map(id=>v(before,id).distanceTo(v(after,id))*1000));
 assert(changed.size>=8&&changed.size<=32&&max<2.5);
 for(let id=0;id<count;id++){
  const d=v(after,id).sub(v(before,id));
  assert(Math.abs(d.x)<1e-8&&Math.abs(d.z)<1e-8);
  if(!changed.has(id))assert(Math.abs(d.y)<1e-7);
 }
 for(const t of skinTris)if(t.some(id=>changed.has(id)))assert(normal(before,t).dot(normal(after,t))>.19);
 for(let side=0;side<2;side++){
  const b=id=>v(before,mirror(id,side)),a=id=>v(after,mirror(id,side));
  const corner=(p,id,prev,next)=>{
   const u=p(prev).sub(p(id)).setX(0),v=p(next).sub(p(id)).setX(0);return u.angleTo(v)*180/Math.PI;
  };
  const crown0=corner(b,12012,12014,12015),crown1=corner(a,12012,12014,12015);
  const lobe0=[12329,12340].map(id=>b(id).y),lobe1=[12329,12340].map(id=>a(id).y);
  if(name==='female')assert(Math.abs(lobe1[1]-lobe1[0])>.0005,'flat female earlobe edge persists');
  if(name==='male')assert(Math.abs(lobe1[1]-lobe1[0])>=.0006,'introduced flat male earlobe edge');
  console.log(name,side,'crown angle',crown0.toFixed(1),'→',crown1.toFixed(1),'lobe',lobe0.map(y=>y*1000),lobe1.map(y=>y*1000),'max mm',max.toFixed(2));
  if(pointed===1)assert.equal(crown0,crown1);
  else if(strict)assert(crown1>crown0+3,'top point not rounded');
  if(strict)assert(a(12329).y<b(12329).y,'lobe center did not round downward');
  for(const id of [12349,12330,12358,12053,12355,12317])assert(a(id).distanceTo(b(id))<1e-8,'ear interior or anchors moved');
 }
 rig.points=after;dense.userData.fitTopology();
 const g=dense.geometry,found=new Set();
 for(let i=0;i<g.attributes.position.count;i++){
  const id=canonical[g.userData.skinRefs[i]];
  if(!changed.has(id))continue;
  assert(new T.Vector3().fromBufferAttribute(g.attributes.position,i).distanceTo(v(after,id))<1e-7);
  found.add(id);
 }
 assert.equal(found.size,changed.size);
 return after;
}
const neutral=evaluate('neutral',null);
evaluate('female',target('femaleyoung'));
evaluate('male',target('maleyoung'));
evaluate('pointed',null,1);
const detailPack=JSON.parse(gunzipSync(read('detail-shapes-v1.bin')));
for(const name of ['ear-lobe-incr','ear-lobe-decr','ear-scale-vert-incr','ear-scale-vert-decr','ear-rot-backward','ear-rot-forward','ear-shape-square']){
 const delta=new Float64Array(length);
 for(const side of ['l','r']){
  const rows=detailPack.data['ears/'+side+'-'+name];
  for(let k=0;k<rows.length;k+=4)for(let axis=0;axis<3;axis++)delta[3*rows[k]+axis]+=rows[k+1+axis];
 }
 evaluate(name,delta,0,false);
}
assert.deepEqual(evaluate('reset',null),neutral);
console.log('Ear crown and lobe contour, localization, topology and reset passed.');
