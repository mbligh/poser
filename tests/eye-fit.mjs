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
const detailedCanonical=[...new Set(indices)];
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
// Canonical lip strips: measured independently of the fitter's cached
// topology. Mirrored side uses the matching canonical skin coordinates.
const rimPositive=new Set([6784,6785,6790,6793,6796,6799,6802,6805,6808,6811,6814,6817,
 6820,6825,6828,6831,6834,6837,6838,6841,6844,6847,6850,6853,6856,6886,11693,11695,
 ...Array.from({length:28},(_,i)=>13352+i),...Array.from({length:26},(_,i)=>7747+i),11716,11717]);
const rimNegative=new Set([...rimPositive].map(id=>{
 const p=v(base,id);p.x*=-1;return lookup.get(p.toArray().map(n=>Math.round(n*1e5)).join(','));
}));
assert.equal(rimPositive.size,84);assert.equal(rimNegative.size,84);
function marginClearance(points,side){
 const rim=side===0?rimPositive:rimNegative,triangles=eyeTris[side].map(t=>new T.Triangle(...t.map(id=>v(points,id))));
 const center=bounds(points,eyeIds[side]).getCenter(new T.Vector3()),tmp=new T.Vector3(),closest=new T.Vector3();
 let max=0;
 function check(p){
  let dist=Infinity;
  for(const tri of triangles){
   tri.closestPointToPoint(p,tmp);const d=p.distanceToSquared(tmp);
   if(d<dist){dist=d;closest.copy(tmp);}
  }
  if(p.clone().sub(closest).dot(closest.clone().sub(center))>0)max=Math.max(max,Math.sqrt(dist));
 }
 for(const id of rim)check(v(points,id));
 // Also sample the lip faces, including edge midpoints and centroids,
 // to verify the limit on the surface rather than just at control vertices.
 for(const t of skinTris)if(t.every(id=>rim.has(id))){
  const [a,b,c]=t.map(id=>v(points,id));
  check(a.clone().lerp(b,.5));check(b.clone().lerp(c,.5));check(c.clone().lerp(a,.5));
  check(a.clone().add(b).add(c).divideScalar(3));
 }
 return max*bscale*1000;
}
// Independently sample the upper anterior rim and the lower exterior
// transition, excluding the intentional sharp margin and socket wall.
const outerPositive=[6785,6784,6802,6799,6796,6793,6790,6838,6853,6856,6837,6847,6886,6850,
 6814,6834,6831,6844,6828,6841,6825,6820,6817,6811,6808,6805,11695,11693];
const mirrored=(id,side)=>{const p=v(base,id);if(side)p.x*=-1;return lookup.get(p.toArray().map(n=>Math.round(n*1e5)).join(','));};
const skinAdj=new Map();
for(const t of skinTris)for(let k=0;k<3;k++){
 const id=t[k];if(!skinAdj.has(id))skinAdj.set(id,new Set());
 skinAdj.get(id).add(t[(k+1)%3]);skinAdj.get(id).add(t[(k+2)%3]);
}
function lidProfile(points,side){
 const upper=[6785,6784,6796,6793,6790,6838,6841].map(id=>v(points,mirrored(id,side)));
 const depth=Math.max(...upper.map(p=>(p.z-surface(points,eyeTris[side],p.x,p.y))*bscale*1000));
 assert(Number.isFinite(depth),'upper lid must project over the eyeball');
 const outer=outerPositive.map(id=>mirrored(id,side)),region=new Set(outer);
 const blocked=new Set([...(side?rimNegative:rimPositive)].filter(id=>!region.has(id)));
 for(let i=0;i<5;i++)for(const id of [...region])for(const j of skinAdj.get(id))if(!blocked.has(j))region.add(j);
 const c=bounds(base,eyeIds[side]).getCenter(new T.Vector3());
 const lower=skinTris.filter(t=>t.every(id=>{const p=v(base,id).sub(c);return region.has(id)&&
  p.y<-.002&&p.y>-.013&&Math.abs(p.x)<.011&&p.z>.004;}));
 const pairs=[],edges=new Map();
 for(const t of lower)for(let k=0;k<3;k++){
  const key=[t[k],t[(k+1)%3]].sort((a,b)=>a-b).join(',');
  if(edges.has(key))pairs.push([t,edges.get(key)]);else edges.set(key,t);
 }
 assert(pairs.length>=60);
 const angles=pairs.map(([a,b])=>Math.acos(T.MathUtils.clamp(normal(points,a).dot(normal(points,b)),-1,1))*180/Math.PI);
 const rms=Math.sqrt(angles.reduce((s,x)=>s+x*x,0)/angles.length);
 const center=bounds(points,eyeIds[side]).getCenter(new T.Vector3()),profile=[];
 for(let y=-5.5;y>=-11;y-=.5)profile.push(surface(points,localTriangles(side),center.x,center.y+y*.001/bscale)*bscale*1000);
 assert(profile.every(Number.isFinite));
 const rise=Math.max(...profile.slice(1).map((z,i)=>z-profile[i]));
 return {depth,rms,rise};
}
function evaluate(name,delta=null,headScale=1,shift=0){
 const raw=(p,id)=>{
  if(delta)p.add(new T.Vector3(delta[3*id],delta[3*id+1],delta[3*id+2]).multiplyScalar(1e-5));
  if(headScale!==1&&p.y>.60)p.sub(new T.Vector3(0,.72,.04)).multiplyScalar(headScale).add(new T.Vector3(0,.72,.04));
  if(shift&&p.y>.60)p.x+=shift;
  return p;
 };
 const correct=fitEyeSize(rig,raw),unthinned=fitEyeSize(rig,raw,{thinLids:false}),old=base.slice(),now=base.slice(),beforeThin=base.slice();
 for(let id=0;id<count;id++){raw(v(base,id),id).toArray(old,3*id);correct(v(base,id),id).toArray(now,3*id);unthinned(v(base,id),id).toArray(beforeThin,3*id);}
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
  const w0=visibleWidth(old,side,before),w1=visibleWidth(now,side,after,before),wFit=visibleWidth(beforeThin,side,after,before);
  const oldClearance=marginClearance(beforeThin,side),newClearance=marginClearance(now,side);
  console.log(name,side,size.toArray().map(n=>n.toFixed(2)),'opening mm',w0.toFixed(2),'→',w1.toFixed(2),'flips',flips,'normal min',Math.min(...normals).toFixed(3),'lid clearance mm',oldClearance.toFixed(2),'→',newClearance.toFixed(3));
  assert.equal(flips,0);
  assert(wFit>w0*.75&&wFit<w0*1.25); // original globe-fit aperture guard
  assert(w1>wFit*.90&&w1<wFit*1.10,'lid thinning changed the fitted opening too much');
  assert(newClearance<=2.001,'eyelid margin exceeds 2 mm: '+newClearance);
  assert(newClearance<=oldClearance+.001);
  const eyePivot=pivots.find(p=>/^eye[._][LR]$/i.test(p.bone.userData.name||p.bone.name)&&Math.sign(p.world.x)===(side===0?1:-1));
  const oldPivot=raw(eyePivot.world.clone(),count+eyePivot.index),newPivot=correct(eyePivot.world.clone(),count+eyePivot.index);
  assert(newPivot.z>oldPivot.z);
 }
 rig.points=now;dense.userData.fitTopology();
 const dg=dense.geometry,eyeGroup=dg.groups.find(g=>g.materialIndex===1),rendered=new Set();
 for(let i=eyeGroup.start;i<eyeGroup.start+eyeGroup.count;i++)rendered.add(dg.index.getX(i));
 const actual=new T.Box3().setFromPoints([...rendered].filter(i=>dg.attributes.position.getX(i)>0).map(i=>new T.Vector3().fromBufferAttribute(dg.attributes.position,i)));
 assert(actual.getSize(new T.Vector3()).distanceTo(bounds(now,eyeIds[0]).getSize(new T.Vector3()))<1e-7);
 // The detailed head retains the same canonical eyelid vertices (including
 // UV seam duplicates). Confirm both rim loops actually reach the rendered mesh.
 const seen=new Set();
 for(let i=0;i<dg.attributes.position.count;i++){
  const canonical=detailedCanonical[dg.userData.skinRefs[i]];
  if(!rimPositive.has(canonical)&&!rimNegative.has(canonical))continue;
  assert(new T.Vector3().fromBufferAttribute(dg.attributes.position,i).distanceTo(v(now,canonical))<1e-7);
  seen.add(canonical);
 }
 assert.equal(seen.size,rimPositive.size+rimNegative.size);
 return now;
}
const details=JSON.parse(gunzipSync(read('detail-shapes-v1.bin')));
function detail(name,weight){
 const rows=details.data[name],d=new Float64Array(length);
 for(let i=0;i<rows.length;i+=4)for(let k=0;k<3;k++)d[3*rows[i]+k]=rows[i+1+k]*weight;
 return d;
}
const neutral=evaluate('neutral');
const feminine=evaluate('feminine',target('femaleyoung'));
for(let side=0;side<2;side++){
 const f=lidProfile(feminine,side),n=lidProfile(neutral,side);
 console.log('lid profile',side,'feminine',f,'neutral',n);
 // Previous implementation: female projected upper wall 2.69 mm,
 // lower normal RMS 17.21 degrees, and a 0.175 mm secondary rise.
 assert(f.depth<=1.55,'feminine upper margin remains too deep');
 assert(f.rms<14,'feminine lower transition remains too angular');
 assert(f.rise<=.03,'feminine lower lid has a secondary ridge');
 assert(n.rms<16.5,'neutral lower transition remains too angular');
 // Not just the lip: these five anterior upper skin rows extend to the
 // crease. Prior female clearances were 2.15, 2.77, 3.46, 4.10, 5.28 mm.
 const upperBand=[11465,6787,6789,11515,6874].map(id=>{
  const p=v(feminine,mirrored(id,side));
  return (p.z-surface(feminine,eyeTris[side],p.x,p.y))*bscale*1000;
 });
 console.log('upper mobile lid clearance mm',side,upperBand);
 upperBand.forEach((d,i)=>assert(d>0&&d<[2.0,2.1,2.4,2.7,3.7][i],'upper mobile lid remains too puffy'));
 // Keep the already corrected lower transition exactly as before.
 assert(Math.abs(f.rms-12.5344091428)<.001);
 assert(Math.abs(n.rms-14.3331346175)<.001);
}
evaluate('masculine',target('maleyoung'));
evaluate('larger skull',null,1.15);
evaluate('smaller skull',null,.90);
evaluate('translated skull',null,1,.010);
evaluate('wider skull',detail('head/head-scale-horiz-incr',.5));
evaluate('eye position',detail('eyes/l-eye-trans-in',.5));
evaluate('eyelid size',detail('eyes/l-eye-scale-incr',.5));
assert.deepEqual(evaluate('reset'),neutral);
console.log('Eye size, skull-relative scale, 2 mm lid margin, lid geometry, pivots, topology and reset passed.');
