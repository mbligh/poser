import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {addSkinUV} from '../appearance.js';
import {detailedTopology,refineMuscles} from '../detailed-topology.js';
import {fairBody,curveBodyEdges} from '../body-fairing.js';
import {smoothBody} from '../surface-detail.js';
const read=p=>readFileSync(new URL('../vendor/bundled/'+p,import.meta.url));
globalThis.fetch=async url=>new Response(read(url.split('bundled/')[1]));
const glb=read('MakeHuman.glb'),{scene}=await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength),'');
let mesh;scene.traverse(o=>{if(o.isSkinnedMesh)mesh=o;});
const pack=read('shapes-v2.bin'),offset=pack.readUInt32LE(0),{count,skin,nearest,bones,targets}=JSON.parse(pack.subarray(4,4+offset));
const keys=new Int32Array(pack.buffer,pack.byteOffset+4+offset,count*3),base=Float32Array.from(keys,x=>x/1e5),lookup=new Map(skin.map(i=>[keys.subarray(3*i,3*i+3).join(','),i]));
const pos=mesh.geometry.attributes.position,ids=Array.from({length:pos.count},(_,i)=>lookup.get(new T.Vector3().fromBufferAttribute(pos,i).toArray().map(x=>Math.round(x*1e5)).join(',')));
const indices=await addSkinUV(mesh,ids),skinIndex=[];indices.forEach((id,i)=>skinIndex[id]=i);
const rig={mesh,count,base,points:base.slice(),skinIndex,nearest,indices,restIndex:mesh.geometry.index,restGroups:mesh.geometry.groups.map(g=>({...g})),values:[50,50,50,50,0,0,0,0],muscleLayer:0};
const b=gunzipSync(read('hm08-detail-v1.bin')),rows=new Int16Array(b.buffer,b.byteOffset,b.length/2),detail=detailedTopology(rig,rows);
const faces=rig.restGroups.filter(g=>g.materialIndex!==1).flatMap(g=>Array.from({length:g.count/3},(_,i)=>[0,1,2].map(k=>indices[rig.restIndex.getX(g.start+3*i+k)])));
const v=(p,i)=>new T.Vector3().fromArray(p,3*i);
function normal(p,[a,b,c]){const x=v(p,a);return v(p,b).sub(x).cross(v(p,c).sub(x));}
function volume(p,f){return f.reduce((s,[a,b,c])=>s+v(p,a).dot(v(p,b).cross(v(p,c)))/6,0);}
function guard(a,b,f){
 for(const face of f){const x=normal(a,face),y=normal(b,face);if(x.lengthSq()>1e-20)assert(x.dot(y)>.25*x.lengthSq(),'face collapse or reversal');}
 const ratio=Math.abs(volume(b,f)/volume(a,f)-1);assert(ratio<.006,'volume change '+ratio);return ratio;
}
const starts=[[.167713,.52458,.014605],[.312936,.349319,.013201]],ends=[[.312936,.349319,.013201],[.431185,.245181,.175655]];
function shaft(p,segment){
 p.x=Math.abs(p.x);const a=new T.Vector3(...starts[segment]),axis=new T.Vector3(...ends[segment]).sub(a),d=p.sub(a),t=d.dot(axis)/axis.lengthSq();
 return t>.2&&t<.8&&d.addScaledVector(axis,-t).length()<.075;
}
function curvature(p,f,rest,segment){
 const edges=new Map(),angles=[];
 for(const face of f){const n=normal(p,face).normalize();for(let k=0;k<3;k++){
  const a=face[k],b=face[(k+1)%3],key=Math.min(a,b)+':'+Math.max(a,b);
  if(!shaft(v(rest,a).add(v(rest,b)).multiplyScalar(.5),segment))continue;
  if(edges.has(key))angles.push(n.angleTo(edges.get(key))*180/Math.PI);else edges.set(key,n);
 }}
 angles.sort((a,b)=>a-b);assert(angles.length>100);
 return [angles[Math.floor(.95*(angles.length-1))],Math.sqrt(angles.reduce((s,u)=>s+u*u,0)/angles.length)];
}
function coords(){
 const c=Float32Array.from(detail.refs.flatMap((ids,i)=>[0,1,2].map(k=>ids.reduce((s,j,l)=>s+rig.points[3*j+k]*detail.weights[i][l],0))));
 refineMuscles(c,rig,detail.refined);return c;
}
const restDense=coords();
const length=(count+bones.length)*3;
function target(name){return new Int16Array(pack.buffer,pack.byteOffset+4+offset+keys.byteLength+targets.indexOf(name)*length*2,length);}
const loadRows=name=>{const a=gunzipSync(read(name));return new Int16Array(a.buffer,a.byteOffset,a.length/2);};
const bulk=loadRows('muscle-bulk-v1.bin'),layer=loadRows('muscle-layer-v1.bin');
for(const [gender,build,muscle,relief] of [[50,50,50,0],[50,50,50,100],[0,50,100,100],[100,50,100,100],[0,100,0,0],[100,0,0,0]]){
 rig.points.set(base);rig.values=[gender,build,muscle,50,0,0,0,0];rig.muscleLayer=relief;
 for(const [sex,weight] of [['female',1-gender/100],['male',gender/100]]){
  const young=target(sex+'young'),weightTarget=target(sex+(build<50?'min':'max')+'weight');
  for(let i=0;i<base.length;i++)rig.points[i]+=(young[i]*Math.max(0,2*weight-1)+weightTarget[i]*weight*Math.abs(2*build/100-1))/1e5;
 }
 for(let i=0;i<bulk.length;i+=4)for(let k=0;k<3;k++)rig.points[3*bulk[i]+k]+=bulk[i+1+k]*(2*muscle/100-1)/1e5;
 for(let i=0;i<layer.length;i+=13)for(let k=0;k<3;k++)rig.points[3*layer[i]+k]+=.8*relief/100*(1-.7*T.MathUtils.smoothstep(build/100,.5,1))*((1-gender/100)*layer[i+1+k]+gender/100*layer[i+7+k])/1e5;
 const before=rig.points.slice(),denseBefore=coords();
 const start=performance.now();fairBody(rig);const ms=performance.now()-start;
 const after=rig.points.slice(),denseFair=coords(),denseAfter=denseFair.slice();curveBodyEdges(denseAfter,rig,detail);
 const volumeChange=guard(before,after,faces),denseVolume=guard(denseBefore,denseAfter,detail.faces);
 guard(denseFair,denseAfter,detail.faces);
 let max=0;
 for(const i of skin){
  const delta=v(after,i).distanceTo(v(before,i));max=Math.max(max,delta);
  if(base[3*i+1]>=.60||base[3*i+1]<=-.70||Math.abs(base[3*i])>=.46)assert(delta<1e-8,'protected anatomy');
 }
 assert(max<=.001201&&max>.0001);
 const a=[0,1].map(s=>curvature(before,faces,base,s)),z=[0,1].map(s=>curvature(after,faces,base,s));
 const ad=[0,1].map(s=>curvature(denseBefore,detail.faces,restDense,s)),zd=[0,1].map(s=>curvature(denseAfter,detail.faces,restDense,s));
 console.log({gender,build,muscle,relief,ms:Math.round(ms),maxMM:max*1000,volumeChange,denseVolume,originalBefore:a,originalAfter:z,denseBefore:ad,denseAfter:zd});
 if(gender===50&&build===50&&muscle===50&&relief===0){
  for(let s=0;s<2;s++){assert(z[s][1]<a[s][1]);assert(zd[s][1]<ad[s][1]);}
  const geom=new T.BufferGeometry();
  geom.setAttribute('position',new T.BufferAttribute(denseBefore,3));
  geom.setIndex(detail.faces.flat());
  const previous=smoothBody({geometry:geom},denseBefore,1),next=smoothBody({geometry:geom},denseAfter,1);
  assert.deepEqual(previous.index.array,next.index.array);
  const triangles=Array.from({length:previous.index.count/3},(_,i)=>[0,1,2].map(k=>previous.index.getX(i*3+k)));
  const pp=previous.attributes.position.array,np=next.attributes.position.array;
  guard(pp,np,triangles);
  for(let s=0;s<2;s++){
   const a=curvature(pp,triangles,pp,s),b=curvature(np,triangles,pp,s);
   console.log('Smooth preview shaft',s,a,'→',b);assert(b[1]<a[1]);
  }
  previous.dispose();next.dispose();geom.dispose();
 }
 rig.points.set(before);fairBody(rig);assert.deepEqual(rig.points,after,'repeat from same immutable input');
}
console.log('HM08 fairing and curved refinement passed');
