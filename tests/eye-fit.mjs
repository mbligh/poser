import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {addSkinUV} from '../appearance.js';
import {fitEyeSize} from '../eye-fit.js';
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
const eyeIds=[new Set(),new Set()],eyeTris=[[],[]],skinTris=[],skinIds=new Set();
for(const group of rig.restGroups)for(let i=group.start;i<group.start+group.count;i+=3){
 const tri=[0,1,2].map(k=>indices[rig.restIndex.getX(i+k)]);
 if(group.materialIndex===1){const s=base[3*tri[0]]>0?0:1;tri.forEach(id=>eyeIds[s].add(id));eyeTris[s].push(tri);}
 else {skinTris.push(tri);tri.forEach(id=>skinIds.add(id));}
}
const v=(points,id)=>new T.Vector3().fromArray(points,3*id);
const bounds=(points,ids)=>new T.Box3().setFromPoints([...ids].map(id=>v(points,id)));
const skull=[...skinIds].filter(id=>base[3*id+1]>.755&&base[3*id+2]<.100&&Math.abs(base[3*id])<.075);
function spread(points){
 const ps=skull.map(id=>v(points,id)),c=ps.reduce((s,p)=>s.add(p),new T.Vector3()).divideScalar(ps.length);
 return Math.sqrt(ps.reduce((s,p)=>s+p.distanceToSquared(c),0)/ps.length);
}
const neutralSpread=spread(base),length=(count+bones.length)*3;
const target=name=>new Int16Array(pack.buffer,pack.byteOffset+4+offset+count*12+targets.indexOf(name)*length*2,length);
const bscale=1.7/baseHeight;
const plan=gunzipSync(read('hm08-detail-v1.bin')),rows=new Int16Array(plan.buffer,plan.byteOffset,plan.length/2);
const dense=createTopology(rig,'hm08_detailed',rows);
const nearSkin=skinTris.filter(tri=>tri.every(id=>base[3*id+1]>.68&&base[3*id+1]<.78&&base[3*id+2]>.08));
const localTriangles=side=>nearSkin.filter(tri=>tri.every(id=>Math.sign(base[3*id])===(side===0?1:-1)));
function normal(points,tri){const [a,b,c]=tri.map(id=>v(points,id));return b.sub(a).cross(c.sub(a)).normalize();}
function surface(points,tris,x,y){
 let max=-Infinity;
 for(const tri of tris){
  const [a,b,c]=tri.map(id=>v(points,id)),u=b.sub(a),w=c.sub(a),d=u.x*w.y-u.y*w.x;
  if(Math.abs(d)<1e-12)continue;
  const s=((x-a.x)*w.y-(y-a.y)*w.x)/d,t=(u.x*(y-a.y)-u.y*(x-a.x))/d;
  if(s>=-1e-6&&t>=-1e-6&&s+t<=1+1e-6)max=Math.max(max,a.z+s*u.z+t*w.z);
 }
 return max;
}
function visibleWidth(points,side,box,range=box){
 const c=box.getCenter(new T.Vector3()),s=localTriangles(side),e=eyeTris[side];let max=0;
 for(let y=c.y-.003;y<=c.y+.003;y+=.001){
  let n=0;
  for(let x=range.min.x;x<=range.max.x;x+=.00025){
   const a=surface(points,e,x,y),b=surface(points,s,x,y);
   assert(Number.isFinite(a)||Number.isFinite(b), "open gap between eyelid and globe");
   if(Number.isFinite(a)&&a>b)n++;
  }
  max=Math.max(max,n*.00025);
 }
 return max*bscale*1000;
}
function evaluate(name,delta=null,headScale=1,shift=0){
 const raw=(p,id)=>{
  if(delta)p.add(new T.Vector3(delta[3*id],delta[3*id+1],delta[3*id+2]).multiplyScalar(1e-5));
  if(headScale!==1&&p.y>.60)p.sub(new T.Vector3(0,.72,.04)).multiplyScalar(headScale).add(new T.Vector3(0,.72,.04));
  if(shift&&p.y>.60)p.x+=shift;
  return p;
 };
 const correct=fitEyeSize(rig,raw),old=base.slice(),now=base.slice();
 for(let id=0;id<count;id++){raw(v(base,id),id).toArray(old,3*id);correct(v(base,id),id).toArray(now,3*id);}
 const factor=1+.25*(spread(old)/neutralSpread-1);
 assert(now.every(Number.isFinite));
 for(let id=0;id<count;id++)if(base[3*id+1]<.68||base[3*id+1]>.78||base[3*id+2]<.08)assert(v(now,id).distanceTo(v(old,id))<1e-7,'non-eye region moved '+id);
 for(let side=0;side<2;side++){
  const before=bounds(old,eyeIds[side]),after=bounds(now,eyeIds[side]),size=after.getSize(new T.Vector3()).multiplyScalar(bscale*1000);
  assert(size.distanceTo(new T.Vector3(24.2,24.2,24.4).multiplyScalar(factor))<.002);
  assert(Math.abs(before.max.z-after.max.z)<1e-7);
  assert(before.getCenter(new T.Vector3()).setZ(0).distanceTo(after.getCenter(new T.Vector3()).setZ(0))<1e-7);
  const normals=localTriangles(side).map(tri=>normal(old,tri).dot(normal(now,tri)));
  const flips=normals.filter(n=>n<0).length;
  const w0=visibleWidth(old,side,before),w1=visibleWidth(now,side,after,before);
  console.log(name,side,size.toArray().map(n=>n.toFixed(2)),'opening mm',w0.toFixed(2),'→',w1.toFixed(2),'flips',flips,'normal min',Math.min(...normals).toFixed(3));
  assert.equal(flips,0);
  assert(w1>w0*.75&&w1<w0*1.25);
  const eyePivot=pivots.find(p=>/^eye[._][LR]$/i.test(p.bone.userData.name||p.bone.name)&&Math.sign(p.world.x)===(side===0?1:-1));
  const oldPivot=raw(eyePivot.world.clone(),count+eyePivot.index),newPivot=correct(eyePivot.world.clone(),count+eyePivot.index);
  assert(newPivot.z>oldPivot.z);
 }
 rig.points=now;dense.userData.fitTopology();
 const dg=dense.geometry,eyeGroup=dg.groups.find(g=>g.materialIndex===1),rendered=new Set();
 for(let i=eyeGroup.start;i<eyeGroup.start+eyeGroup.count;i++)rendered.add(dg.index.getX(i));
 const actual=new T.Box3().setFromPoints([...rendered].filter(i=>dg.attributes.position.getX(i)>0).map(i=>new T.Vector3().fromBufferAttribute(dg.attributes.position,i)));
 assert(actual.getSize(new T.Vector3()).distanceTo(bounds(now,eyeIds[0]).getSize(new T.Vector3()))<1e-7);
 return now;
}
const details=JSON.parse(gunzipSync(read('detail-shapes-v1.bin')));
function detail(name,weight){
 const rows=details.data[name],d=new Float64Array(length);
 for(let i=0;i<rows.length;i+=4)for(let k=0;k<3;k++)d[3*rows[i]+k]=rows[i+1+k]*weight;
 return d;
}
const neutral=evaluate('neutral');
evaluate('feminine',target('femaleyoung'));
evaluate('masculine',target('maleyoung'));
evaluate('larger skull',null,1.15);
evaluate('smaller skull',null,.90);
evaluate('translated skull',null,1,.010);
evaluate('wider skull',detail('head/head-scale-horiz-incr',.5));
evaluate('eye position',detail('eyes/l-eye-trans-in',.5));
evaluate('eyelid size',detail('eyes/l-eye-scale-incr',.5));
assert.deepEqual(evaluate('reset'),neutral);
console.log('Eye size, skull-relative scale, lid geometry, pivots, topology and reset passed.');
