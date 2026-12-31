import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {addSkinUV} from '../appearance.js';
import {createTopology} from '../topology.js';
import {detailedTopology} from '../detailed-topology.js';

const read=p=>readFileSync(new URL('../vendor/bundled/'+p,import.meta.url));
globalThis.fetch=async url=>new Response(read(url.split('bundled/')[1]));
const data=read('MakeHuman.glb');
const {scene}=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
let mesh;scene.traverse(o=>{if(o.isSkinnedMesh)mesh=o;});scene.updateMatrixWorld(true);
const pack=read('shapes-v2.bin'),offset=pack.readUInt32LE(0),{count,skin,nearest,bones,targets}=JSON.parse(pack.subarray(4,4+offset));
const keys=new Int32Array(pack.buffer,pack.byteOffset+4+offset,count*3),lookup=new Map();
for(const i of skin)lookup.set(keys.subarray(i*3,i*3+3).join(','),i);
const pos=mesh.geometry.attributes.position,ids=[];
for(let i=0;i<pos.count;i++){
 const id=lookup.get(new T.Vector3().fromBufferAttribute(pos,i).toArray().map(x=>Math.round(x*100000)).join(','));
 assert.notEqual(id,undefined);ids.push(id);
}
const indices=await addSkinUV(mesh,ids),skinIndex=[];
indices.forEach((id,i)=>skinIndex[id]=i);
const base=Float32Array.from(keys,x=>x/100000),rig={mesh,count,base,points:base.slice(),skinIndex,nearest,indices,restIndex:mesh.geometry.index,restGroups:mesh.geometry.groups.map(g=>({...g}))};
import {stabilizeBreastGrowth,moveBreastMass,breastDistanceId,detailOffsets,shapeDetailOffsets,detailControls} from '../detail-shapes.js';
const raw=JSON.parse(gunzipSync(read('detail-shapes-v1.bin'))),fields=new Map(detailControls(raw.groups).flatMap(s=>[...s.primary,...s.separate]).map(f=>[f.id,f])),details={fields,data:raw.data};
rig.details=details;
const length=(count+bones.length)*3;
// Verify the positive size target rotates the growth vector, not its magnitude
// or lateral component. Negative size and exact zero retain stock behavior.
const sizeId='breast/breast-size',growth=raw.data[sizeId+'-incr'],shrink=raw.data[sizeId+'-decr'];
const large=detailOffsets(details,{[sizeId]:100},length),half=detailOffsets(details,{[sizeId]:50},length);
const small=detailOffsets(details,{[sizeId]:-100},length),core=[];
for(let i=0;i<growth.length;i+=4){
 const id=growth[i],j=3*id,dx=growth[i+1]/1e5,dy=growth[i+2]/1e5,dz=growth[i+3]/1e5;
 assert(Math.abs(large[j]-dx)<1e-8);
 assert(Math.abs(Math.hypot(...large.subarray(j,j+3))-Math.hypot(dx,dy,dz))<1e-8);
 for(let k=0;k<3;k++)assert.equal(half[j+k],large[j+k]/2);
 if(id<count&&base[j]>.055&&base[j]<.105&&base[j+1]>.35&&base[j+1]<.41&&base[j+2]>.14)core.push(id);
}
for(let i=0;i<shrink.length;i+=4)for(let k=0;k<3;k++)assert.equal(small[3*shrink[i]+k],Math.fround(shrink[i+1+k]/1e5));
assert(detailOffsets(details,{[sizeId]:0},length).every(v=>v===0));
const angle=(a,b)=>Math.atan2(-a,b)*180/Math.PI;
const meanGrowth=axis=>core.reduce((sum,id)=>sum+large[3*id+axis],0)/core.length;
const direction=angle(meanGrowth(1),meanGrowth(2));
assert(Math.abs(direction-15)<1);
console.log('Breast-size growth direction',direction.toFixed(2),'degrees below horizontal');
const defaultSizeCore=new Map();
const target=name=>new Int16Array(pack.buffer,pack.byteOffset+4+offset+count*12+targets.indexOf(name)*length*2,length);
const rows=gunzipSync(read('hm08-detail-v1.bin')),plan=new Int16Array(rows.buffer,rows.byteOffset,rows.length/2);
const detail=detailedTopology(rig,plan),dense=createTopology(rig,'hm08_detailed',plan),dg=dense.geometry;
const idx=dg.index.array,refs=dg.userData.skinRefs;
const volume=p=>{let s=0;const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3();for(let j=0;j<idx.length;j+=3){a.fromArray(p,idx[j]*3);b.fromArray(p,idx[j+1]*3);c.fromArray(p,idx[j+2]*3);s+=a.dot(b.cross(c))/6;}return Math.abs(s);};
const normal=(p,j)=>new T.Vector3().fromArray(p,idx[j+1]*3).sub(new T.Vector3().fromArray(p,idx[j]*3)).cross(new T.Vector3().fromArray(p,idx[j+2]*3).sub(new T.Vector3().fromArray(p,idx[j]*3))).normalize();
// Test the default, extremes, size/build interactions and full muscular relief.
function loadRows(name){const b=gunzipSync(read(name));return new Int16Array(b.buffer,b.byteOffset,b.length/2);}
const bulk=loadRows('muscle-bulk-v1.bin'),relief=loadRows('muscle-layer-v1.bin');
for(const [gender,build,size,muscle=50] of [[0,50,0],[0,50,-100],[0,50,50],[0,50,100],[0,0,0],[0,100,0],[50,50,0],[100,50,0],[0,50,0,100],[0,50,100,100],[0,100,100],[0,0,100]]){
 rig.values=[gender,build,muscle,50,0,0,0,0];rig.muscleLayer=muscle===100?100:0;
 const layers=[];
 for(const sex of ['female','male']){
  const f=sex==='male'?gender/100:1-gender/100;
  if(f>.5)layers.push([target(sex+'young'),(2*f-1)/1e5]);
  if(build!==50)layers.push([target(sex+(build<50?'min':'max')+'weight'),f*Math.abs(build-50)/50/1e5]);
 }
 const values={'breast/breast-size':size},fit=(d)=>{
  rig.points=base.map((v,i)=>v+d[i]+layers.reduce((sum,[a,w])=>sum+a[i]*w,0));
  dense.userData.fitTopology();return dg.attributes.position.array.slice();
 };
 function offsets(distance,exclude=breastDistanceId){
  const d=shapeDetailOffsets(details,{...values,[breastDistanceId]:distance},length,exclude);
  for(let i=0;i<bulk.length;i+=4)for(let k=0;k<3;k++)d[3*bulk[i]+k]+=(muscle/50-1)*bulk[i+k+1]/1e5;
  const g=gender/100,weight=rig.muscleLayer/100*.8*(1-.7*T.MathUtils.smoothstep(build/100,.5,1))/1e5;
  for(let i=0;i<relief.length;i+=13)for(let k=0;k<3;k++)d[3*relief[i]+k]+=weight*((1-g)*relief[i+1+k]+g*relief[i+7+k]);
  return d;
 }
 const initial=offsets(0);
 const imported=initial.slice();moveBreastMass(rig,layers,imported,0,gender/100,false,size);
 assert.deepEqual(imported,initial,'Registered mesh zero must be unchanged');
 let last=-Infinity;
 for(const distance of [-100,-25,0,100/3,100]){
  const d=offsets(distance);
  stabilizeBreastGrowth(rig,layers,d,distance,gender/100,true,size);
  const starting=d.slice(),baseline=fit(starting),original=rig.points.slice(),vol=volume(baseline);
  moveBreastMass(rig,layers,d,distance,gender/100,true,size);
  const p=fit(d),x=rig.points[8454*3],z=rig.points[8454*3+2];
  if(gender===0&&build===50&&muscle===50&&distance>=0){
   if(size===0)defaultSizeCore.set(distance,rig.points.slice());
   if(size>0){
    const zero=defaultSizeCore.get(distance);
    for(const id of [8454,1782])assert(Math.abs(rig.points[id*3]-zero[id*3])<.0002,'No lateral peak drift at or above default distance');
    const mean=axis=>core.reduce((sum,id)=>sum+rig.points[3*id+axis]-zero[3*id+axis],0)/core.length;
    const actual=angle(mean(1),mean(2));
    if(distance===0){
     assert(actual>12&&actual<19,'Actual shaped mound grows near 15 degrees');
     console.log('Fitted feminine breast-size growth direction',actual.toFixed(2),'degrees below horizontal; peak lateral drift mm',((x-zero[8454*3])*1000).toFixed(3));
    }
   }
  }
  let flips=0;
  for(let i=0;i<idx.length;i+=3){
   const a=normal(baseline,i),b=normal(p,i),dot=a.dot(b);if(dot<0)flips++;
  }
  assert.equal(flips,0,'No triangle reversal relative to the starting surface');
  const change=volume(p)/vol-1;
  assert(Math.abs(change)<.005,'Whole-body volume should be almost unchanged');
  console.log(gender,build,size,muscle,distance,'breast peak X/Z mm',Math.round(x*1000),Math.round(z*1000),'volume delta %',(change*100).toFixed(2));
  assert(x>last);last=x;
  const repeat=offsets(distance);stabilizeBreastGrowth(rig,layers,repeat,distance,gender/100,true,size);moveBreastMass(rig,layers,repeat,distance,gender/100,true,size);assert.deepEqual(d,repeat);
  for(let i=0;i<length;i+=3){
   assert.equal(d[i+1],starting[i+1]);
   if(d[i]===starting[i]&&d[i+2]===starting[i+2])continue;
   assert(i<count*3&&Math.abs(base[i])<.174&&base[i+1]>.275&&base[i+1]<.490&&base[i+2]>.008);
   if(i===8454*3)assert(Math.abs(Math.hypot(x,z-.023)-Math.hypot(original[i],original[i+2]-.023))<1e-6);
  }
  // The core ring around the peak undergoes a rigid local move, unlike the
  // previous target. Check actual point-pair distances against the unmoved mound.
  const center=8454*3;
  for(let i=0;i<count*3;i+=3){
   const r=Math.hypot(base[i]-base[center],base[i+1]-base[center+1],base[i+2]-base[center+2]);
   if(r>.006||r<1e-6)continue;
   const prior=Math.hypot(original[i]-original[center],original[i+1]-original[center+1],original[i+2]-original[center+2]);
   const now=Math.hypot(rig.points[i]-x,rig.points[i+1]-rig.points[center+1],rig.points[i+2]-z);
   assert(Math.abs(now-prior)<.0015,'Preserve breast peak neighbourhood');
  }
  if(gender===0&&build===50&&size===0&&muscle===50){
   // The central ring is in the rigid-move plateau, so its polar angle
   // verifies the exact mapping in addition to the deformation checks.
   const previous=distance*1.125-37.5;
   const expectedTurn=-.058+previous/100*(previous<0?.112:.150);
   const actualTurn=Math.atan2(x,z-.023)-Math.atan2(original[center],original[center+2]-.023);
   assert(Math.abs(actualTurn-expectedTurn)<1e-6,'Exact old-scale range mapping');
  }
  if(gender===0&&build===50&&size===0&&muscle===50&&distance===100/3){
   const old=offsets(-25,null);fit(old);
   assert(Math.abs(x-rig.points[center])<.003,'Previous zero near original MakeHuman -25');
  }
  for(let i=0;i<dg.attributes.position.count;i++){
   const ref=refs[i];if(ref>=detail.refs.length)continue;
   for(let k=0;k<3;k++){
    const expected=detail.refs[ref].reduce((sum,j,n)=>sum+detail.weights[ref][n]*(d[3*j+k]-starting[3*j+k]),0);
    assert(Math.abs(p[3*i+k]-baseline[3*i+k]-expected)<2e-6);
   }
  }
 }
}
console.log('Breast distance: geometry, reset, shape preservation and volume checks passed');
