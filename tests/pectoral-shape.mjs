import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {addPectoralBulk,pectoralSample,pectoralStrength} from '../pectoral-shape.js';

// Test the actual bundled canonical skin, sex/build shapes and HM08 edge plan
// without a browser or Three.js dependency.
const read=p=>readFileSync(new URL('../vendor/bundled/'+p,import.meta.url));
const pack=read('shapes-v2.bin'),o=4+pack.readUInt32LE(0);
const {count,skin,nearest,bones,targets}=JSON.parse(pack.subarray(4,o));
const base=Float32Array.from({length:count*3},(_,i)=>pack.readInt32LE(o+4*i)/1e5);
const rig={base,count,nearest},length=3*(count+bones.length);
const delta=m=>{const d=new Float32Array(length);addPectoralBulk(rig,d,m);return d;};
const high=delta(1),low=delta(0);
assert(delta(.5).every(v=>v===0));
for(let i=0;i<length;i++){
 if(i%3!==2||i>=3*count)assert.equal(high[i],0);
 assert(Math.abs(deltaValue(i)-low[i])<1e-8);
}
function deltaValue(i){return -.35*high[i];}
const peak=Math.max(...high);
assert(peak>.016&&peak<.021);
assert(pectoralSample(.08,.45,.13)>pectoralSample(.08,.35,.13));
assert(pectoralSample(.08,.45,.13)>pectoralSample(.08,.53,.13));
assert.equal(pectoralSample(0,.45,.13),0);
assert.equal(pectoralSample(.08,.45,-.06),0);
assert.equal(pectoralSample(.22,.45,.06),0);
for(const id of [8454,1782]){
 assert(high[3*id+2]>.008,'Breast core receives support from the chest wall');
 assert(Math.abs(high[3*id+2]-high[3*(id===8454?1782:8454)+2])<1e-7);
}
for(let i=0;i<count;i++)assert.equal(high[3*i+2],high[3*nearest[i]+2]);

const glb=read('MakeHuman.glb'),jsonLen=glb.readUInt32LE(12),g=JSON.parse(glb.subarray(20,20+jsonLen)),bin=28+jsonLen;
const access=id=>{const a=g.accessors[id],v=g.bufferViews[a.bufferView];return bin+v.byteOffset+(a.byteOffset||0);};
const lookup=new Map(skin.map(i=>[Array.from(base.subarray(i*3,i*3+3),v=>Math.round(v*1e5)).join(','),i]));
const ids=Array.from({length:g.accessors[0].count},(_,i)=>{
 const key=[0,1,2].map(j=>Math.round(glb.readFloatLE(access(0)+12*i+4*j)*1e5)).join(',');
 assert(lookup.has(key));return lookup.get(key);
});
const plan=gunzipSync(read('hm08-detail-v1.bin')),edges=new Map(),refs=[];
const key=(a,b)=>Math.min(a,b)+':'+Math.max(a,b);
for(let i=0;i<plan.length;i+=16){
 const a=plan.readInt16LE(i),b=plan.readInt16LE(i+2);
 edges.set(key(a,b),count+refs.length);refs.push([a,b]);
}
const triangles=[];
for(let i=0;i<g.accessors[4].count;i+=3){
 const v=[0,1,2].map(j=>ids[glb.readUInt16LE(access(4)+2*(i+j))]);
 // Only triangles touching the changed region need retesting.
 if(!v.some(id=>high[3*id+2]))continue;
 const m=v.map((a,j)=>edges.get(key(a,v[(j+1)%3]))),n=m.filter(x=>x!==undefined).length;
 if(!n)triangles.push(v);
 else if(n===3)triangles.push([v[0],m[0],m[2]],[m[0],v[1],m[1]],[m[2],m[1],v[2]],m);
 else{
  const k=n===1?m.findIndex(x=>x!==undefined):(m.findIndex(x=>x===undefined)+1)%3;
  const [a,b,c]=[v[k],v[(k+1)%3],v[(k+2)%3]],ab=m[k],bc=m[(k+1)%3];
  if(n===1)triangles.push([a,ab,c],[ab,b,c]);else triangles.push([ab,b,bc],[a,ab,c],[ab,bc,c]);
 }
}
const target=(name,i)=>pack.readInt16LE(o+count*12+2*(targets.indexOf(name)*length+i))/1e5;
function shape(gender,build,muscle){
 const p=Array.from(base,(v,i)=>{
  for(const sex of ['male','female']){
   const f=sex==='male'?gender:1-gender;
   v+=target(sex+'young',i)*Math.max(0,2*f-1);
   if(build!==.5)v+=target(sex+(build<.5?'min':'max')+'weight',i)*f*Math.abs(2*build-1);
  }
  return v;
 });
 const d=delta(muscle),strength=pectoralStrength(muscle);
 for(let i=0;i<count*3;i++)p[i]+=d[i];
 for(const [a,b] of refs){
  const mid=[0,1,2].map(k=>(base[3*a+k]+base[3*b+k])/2);
  const residual=pectoralSample(...mid)-(pectoralSample(...base.subarray(a*3,a*3+3))+pectoralSample(...base.subarray(b*3,b*3+3)))/2;
  p.push((p[3*a]+p[3*b])/2,(p[3*a+1]+p[3*b+1])/2,(p[3*a+2]+p[3*b+2])/2+strength*residual);
 }
 return p;
}
function normal(p,[a,b,c]){
 const u=[0,1,2].map(k=>p[3*b+k]-p[3*a+k]),v=[0,1,2].map(k=>p[3*c+k]-p[3*a+k]);
 return [u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
}
for(const gender of [0,.5,1])for(const build of [0,.5,1]){
 const neutral=shape(gender,build,.5);
 for(const muscle of [0,.75,1]){
  const shaped=shape(gender,build,muscle);
  for(const tri of triangles){
   const a=normal(neutral,tri),b=normal(shaped,tri);
   assert(a.reduce((sum,v,k)=>sum+v*b[k],0)>=0,'No face reversal in detailed chest');
  }
 }
}
console.log('Pectoral bulk: peak', (peak*1000).toFixed(1),'mm; mirrored chest support, helper following, midpoint refinement and',triangles.length,'detailed faces checked for nine gender/build combinations.');
