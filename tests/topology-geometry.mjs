import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {addSkinUV} from '../appearance.js';
import {topologies,createTopology} from '../topology.js';
import {detailedTopology} from '../detailed-topology.js';
import {abdominalProfiles,abdominalSample,abdominalWeights} from '../anatomical-shape.js';
import {snapshotGLB,posedPoints,disposeGLBSnapshot} from '../glb-export.js';
import {smoothBody} from '../surface-detail.js';
import {relaxPosteriorShoulder,relaxShoulderContours,relaxMedialScapula,relaxFace,relaxFaceTransitions,relaxNasalBridge} from '../skin-elasticity.js';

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
const eyes=rig.restGroups.filter(g=>g.materialIndex===1).reduce((n,g)=>n+g.count,0);
const arm=mesh.skeleton.bones.find(b=>(b.userData.name||b.name)==='lowerarm01.L'),original=arm.quaternion.clone();
for(const id of Object.keys(topologies).filter(id=>id&&id!=='hm08_detailed')){
 const source=JSON.parse(gunzipSync(read('topologies/'+id+'.json.gz')));
 const proxy=createTopology(rig,id,source);mesh.add(proxy);scene.updateMatrixWorld(true);
 const g=proxy.geometry,p=g.attributes.position,neutral=p.array.slice(),size=g.boundingBox.getSize(new T.Vector3());
 assert.equal(g.index.count,source.faces.length*6+eyes);
 assert(neutral.every(Number.isFinite));assert(size.y>1.4&&size.y<2, size.toArray());
 for(let i=0;i<p.count;i++){
  const a=g.attributes.skinWeight;assert(Math.abs(a.getX(i)+a.getY(i)+a.getZ(i)+a.getW(i)-1)<1e-5);
 }
 const rest=posedPoints(proxy);
 // Neutral bind-space and posed-world coordinates must agree with the
 // parent mesh transform, as they do for fitted clothing.
 const v=new T.Vector3();
 for(let i=0;i<p.count;i+=41)assert(v.fromBufferAttribute(p,i).applyMatrix4(proxy.matrixWorld).distanceTo(v.clone().fromArray(rest,i*3))<1e-5);
 rig.points=Float32Array.from(base,(x,i)=>i%3===0?x*1.12:x);
 proxy.userData.fitTopology();assert.notDeepEqual(p.array,neutral);
 arm.rotateZ(-.7);scene.updateMatrixWorld(true);
 const posed=posedPoints(proxy);assert(posed.every(Number.isFinite));assert.notDeepEqual(posed,rest);
 const snapshot=snapshotGLB(scene,null,{include:o=>o!==mesh});
 assert.equal(snapshot.children.length,1);assert.equal(snapshot.children[0].geometry.index.count,g.index.count);
 disposeGLBSnapshot(snapshot);
 const refined=smoothBody(proxy,posed,1,true);assert.equal(refined.attributes.position.count,g.index.count*4);
 refined.dispose();arm.quaternion.copy(original);rig.points=base.slice();proxy.removeFromParent();g.dispose();
 console.log(id,source.refs.length,'vertices',source.faces.length,'quads, posed and exported');
}
console.log('Production rig topology geometry tests passed');

const bytes=gunzipSync(read('hm08-detail-v1.bin')),rows=new Int16Array(bytes.buffer,bytes.byteOffset,bytes.length/2);
const detail=detailedTopology(rig,rows);
const dense=createTopology(rig,'hm08_detailed',rows),dg=dense.geometry;
assert.equal(dg.index.count/3,rig.restIndex.count/3+2*rows.length/8);
assert(dg.index.count/3>=50000&&dg.index.count/3<=70000);
// Every original skin triangle incident to the head/upper neck must survive
// with identical winding, vertex IDs and UV corners, not a subdivided copy.
const headFaces=[];
for(const group of rig.restGroups.filter(g=>g.materialIndex!==1))for(let i=group.start;i<group.start+group.count;i+=3){
 const corners=[0,1,2].map(k=>rig.restIndex.getX(i+k));
 if(corners.some(c=>rig.base[3*rig.indices[c]+1]>=.60))headFaces.push(corners);
}
const denseHeadFaces=[];
for(let i=0;i<detail.faces.length;i++){
 const f=detail.faces[i],corners=detail.faceUV[i];
 if(!f.some(id=>detail.refs[id].some(j=>rig.base[3*j+1]>=.60)))continue;
 assert(f.every((id,k)=>detail.weights[id][0]===1&&detail.refs[id][0]===rig.indices[corners[k]]));
 denseHeadFaces.push(corners);
}
assert(headFaces.length>1000);
assert.deepEqual(denseHeadFaces,headFaces);
assert.equal(dg.index.count/3,59732);
console.log('Original HM08 head:',headFaces.length,'skin triangles with identical winding and UV corners');
function edgeValence(index,refs){
 const edges=new Map();
 for(let i=0;i<index.count;i+=3)for(let k=0;k<3;k++){
  const a=refs[index.getX(i+k)],b=refs[index.getX(i+(k+1)%3)],key=Math.min(a,b)+':'+Math.max(a,b);
  edges.set(key,(edges.get(key)||0)+1);
 }
 return Array.from(edges.values()).filter(n=>n!==2).length;
}
assert.equal(edgeValence(dg.index,dg.userData.skinRefs),0,'Refined geometry must be closed across UV seams');
for(let i=0;i<dg.attributes.position.count;i++){
 const a=dg.attributes.skinWeight;assert(Math.abs(a.getX(i)+a.getY(i)+a.getZ(i)+a.getW(i)-1)<1e-5);
}
const neutralDense=dg.attributes.position.array.slice();
const [low,high]=abdominalProfiles(rig),[lean,strong]=abdominalWeights(.5,.5,1);
rig.values=[50,50,50,50,0,0,0,100];
rig.points=base.map((v,i)=>v+lean*low[i]+strong*high[i]);
dense.userData.fitTopology();
const refined=new Map(detail.refined.map(r=>[r.id,r]));
let maxResidual=0,checked=0;
for(let i=0;i<dg.attributes.position.count;i++){
 const id=dg.userData.skinRefs[i],mid=refined.get(id);if(!mid)continue;
 const [a,b]=detail.refs[id],x=(base[3*a]+base[3*b])/2,y=(base[3*a+1]+base[3*b+1])/2,z=(base[3*a+2]+base[3*b+2])/2;
 const [l,h]=abdominalSample(x,y,z);
 const actual=dg.attributes.position.getZ(i)-neutralDense[3*i+2];
 assert(Math.abs(actual-(lean*l+strong*h))<1e-6);
 const interpolated=(rig.points[3*a+2]-base[3*a+2]+rig.points[3*b+2]-base[3*b+2])/2;
 maxResidual=Math.max(maxResidual,Math.abs(actual-interpolated));if(l||h)checked++;
}
assert(checked>100&&maxResidual>.0005);
console.log('Detailed HM08',dg.index.count/3,'triangles, analytic abdominal samples',checked,'maximum extra relief mm',maxResidual*1000);
rig.points=base.slice();rig.values=[50,50,50,50,0,0,0,0];dense.userData.fitTopology();
assert.deepEqual(dg.attributes.position.array,neutralDense);
// The reported indentation is visible in the actual morphed neutral mesh.
// Compare the detailed triangles with/without the localized correction,
// using fully muscular feminine and masculine settings. The high-resolution
// topology must receive the same canonical displacements as the original.
function loadRows(name){const b=gunzipSync(read(name));return new Int16Array(b.buffer,b.byteOffset,b.length/2);}
const bulk=loadRows('muscle-bulk-v1.bin'),layer=loadRows('muscle-layer-v1.bin');
const length=(count+bones.length)*3;
const coords=detail.refs.map((r,i)=>[0,1,2].map(k=>r.reduce((v,id,j)=>v+base[3*id+k]*detail.weights[i][j],0)));
function angles(points,sign){
 const seen=new Map(),result=[],idx=dg.index.array,refs=dg.userData.skinRefs;
 for(let i=0;i<idx.length;i+=3){
  const [a,b,c]=Array.from(idx.subarray(i,i+3),j=>new T.Vector3().fromArray(points,3*j));
  const n=b.sub(a).cross(c.sub(a)).normalize();
  for(let k=0;k<3;k++){
   const u=refs[idx[i+k]],v=refs[idx[i+(k+1)%3]],id=Math.min(u,v)+':'+Math.max(u,v);
   if(!coords[u]||!coords[v])continue;
   const [x,y,z]=coords[u].map((q,j)=>(q+coords[v][j])/2);
   if(sign*x<.105||sign*x>.185||y<.44||y>.515||z>-.018)continue;
   if(seen.has(id))result.push(n.angleTo(seen.get(id))*180/Math.PI);
   seen.set(id,n);
  }
 }
 result.sort((a,b)=>a-b);assert(result.length>100);
 return result[Math.floor(.99*(result.length-1))];
}
for(const gender of [0,100]){
 const target=new Int16Array(pack.buffer,pack.byteOffset+4+offset+count*12+targets.indexOf(gender?'maleyoung':'femaleyoung')*length*2,length);
 const details=new Float64Array(length);
 for(let i=0;i<bulk.length;i+=4)for(let k=0;k<3;k++)details[3*bulk[i]+k]+=bulk[i+1+k]/1e5;
 for(let i=0;i<layer.length;i+=13)for(let k=0;k<3;k++)details[3*layer[i]+k]+=.8*layer[i+(gender?7:1)+k]/1e5;
 rig.values=[gender,50,100,50,0,0,0,0];rig.muscleLayer=100;
 const fit=d=>{rig.points=base.map((v,i)=>v+target[i]/1e5+d[i]);dense.userData.fitTopology();return dg.attributes.position.array.slice();};
 const prev=details.slice(),before=fit(details);
 relaxPosteriorShoulder(rig,[[target,1e-5]],details,0);assert.deepEqual(details,prev);
 relaxPosteriorShoulder(rig,[[target,1e-5]],details,1);
 let changed=0;
 for(let i=0;i<length;i++){
  const diff=details[i]-prev[i];if(!diff)continue;
  changed++;const j=3*Math.floor(i/3);
  assert(i<count*3&&Math.abs(diff)<=.012000001);
  assert(Math.abs(base[j])>.07&&Math.abs(base[j])<.25&&base[j+1]>.405&&base[j+1]<.565&&base[j+2]<.012);
 }
 assert(changed>300);
 const after=fit(details);
 for(const sign of [-1,1]){
  const a=angles(before,sign),b=angles(after,sign);
  console.log('Detailed posterior fold',gender,sign,a.toFixed(1),'→',b.toFixed(1));
  assert(b<a*.85, [gender,sign,a,b]);
 }
 // Check exact deterministic reset and that the generated midpoint relief
 // stays intact: only the interpolation of the new canonical delta changes.
 assert.deepEqual(fit(prev),before);
 for(let i=0;i<dg.attributes.position.count;i++){
  const ref=dg.userData.skinRefs[i];if(ref>=detail.refs.length)continue;
  for(let k=0;k<3;k++){
   const expected=detail.refs[ref].reduce((sum,j,n)=>sum+detail.weights[ref][n]*(details[3*j+k]-prev[3*j+k]),0);
   assert(Math.abs(after[3*i+k]-before[3*i+k]-expected)<2e-6);
  }
 }
}
// Actual detailed rear-view silhouette at all three gender settings.
// Sample the uppermost Y of the triangles at fixed X planes, rather than
// assuming a particular source vertex remains on the silhouette.
function crestProfile(points,sign){
 const idx=dg.index.array,profile=[];
 for(let station=0;station<15;station++){
  const x=sign*(.095+.01*station);
  let height=-Infinity;
  for(let i=0;i<idx.length;i+=3)for(let k=0;k<3;k++){
   const a=3*idx[i+k],b=3*idx[i+(k+1)%3],d=points[a]-x,e=points[b]-x;
   if((d<0)===(e<0))continue;
   const y=points[a+1]+(points[b+1]-points[a+1])*d/(d-e);
   if(y>.35&&y<.70)height=Math.max(height,y);
  }
  assert(Number.isFinite(height));profile.push(height);
 }
 return profile;
}
function roughness(p){
 return p.slice(1,-1).reduce((s,y,i)=>s+Math.abs(p[i]-2*y+p[i+2]),0);
}
for(const gender of [0,50,100]){
 const t=gender===50?new Int16Array(length):new Int16Array(pack.buffer,pack.byteOffset+4+offset+count*12+targets.indexOf(gender?'maleyoung':'femaleyoung')*length*2,length);
 const details=new Float64Array(length);
 for(let i=0;i<bulk.length;i+=4)for(let k=0;k<3;k++)details[3*bulk[i]+k]+=bulk[i+1+k]/1e5;
 for(let i=0;i<layer.length;i+=13)for(let k=0;k<3;k++)details[3*layer[i]+k]+=.8*((1-gender/100)*layer[i+1+k]+gender/100*layer[i+7+k])/1e5;
 rig.values=[gender,50,100,50,0,0,0,0];rig.muscleLayer=100;
 relaxPosteriorShoulder(rig,[[t,1e-5]],details,1);
 const prev=details.slice();
 const fit=d=>{rig.points=base.map((v,i)=>v+t[i]/1e5+d[i]);dense.userData.fitTopology();return dg.attributes.position.array.slice();};
 const before=fit(prev);
 relaxShoulderContours(rig,[[t,1e-5]],details,0);assert.deepEqual(details,prev);
 relaxShoulderContours(rig,[[t,1e-5]],details,1);
 const after=fit(details);
 let changed=0;
 for(let i=0;i<details.length;i++){
  const d=details[i]-prev[i];if(!d)continue;
  const j=3*Math.floor(i/3);
  assert(i<count*3&&Math.abs(d)<=.006000001);
  assert(Math.abs(base[j])>.11&&Math.abs(base[j])<.275&&base[j+1]>.382&&base[j+1]<.61);
  changed++;
 }
 assert(changed>100);
 for(const sign of [-1,1]){
  const a=crestProfile(before,sign),b=crestProfile(after,sign);
  console.log('Shoulder crest',gender,sign,'curvature sum mm', (roughness(a)*1000).toFixed(2),'→',(roughness(b)*1000).toFixed(2));
  assert(b.slice(1).every((y,i)=>y-b[i]<.00075),'Shoulder crest should descend smoothly');
  assert(roughness(b)<roughness(a),[gender,sign,roughness(a),roughness(b)]);
 }
 assert.deepEqual(fit(prev),before);
 for(let i=0;i<dg.attributes.position.count;i++){
  const ref=dg.userData.skinRefs[i];if(ref>=detail.refs.length)continue;
  for(let k=0;k<3;k++){
   const d=detail.refs[ref].reduce((sum,j,n)=>sum+detail.weights[ref][n]*(details[3*j+k]-prev[3*j+k]),0);
   assert(Math.abs(after[3*i+k]-before[3*i+k]-d)<2e-6);
  }
 }
}
// Measure residual hollow depth on the actual detailed skin, relative
// to a 40 mm transverse chord, at both sides and all three gender settings.
function medialGap(points,sign,gender){
 const idx=dg.index.array,tri=[];
 const dy=(gender-50)*.00115;
 for(let i=0;i<idx.length;i+=3){
  const a=3*idx[i],b=3*idx[i+1],c=3*idx[i+2];
  const x=points[a],y=points[a+1],z=points[a+2];
  const xmin=Math.min(x,points[b],points[c]),xmax=Math.max(x,points[b],points[c]);
  const ymin=Math.min(y,points[b+1],points[c+1]),ymax=Math.max(y,points[b+1],points[c+1]);
  if(xmin>.13||xmax<-.13||ymin>.54+dy||ymax<.42+dy||Math.min(z,points[b+2],points[c+2])>0)continue;
  const u=[points[b]-x,points[b+1]-y,points[b+2]-z],v=[points[c]-x,points[c+1]-y,points[c+2]-z],det=u[0]*v[1]-u[1]*v[0];
  if(Math.abs(det)>1e-10)tri.push({x,y,z,u,v,det,xmin,xmax,ymin,ymax});
 }
 function rear(x,y){
  let depth=Infinity;
  for(const t of tri){
   if(x<t.xmin||x>t.xmax||y<t.ymin||y>t.ymax)continue;
   const dx=x-t.x,dy=y-t.y,a=(dx*t.v[1]-dy*t.v[0])/t.det,b=(t.u[0]*dy-t.u[1]*dx)/t.det;
   if(a>=-1e-7&&b>=-1e-7&&a+b<=1.0000001)depth=Math.min(depth,t.z+a*t.u[2]+b*t.v[2]);
  }
  assert(Number.isFinite(depth));return depth;
 }
 let gap=0;
 for(let y=.435+dy;y<=.525+dy+1e-8;y+=.005){
  const p=Array.from({length:17},(_,i)=>rear(sign*(.03+.005*i),y));
  for(let i=4;i<13;i++)gap=Math.max(gap,p[i]-(p[i-4]+p[i+4])*.5);
 }
 return gap;
}
for(const gender of [0,50,100]){
 const t=gender===50?new Int16Array(length):new Int16Array(pack.buffer,pack.byteOffset+4+offset+count*12+targets.indexOf(gender?'maleyoung':'femaleyoung')*length*2,length);
 const details=new Float64Array(length);
 for(let i=0;i<bulk.length;i+=4)for(let k=0;k<3;k++)details[3*bulk[i]+k]+=bulk[i+1+k]/1e5;
 for(let i=0;i<layer.length;i+=13)for(let k=0;k<3;k++)details[3*layer[i]+k]+=.8*((1-gender/100)*layer[i+1+k]+gender/100*layer[i+7+k])/1e5;
 rig.values=[gender,50,100,50,0,0,0,0];rig.muscleLayer=100;
 relaxPosteriorShoulder(rig,[[t,1e-5]],details,1);
 relaxShoulderContours(rig,[[t,1e-5]],details,1);
 const prev=details.slice(),fit=d=>{rig.points=base.map((v,i)=>v+t[i]/1e5+d[i]);dense.userData.fitTopology();return dg.attributes.position.array.slice();};
 const before=fit(prev);
 relaxMedialScapula(rig,[[t,1e-5]],details,0);assert.deepEqual(details,prev);
 relaxMedialScapula(rig,[[t,1e-5]],details,1);
 const after=fit(details);
 let max=0;
 for(let i=0;i<details.length;i++){
  const d=details[i]-prev[i];if(!d)continue;
  const k=i-2;
  assert(i<count*3&&i%3===2&&d<0&&d>=-.007000001);
  assert(Math.abs(base[k])>.025&&Math.abs(base[k])<.116&&base[k+1]>.366&&base[k+1]<.555&&base[k+2]<-.008);
  max=Math.max(max,-d);
 }
 if(gender===0)assert(max<.0003,'Preserve already smooth feminine surface');
 else assert(max>.002);
 for(const sign of [-1,1]){
  const a=medialGap(before,sign,gender),b=medialGap(after,sign,gender);
  console.log('Medial scapular hollow',gender,sign,'mm',(a*1000).toFixed(2),'→',(b*1000).toFixed(2));
  if(gender===0)assert(b<.0005);
  else assert(a>.002&&b<a*.5);
 }
 assert.deepEqual(fit(prev),before);
 const repeat=prev.slice();relaxMedialScapula(rig,[[t,1e-5]],repeat,1);assert.deepEqual(repeat,details);
 for(let i=0;i<dg.attributes.position.count;i++){
  const ref=dg.userData.skinRefs[i];if(ref>=detail.refs.length)continue;
  for(let k=0;k<3;k++){
   const d=detail.refs[ref].reduce((sum,j,n)=>sum+detail.weights[ref][n]*(details[3*j+k]-prev[3*j+k]),0);
   assert(Math.abs(after[3*i+k]-before[3*i+k]-d)<2e-6);
  }
 }
}
// Compare the actual detailed facial triangles across the Gender range.
// The 95th percentile of adjacent-face angles measures the sharper
// geometric ridges, not broad curvature or texture/lighting.
const faceEdges={cheek:[],forehead:[],nasal:[],temple:[],bridge:[]},faceIndices=dg.index.array,faceRefs=dg.userData.skinRefs;
const seenFaceEdges=new Map();
for(let i=0;i<faceIndices.length;i+=3)for(let k=0;k<3;k++){
 const a=faceRefs[faceIndices[i+k]],b=faceRefs[faceIndices[i+(k+1)%3]];
 if(!coords[a]||!coords[b])continue;
 const [sx,y,z]=coords[a].map((v,j)=>(v+coords[b][j])*.5),x=Math.abs(sx);
 const region=x>.033&&x<.058&&y>.685&&y<.709&&z>.116?'cheek':
  y>.758&&y<.815&&x<.056&&z>.105?'forehead':null;
 const transition=x>.019&&x<.035&&y>.697&&y<.714&&z>.135&&z<.153?'nasal':
  x>.054&&x<.072&&y>.738&&y<.785&&z>.086&&z<.133?'temple':null;
 const bridge=x>.007&&x<.019&&y>.707&&y<.734&&z>.141&&z<.160?'bridge':null;
 for(const name of [region,transition,bridge])if(name){
  const key=name+':'+Math.min(a,b)+':'+Math.max(a,b);
  if(seenFaceEdges.has(key))faceEdges[name].push([seenFaceEdges.get(key),i]);
  else seenFaceEdges.set(key,i);
 }
}
function faceNormals(points){
 const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),out=[];
 for(let i=0;i<faceIndices.length;i+=3){
  a.fromArray(points,3*faceIndices[i]);b.fromArray(points,3*faceIndices[i+1]);c.fromArray(points,3*faceIndices[i+2]);
  out[i]=b.sub(a).cross(c.sub(a)).normalize().clone();
 }
 return out;
}
function facialRoughness(normals,region){
 const values=faceEdges[region].map(([a,b])=>normals[a].angleTo(normals[b])*180/Math.PI).sort((a,b)=>a-b);
 assert(values.length>20, `${region}: ${values.length} original HM08 edges`);return values[Math.floor(.95*(values.length-1))];
}
for(const gender of [0,50,100]){
 const target=gender===50?new Int16Array(length):new Int16Array(pack.buffer,pack.byteOffset+4+offset+count*12+targets.indexOf(gender?'maleyoung':'femaleyoung')*length*2,length);
 const details=new Float64Array(length);
 rig.values=[gender,50,50,50,0,0,0,0];rig.muscleLayer=0;
 const fit=d=>{rig.points=base.map((v,i)=>v+target[i]/1e5+d[i]);dense.userData.fitTopology();return dg.attributes.position.array.slice();};
 const before=fit(details);
 relaxFace(rig,[[target,1e-5]],details);
 const after=fit(details),repeat=new Float64Array(length);
 relaxFace(rig,[[target,1e-5]],repeat);assert.deepEqual(details,repeat);
 let changed=0,boneMax=0;
 for(let i=0;i<details.length;i++){
  const d=details[i];if(!d)continue;
  const j=i-2,x=Math.abs(base[j]),y=base[j+1],z=base[j+2];
  assert(i<count*3&&i%3===2&&Math.abs(d)<=.001500001);
  assert((x>.023&&x<.070&&y>.675&&y<.721&&z>.093)||(x<.074&&y>.744&&y<.835&&z>.070));
  if(x>.047&&x<.063&&y>.710&&y<.720)boneMax=Math.max(boneMax,Math.abs(d));
  changed++;
 }
 assert(changed>200);assert(boneMax<.0005);
 const eyeIds=new Set();
 for(const group of rig.restGroups.filter(g=>g.materialIndex===1))
  for(let i=group.start;i<group.start+group.count;i++)eyeIds.add(indices[rig.restIndex.getX(i)]);
 for(const id of eyeIds)assert.equal(details[3*id+2],0);
 const A=faceNormals(before),B=faceNormals(after);
 for(let i=0;i<faceIndices.length;i+=3)
  assert(A[i].dot(B[i])>=-1e-6,'Face smoothing must not flip triangles');
 for(const region of ['cheek','forehead']){
  const a=facialRoughness(A,region),b=facialRoughness(B,region);
  console.log('Face',gender,region,'95th percentile',a.toFixed(2),'→',b.toFixed(2),'cheekbone max mm',(boneMax*1000).toFixed(2));
  if(gender===50&&region==='cheek')assert(b<a*.93);
  else if(gender===0&&region==='forehead')assert(b<=a+1e-6);
  else assert(b<a);
 }
 assert.deepEqual(fit(new Float64Array(length)),before);
 // Detailed added vertices inherit exactly the canonical correction.
 for(let i=0;i<dg.attributes.position.count;i++){
  const ref=dg.userData.skinRefs[i];if(ref>=detail.refs.length)continue;
  for(let k=0;k<3;k++){
   const d=detail.refs[ref].reduce((sum,j,n)=>sum+detail.weights[ref][n]*details[3*j+k],0);
   assert(Math.abs(after[3*i+k]-before[3*i+k]-d)<2e-6);
  }
 }
 const prev=details.slice();relaxFaceTransitions(rig,[[target,1e-5]],details);
 const refined=fit(details),C=faceNormals(refined),again=prev.slice();
 relaxFaceTransitions(rig,[[target,1e-5]],again);assert.deepEqual(details,again);
 let nasalCount=0,templeCount=0;
 for(let i=0;i<count;i++){
  const j=3*i,x=Math.abs(base[j]),y=base[j+1],z=base[j+2];
  const dx=details[j]-prev[j],dy=details[j+1]-prev[j+1],dz=details[j+2]-prev[j+2];
  assert.equal(dy,0);
  if(!dx&&!dz)continue;
  assert(!eyeIds.has(i));assert(Math.hypot(dx,dz)<=.001300001);
  if(x>.014&&x<.043&&y>.689&&y<.721&&z>.129&&z<.159){assert.equal(dx,0);nasalCount++;}
  else {assert(x>.047&&x<.079&&y>.725&&y<.800&&z>.060&&z<.142);templeCount++;}
 }
 assert(nasalCount>20&&templeCount>20);
 for(let i=0;i<faceIndices.length;i+=3)assert(B[i].dot(C[i])>=-1e-6,'Transition smoothing must not flip triangles');
 for(const region of ['nasal','temple']){
  const a=facialRoughness(B,region),b=facialRoughness(C,region);
  console.log('Face transition',gender,region,'95th percentile',a.toFixed(2),'→',b.toFixed(2));
  assert(b<a,'Transition roughness must decrease on detailed mesh');
 }
 for(let i=0;i<dg.attributes.position.count;i++){
  const ref=dg.userData.skinRefs[i];if(ref>=detail.refs.length)continue;
  for(let k=0;k<3;k++){
   const d=detail.refs[ref].reduce((sum,j,n)=>sum+detail.weights[ref][n]*(details[3*j+k]-prev[3*j+k]),0);
   assert(Math.abs(refined[3*i+k]-after[3*i+k]-d)<2e-6);
  }
 }
 const prevBridge=details.slice();relaxNasalBridge(rig,[[target,1e-5]],details);
 const final=fit(details),D=faceNormals(final);
 const b0=facialRoughness(C,'bridge'),b1=facialRoughness(D,'bridge');
 console.log('Nasal bridge',gender,b0.toFixed(2),'→',b1.toFixed(2));
 assert(b1<b0*(gender===0?.8:.9),'Bridge sidewall must be smoother');
 // Limited overlap with the earlier inner-cheek patch must not undo its improvement.
 assert(facialRoughness(D,'nasal')<=facialRoughness(C,'nasal')*1.05);
 for(const r of ['temple','cheek','forehead'])assert.equal(facialRoughness(D,r),facialRoughness(C,r));
 const repeatBridge=prevBridge.slice();relaxNasalBridge(rig,[[target,1e-5]],repeatBridge);
 assert.deepEqual(details,repeatBridge);
 let bridgeCount=0;
 for(let i=0;i<count;i++){
  const j=3*i,x=Math.abs(base[j]),y=base[j+1],z=base[j+2];
  const dx=details[j]-prevBridge[j],dy=details[j+1]-prevBridge[j+1],dz=details[j+2]-prevBridge[j+2];
  assert.equal(dy,0);
  if(!dx&&!dz)continue;
  assert(!eyeIds.has(i)&&Math.hypot(dx,dz)<=.001500001);
  assert(x>.005&&x<.025&&y>.702&&y<.744&&z>.137&&z<.166);
  assert(!(y>=.724&&x>=.020),'Keep medial canthus fixed');
  bridgeCount++;
 }
 assert(bridgeCount>20);
 for(let i=0;i<dg.attributes.position.count;i++){
  const ref=dg.userData.skinRefs[i];if(ref>=detail.refs.length)continue;
  for(let k=0;k<3;k++){
   const d=detail.refs[ref].reduce((sum,j,n)=>sum+detail.weights[ref][n]*(details[3*j+k]-prevBridge[3*j+k]),0);
   assert(Math.abs(final[3*i+k]-refined[3*i+k]-d)<2e-6);
  }
 }
 for(let i=0;i<faceIndices.length;i+=3)assert(C[i].dot(D[i])>=-1e-6,'Bridge fairing must not flip triangles');
}
rig.points=base.slice();rig.values=[50,50,50,50,0,0,0,0];rig.muscleLayer=0;dense.userData.fitTopology();
assert.deepEqual(dg.attributes.position.array,neutralDense);
mesh.add(dense);arm.rotateZ(-.7);scene.updateMatrixWorld(true);
assert(posedPoints(dense).every(Number.isFinite));
const exported=snapshotGLB(scene,null,{include:o=>o!==mesh});assert.equal(exported.children[0].geometry.index.count,dg.index.count);disposeGLBSnapshot(exported);
dg.dispose();dense.removeFromParent();
