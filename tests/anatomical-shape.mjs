import assert from 'node:assert/strict';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {detectRigAdapter} from '../rig-adapter.js';
import {referenceAlignment} from '../garment-extract.js';
import {buildSurfaceMap,registrationCandidates,referenceSurface,decodeMuscleFields,alignedDeltas,transferShapeFields,createRegisteredShape} from '../anatomical-shape.js';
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
const alignment=referenceAlignment(model,rig,{bodyMeshes:new Set([body])}),surface=referenceSurface(rig,alignment);
const fields=[];
for(const suffix of ['minweight','maxweight']){
 const male=new Int16Array(pack.buffer,pack.byteOffset+4+offset+keys.byteLength+targets.indexOf('male'+suffix)*length*2,length);
 const female=new Int16Array(pack.buffer,pack.byteOffset+4+offset+keys.byteLength+targets.indexOf('female'+suffix)*length*2,length);
 for(let i=0;i<base.length;i++)rig.points[i]=base[i]+(male[i]+female[i])/200000;
 fields.push(alignedDeltas(rig,alignment));
}
// Test the actual bundled correction, not merely nonzero vertex motion.
// Mean signed surface displacement must be inward at Slender and outward
// at Muscular across the major muscle-bearing regions in the reference.
const compressed=gunzipSync(fs.readFileSync('vendor/bundled/anatomical-muscle-v1.bin.gz'));
const muscles=decodeMuscleFields(compressed.buffer.slice(compressed.byteOffset,compressed.byteOffset+compressed.byteLength),count);
assert.throws(()=>decodeMuscleFields(new ArrayBuffer(4),count),/does not match/);
const groupOf=name=>/^upperarm|^shoulder|^clavicle/.test(name)?'upper arm':/^lowerarm/.test(name)?'forearm':/^upperleg/.test(name)?'thigh':/^lowerleg/.test(name)?'calf':/^spine|^pelvis|^breast/.test(name)?'torso':null;
function bulk(mesh,deltaFor){
 const {skinIndex,skinWeight,normal}=mesh.geometry.attributes,stats=new Map(),n=new T.Vector3(),d=new T.Vector3();
 for(let i=0;i<normal.count;i++){
  let k=0;for(let j=1;j<4;j++)if(skinWeight.getComponent(i,j)>skinWeight.getComponent(i,k))k=j;
  const boneName=name(mesh.skeleton.bones[skinIndex.getComponent(i,k)]),group=groupOf(boneName);if(!group)continue;
  const row=stats.get(group)||{sum:[0,0],count:0};
  n.fromBufferAttribute(normal,i);
  for(let e=0;e<2;e++)row.sum[e]+=deltaFor(e,i,d).dot(n);
  row.count++;stats.set(group,row);
 }
 return new Map([...stats].map(([k,v])=>[k,v.sum.map(x=>x/v.count)]));
}
const referenceBulk=bulk(ref,(e,i,d)=>d.fromArray(muscles[e],indices[i]*3).multiplyScalar(1e-5));
for(const group of ['torso','upper arm','forearm','thigh','calf']){
 const [slender,muscular]=referenceBulk.get(group);
 assert(slender<-.001&&muscular>.001,group+' corrected muscle directions');
 console.log(group,'reference bulk (mm):', (slender*1000).toFixed(2),(muscular*1000).toFixed(2));
}
fields.push(...muscles.map(field=>alignedDeltas(rig,alignment,field)));
const candidates=registrationCandidates(model,adapter);assert.equal(candidates.length,2);
const transfer=candidates.map(c=>transferShapeFields(c,adapter,surface,fields,alignment.scale));
assert(transfer[0].matched>body.geometry.attributes.position.count*.85,'body registration coverage');
console.log('Mapped body vertices',transfer[0].matched,'of',transfer[0].vertices);
const sourceBulk=[0,1].map(e=>{
 const g=body.geometry,n=g.attributes.normal,delta=transfer[0].fields[e+2];let sum=0;
 const p=new T.Vector3(),d=new T.Vector3();
 for(let i=0;i<n.count;i++)sum+=p.fromBufferAttribute(n,i).dot(d.fromArray(delta,i*3));
 return sum/n.count;
});
assert(sourceBulk[0]<-.0005&&sourceBulk[1]>.0005,'transferred slender shrinks and muscular expands the source surface overall');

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
assert.deepEqual(control.snapshot().values,{build:50,muscle:100});
control.set({build:50,muscle:50});assert.deepEqual(body.geometry.attributes.position.array,original);
assert.deepEqual(body.geometry.attributes.normal.array,g.attributes.normal.array);
control.dispose();assert.equal(body.geometry,g);assert.equal(shirt.geometry,shirtOriginal);
const follow=createRegisteredShape(transfer,[candidates[0].id],[candidates[1].id]);
follow.set({build:80});assert.notDeepEqual(shirt.geometry.attributes.position.array,clothing);
follow.dispose();assert.equal(shirt.geometry,shirtOriginal);
console.log('Anatomically constrained nearest surface, selected-only fitting, real reference morph transfer, separate optional followers, original geometry/weights/materials, pose and export, exact neutral reset passed.');
