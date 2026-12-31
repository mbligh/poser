import assert from 'node:assert/strict';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';

import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {detectRigAdapter} from '../rig-adapter.js';
import {referenceAlignment} from '../garment-extract.js';
import {abdominalProfiles,abdominalWeights,muscleStrength,buildSurfaceMap,registrationCandidates,referenceSurface,fitReference,alignedDeltas,transferShapeFields,createRegisteredShape} from '../anatomical-shape.js';
import {posedPoints,snapshotGLB,disposeGLBSnapshot} from '../glb-export.js';

globalThis.FileReader=class{async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend?.();}};
const points=[[0,0,0],[1,0,0],[0,1,0],[0,0,.01],[1,0,.01],[0,1,.01]].map(p=>new T.Vector3(...p));
const nearest=buildSurfaceMap(points,new T.Uint16BufferAttribute([0,1,2,3,4,5],1),[1,1,1,2,2,2]);
assert.deepEqual(nearest(new T.Vector3(.2,.3,.011),1,1).ids,[0,1,2]);
assert.deepEqual(nearest(new T.Vector3(.2,.3,0),2,1).ids,[3,4,5]);
assert.equal(nearest(new T.Vector3(5,5,5),1,.1),null);
assert.equal(nearest(new T.Vector3(.2,.3,0),4,1),null);

// Build a deliberately different Genesis-style skeleton on the bundled
// CC0 reference mesh, with a changed sculpt and an independent clothing mesh.
const raw=fs.readFileSync('vendor/bundled/MakeHuman.glb');
const reference=(await new GLTFLoader().parseAsync(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength),'')).scene;
reference.updateMatrixWorld(true);let ref;
reference.traverse(o=>{if(o.isSkinnedMesh)ref=o;});
const name=b=>b.userData.name||b.name,refBones=new Map(ref.skeleton.bones.map(b=>[name(b),b]));
const at=id=>refBones.get(id).getWorldPosition(new T.Vector3());
const model=new T.Group(),bones=[],mapped=new Map();
function bone(native,id,parent=model){
 const b=new T.Bone();b.name=native;parent.add(b);parent.updateWorldMatrix(true,false);
 b.position.copy(parent.worldToLocal(at(id)));bones.push(b);mapped.set(id,b);return b;
}
const hip=bone('hip','spine05'),pelvis=bone('pelvis','spine04',hip),
 waist=bone('spine1','spine03',hip),s2=bone('spine2','spine02',waist),chest=bone('spine3','spine01',s2),
 s4=bone('spine4','neck01',chest),neck=bone('neck1','neck01',s4),n2=bone('neck2','neck02',neck);
bone('head','head',n2);mapped.set('neck01',neck);
for(const side of ['L','R']){
 const b=(n,id,parent)=>bone(side.toLowerCase()+'_'+n,id+'.'+side,parent);
 const clav=b('shoulder','clavicle',s4),arm=b('upperarm','upperarm01',clav),elbow=b('forearm','lowerarm01',arm);b('hand','wrist',elbow);
 const thigh=b('thigh','upperleg01',pelvis),shin=b('shin','lowerleg01',thigh);b('foot','foot',shin);
}
function sourceMesh(label,scale){
 const g=ref.geometry.clone(),p=g.attributes.position,s=g.attributes.skinIndex;
 for(let i=0;i<p.count;i++){
  const v=ref.getVertexPosition(i,new T.Vector3()).applyMatrix4(ref.matrixWorld);
  // Different source proportions and an asymmetric sculpt, not the reference.
  p.setXYZ(i,v.x*scale+.004*Math.sin(v.y*19),v.y,v.z*scale);
  for(let k=0;k<4;k++){
   let b=ref.skeleton.bones[s.getComponent(i,k)];while(b&&!mapped.has(name(b)))b=b.parent;
   s.setComponent(i,k,Math.max(0,bones.indexOf(b?mapped.get(name(b)):hip)));
  }
 }
 g.computeVertexNormals();const m=new T.SkinnedMesh(g,new T.MeshStandardMaterial({color:label==='Body'?0xb38a78:0x234566}));
 m.name=label;model.add(m);model.updateMatrixWorld(true);m.bind(new T.Skeleton(bones));return m;
}
const body=sourceMesh('Body',1.08),shirt=sourceMesh('Shirt',1.13),adapter=detectRigAdapter(model);
body.userData.poserCollectionPaths=JSON.stringify([['Character']]);
shirt.userData.poserCollectionPaths=JSON.stringify([['Character','Clothing']]);

assert.equal(adapter?.id,'genesis9-v1');
if(process.argv[2]){
 const glb=await new GLTFExporter().parseAsync(model,{binary:true});
 fs.writeFileSync(process.argv[2],Buffer.from(glb));
}
const pack=fs.readFileSync('vendor/bundled/shapes-v2.bin'),offset=pack.readUInt32LE(0);
const {count,skin,bones:refBoneNames,targets}=JSON.parse(pack.subarray(4,4+offset)),keys=new Int32Array(pack.buffer,pack.byteOffset+4+offset,count*3);
const lookup=new Map(skin.map(i=>[keys.subarray(i*3,i*3+3).join(','),i]));
const indices=Array.from({length:ref.geometry.attributes.position.count},(_,i)=>lookup.get(new T.Vector3().fromBufferAttribute(ref.geometry.attributes.position,i).toArray().map(x=>Math.round(x*100000)).join(',')));
assert(indices.every(Number.isInteger));
const base=Float32Array.from(keys,x=>x/100000),length=(count+refBoneNames.length)*3;
const rig={mesh:ref,indices,base,points:base.slice(),restIndex:ref.geometry.index,pivots:ref.skeleton.bones.map(bone=>({bone,world:at(name(bone))}))};
const alignment=referenceAlignment(model,rig,{bodyMeshes:new Set([body])});
const candidates=registrationCandidates(model,adapter);assert.equal(candidates.length,2);
const fitted=fitReference(rig,alignment,[candidates[0]],adapter),surface=referenceSurface(rig,fitted);
function error(points){
 let sum=0;
 for(let i=0;i<points.length;i++)sum+=points[i].distanceTo(body.getVertexPosition(i,new T.Vector3()).applyMatrix4(body.matrixWorld));
 return sum/points.length;
}
console.log('Mean correspondence error before and after fit',error(alignment.positions),error(fitted.positions));
assert(error(fitted.positions)<error(alignment.positions));

const fields=[];
for(const suffix of ['minweight','maxweight']){
 const male=new Int16Array(pack.buffer,pack.byteOffset+4+offset+keys.byteLength+targets.indexOf('male'+suffix)*length*2,length);
 const female=new Int16Array(pack.buffer,pack.byteOffset+4+offset+keys.byteLength+targets.indexOf('female'+suffix)*length*2,length);
 for(let i=0;i<base.length;i++)rig.points[i]=base[i]+(male[i]+female[i])/200000;
 fields.push(alignedDeltas(rig,alignment));
}
const bulkBytes=gunzipSync(fs.readFileSync('vendor/bundled/muscle-bulk-v1.bin'));
const bulkRows=new Int16Array(bulkBytes.buffer,bulkBytes.byteOffset,bulkBytes.length/2);
for(const sign of [-1,1]){
 rig.points.set(base);
 for(let i=0;i<bulkRows.length;i+=4)for(let k=0;k<3;k++)rig.points[3*bulkRows[i]+k]+=sign*bulkRows[i+1+k]/100000;
 fields.push(alignedDeltas(rig,alignment));
}
assert.equal(muscleStrength(-1,-1),1);
assert.equal(muscleStrength(0,-1),1);
assert.equal(muscleStrength(-1,1),1);
const transfer=candidates.map(c=>transferShapeFields([c],adapter,surface,fields,alignment.scale)[0]);
assert(transfer[0].matched>body.geometry.attributes.position.count*.85,'body registration coverage');
console.log('Mapped body vertices',transfer[0].matched,'of',transfer[0].vertices);
for(const [j,field] of transfer[0].fields.entries()){
 assert(field.every(Number.isFinite));
 assert(field.some(x=>Math.abs(x)>.001));
 let dot=0,n1=0,n2=0;
 for(let i=0;i<field.length;i++){dot+=field[i]*fields[j][i];n1+=field[i]**2;n2+=fields[j][i]**2;}
 console.log('Native endpoint similarity',j,dot/Math.sqrt(n1*n2));
 assert(dot/Math.sqrt(n1*n2)>.7);
}
// Check signed motion on both the reference and transferred test sculpt.
for(const field of [fields[2],transfer[0].fields[2]]){
 const {normal,skinIndex,skinWeight}=ref.geometry.attributes;
 for(const part of ['pelvis','spine','upperleg','upperarm']){
  const n=new T.Vector3(),d=new T.Vector3();let sum=0,count=0;
  for(let i=0;i<normal.count;i++){
   let k=0;for(let j=1;j<4;j++)if(skinWeight.getComponent(i,j)>skinWeight.getComponent(i,k))k=j;
   if(!name(ref.skeleton.bones[skinIndex.getComponent(i,k)]).startsWith(part))continue;
   sum+=n.fromBufferAttribute(normal,i).dot(d.fromArray(field,i*3));count++;
  }
  console.log(part,'Slender mean motion (mm)',1000*sum/count);
  assert(sum/count<0,part+' should contract at Slender');
 }
}
// Compare face orientations in the neutral pose at each endpoint.
function foldCount(field){
 const index=body.geometry.index,pos=body.geometry.attributes.position;
 const p=[new T.Vector3(),new T.Vector3(),new T.Vector3()],d=new T.Vector3(),a=new T.Vector3(),b=new T.Vector3();
 let flips=0;
 for(let i=0;i<index.count;i+=3){
  for(let k=0;k<3;k++)p[k].fromBufferAttribute(pos,index.getX(i+k));
  T.Triangle.getNormal(...p,a);
  for(let k=0;k<3;k++)p[k].add(d.fromArray(field,3*index.getX(i+k)));
  T.Triangle.getNormal(...p,b);
  if(a.dot(b)<0)flips++;
 }
 return flips;
}
const genderFields=frame=>['femaleyoung','maleyoung'].map(target=>{
 const delta=new Int16Array(pack.buffer,pack.byteOffset+4+offset+keys.byteLength+targets.indexOf(target)*length*2,length);
 for(let i=0;i<base.length;i++)rig.points[i]=base[i]+delta[i]/100000;
 return alignedDeltas(rig,frame);
});
// Rebind the test sculpt with older Biped naming and repeat the fit.
const namesBefore=bones.map(b=>b.name);
for(const b of bones){
 const part={hip:'Pelvis',spine1:'Spine1',spine3:'Spine2',neck1:'Neck',head:'Head'}[b.name];
 if(part)b.name='Bip01_'+part;
 else if(/^[lr]_/.test(b.name))b.name='Bip01_'+b.name.replace('shoulder','clavicle').replace('shin','calf');
}
const biped=detectRigAdapter(model);
assert.equal(biped?.id,'biped-v1');
rig.points.set(base);
const older=referenceAlignment(model,rig,{bodyMeshes:new Set([body])});
const bipedSurface=referenceSurface(rig,fitReference(rig,older,[candidates[0]],biped));
for(const [profile,map,frame] of [[biped,bipedSurface,older],[adapter,surface,alignment]]){
 const endpoints=genderFields(frame);
 const [testGender]=transferShapeFields([candidates[0]],profile,map,endpoints,frame.scale,true);
 for(const [k,field] of endpoints.entries()){
  testGender.project(field,true);
  assert.equal(foldCount(testGender.extra),0,'gender endpoint must not reverse faces');
  assert(testGender.extra.some(v=>Math.abs(v)>.01),'gender morph must still change the surface');
  const maxError=testGender.extra.reduce((m,v,i)=>Math.max(m,Math.abs(v-testGender.fields[k][i])),0);
  assert(maxError<1e-6,'cached broad edits track registered field smoothing');
 }
 console.log(profile.id,'gender endpoints preserve face orientation');
}
bones.forEach((b,i)=>b.name=namesBefore[i]);
for(const field of transfer[0].fields)assert.equal(foldCount(field),0,'no face reversals at individual slider endpoints');
for(const build of transfer[0].fields.slice(0,2))for(const muscle of transfer[0].fields.slice(2)){
 const combined=build.map((v,i)=>v+muscle[i]*muscleStrength(build===transfer[0].fields[0]?-1:1,muscle===transfer[0].fields[2]?-1:1));
 assert.equal(foldCount(combined),0,'no face reversals at combined slider endpoints');
}
// Split the sculpt at the hip as a GLB exporter splitting by material would.
// Preserve each side's independent vertex buffer and original skin weights.
const parts=[[],[]],source=body.geometry;
for(let i=0;i<source.index.count;i+=3){
 const face=[0,1,2].map(k=>source.index.getX(i+k));
 parts[Number(face.reduce((s,id)=>s+source.attributes.position.getY(id),0)/3>at('upperleg01.L').y)].push(...face);
}
const split=parts.map((face,id)=>{
 const ids=[...new Set(face)],lookup=new Map(ids.map((v,i)=>[v,i])),g=new T.BufferGeometry();
 for(const [key,attr] of Object.entries(source.attributes)){
  const data=new attr.array.constructor(ids.length*attr.itemSize);
  ids.forEach((v,i)=>data.set(attr.array.subarray(v*attr.itemSize,(v+1)*attr.itemSize),i*attr.itemSize));
  g.setAttribute(key,new T.BufferAttribute(data,attr.itemSize,attr.normalized));
 }
 g.setIndex(face.map(v=>lookup.get(v)));
 const mesh=new T.SkinnedMesh(g,body.material);mesh.bind(body.skeleton,body.bindMatrix);mesh.updateMatrixWorld(true);
 return {mesh,vertices:ids.length,id,lookup};
});
const seam=[...split[0].lookup].filter(([id])=>split[1].lookup.has(id)).map(([id,i])=>[i,split[1].lookup.get(id)]);
assert(seam.length>20);
function maxGap(records){
 let gap=0;
 for(const [i,j] of seam){
  const a=new T.Vector3().fromArray(records[0].fields[3],3*i),b=new T.Vector3().fromArray(records[1].fields[3],3*j);
  gap=Math.max(gap,a.distanceTo(b));
 }
 return gap;
}
const separate=split.map(c=>transferShapeFields([c],adapter,surface,fields,alignment.scale)[0]);
console.log('Independent max muscle seam gap',maxGap(separate));
assert(maxGap(separate)>.0001);
const together=transferShapeFields(split,adapter,surface,fields,alignment.scale);
console.log('Joint max muscle seam gap',maxGap(together));
assert.equal(maxGap(together),0);
const joined=createRegisteredShape(together,[0,1]);
for(const muscle of [0,50,100])for(const build of [0,50,100]){
 joined.set({muscle,build});
 const a=new T.Vector3(),b=new T.Vector3();
 for(const [i,j] of seam){
  split[0].mesh.getVertexPosition(i,a);split[1].mesh.getVertexPosition(j,b);
  assert(a.distanceTo(b)<1e-6,'body material seam remains closed');
 }
}
joined.dispose();
// Check actual neutral HM08 faces at maximum definition. The previous
// narrow bands produced a 78 degree fold across this patch (43 at rest).
const developed=abdominalProfiles(rig)[1];
const normals=new Map(),triangles=rig.restIndex.array;
let peakFold=0;
for(let i=0;i<triangles.length;i+=3){
 const ids=[indices[triangles[i]],indices[triangles[i+1]],indices[triangles[i+2]]];
 const [a,b,c]=ids.map(id=>new T.Vector3().fromArray(base,3*id).add(new T.Vector3().fromArray(developed,3*id)));
 const normal=b.sub(a).cross(c.sub(a)).normalize();
 for(let k=0;k<3;k++){
  const u=ids[k],v=ids[(k+1)%3],key=Math.min(u,v)*count+Math.max(u,v);
  const [x,y,z]=[0,1,2].map(j=>(base[3*u+j]+base[3*v+j])/2);
  if(Math.abs(x)>.075||y<.20||y>.33||z<.12)continue;
  assert(developed[3*u+2]>=0&&developed[3*v+2]>=0,'No carved abdominal grooves');
  if(normals.has(key))peakFold=Math.max(peakFold,T.MathUtils.radToDeg(normal.angleTo(normals.get(key))));
  normals.set(key,normal);
 }
}
assert(peakFold>0&&peakFold<55,'Abdominal fold angle '+peakFold);
const profiles=abdominalProfiles(rig).map(f=>alignedDeltas(rig,alignment,f));
const [abBody]=transferShapeFields([candidates[0]],adapter,surface,[...fields,...profiles],alignment.scale);
for(const f of abBody.fields.slice(4)){
 assert.equal(foldCount(f),0);
 assert(f.some(x=>x>.001));
}
assert(Math.max(...abBody.fields[5])>Math.max(...abBody.fields[4]));
assert(abdominalWeights(.9,1,1)[1]<abdominalWeights(.2,1,1)[1]);
// Sample both rectus columns at HM08 rows above the navel. Distinct
// peaks must survive the fitted projection and displacement regularization.
for(const side of [-1,1]){
 const depths=[];
 for(const height of [.204,.24,.265,.29,.316]){
  const target=new T.Vector3(.03*side,height,.15);
  let best=Infinity,id;
  indices.forEach((key,i)=>{
   const d=new T.Vector3().fromArray(base,3*key).distanceTo(target);
   if(d<best){best=d;id=i;}
  });
  depths.push(abBody.fields[5][id*3+2]);
 }
 console.log('Transferred abdominal profile (mm)',depths.map(d=>(d*1000).toFixed(2)));
 assert(Math.min(depths[0],depths[2],depths[4])>Math.max(depths[1],depths[3])+.001);
}
const absControl=createRegisteredShape([abBody,transfer[1]],[0],[1]);
const neutralSkin=body.geometry.attributes.position.array.slice(),neutralShirt=shirt.geometry.attributes.position.array.slice();
absControl.set({abs:100});
assert.notDeepEqual(body.geometry.attributes.position.array,neutralSkin);
assert.deepEqual(shirt.geometry.attributes.position.array,neutralShirt);
absControl.set({abs:0});
assert.deepEqual(body.geometry.attributes.position.array,neutralSkin);
absControl.dispose();
const g=body.geometry,material=body.material,original=g.attributes.position.array.slice(),originalSkin=g.attributes.skinWeight,bind=body.skeleton.boneInverses.map(m=>m.toArray());
const clothing=shirt.geometry.attributes.position.array.slice(),shirtOriginal=shirt.geometry;
const control=createRegisteredShape([transfer[0]],[candidates[0].id]);
assert.deepEqual(body.geometry.attributes.position.array,original);
assert.equal(body.material,material);assert.equal(body.geometry.attributes.skinWeight,originalSkin);assert.equal(body.geometry.index,g.index);
control.set({build:100});
const changed=body.geometry.attributes.position.array.slice();
assert(changed.some((x,i)=>Math.abs(x-original[i])>.002));
assert.deepEqual(shirt.geometry.attributes.position.array,clothing);
control.set({build:50,muscle:100});
assert(body.geometry.attributes.position.array.some((x,i)=>Math.abs(x-original[i])>.001));
assert.notDeepEqual(body.geometry.attributes.position.array,changed);
const beforePose=posedPoints(body);bones.find(b=>b.name==='l_forearm').rotation.z=.7;model.updateMatrixWorld(true);
assert.notDeepEqual(posedPoints(body),beforePose);
const snapshot=snapshotGLB(model,null);
assert.deepEqual(snapshot.children.find(o=>o.name==='Body').geometry.attributes.position.array,posedPoints(body));disposeGLBSnapshot(snapshot);
assert.deepEqual(body.skeleton.boneInverses.map(m=>m.toArray()),bind);
assert.deepEqual(control.snapshot().values,{build:50,muscle:100,abs:0});
control.set({build:50,muscle:50});assert.deepEqual(body.geometry.attributes.position.array,original);
assert.deepEqual(body.geometry.attributes.normal.array,g.attributes.normal.array);
control.dispose();assert.equal(body.geometry,g);assert.equal(shirt.geometry,shirtOriginal);
const follow=createRegisteredShape(transfer,[candidates[0].id],[candidates[1].id]);
follow.set({build:80});assert.notDeepEqual(shirt.geometry.attributes.position.array,clothing);
follow.dispose();assert.equal(shirt.geometry,shirtOriginal);
console.log('Anatomically constrained nearest surface, selected-only fitting, real reference morph transfer, separate optional followers, original geometry/weights/materials, pose and export, exact neutral reset passed.');
