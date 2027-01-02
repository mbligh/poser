import {readFileSync,readdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {garment,installHairSurface,disposeHairSurface} from '../clothing.js';
import {posedGeometry,posedPoints} from '../glb-export.js';
import {detailedGarment} from '../surface-detail.js';
const data=readFileSync(new URL('../vendor/bundled/MakeHuman.glb',import.meta.url));
const {scene}=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
let mesh;scene.traverse(o=>{if(o.isSkinnedMesh)mesh=o;});scene.updateMatrixWorld(true);
const pack=readFileSync(new URL('../vendor/bundled/shapes-v2.bin',import.meta.url));
const offset=pack.readUInt32LE(0),{count,skin,nearest,tights}=JSON.parse(pack.subarray(4,4+offset));
const keys=new Int32Array(pack.buffer,pack.byteOffset+4+offset,count*3),lookup=new Map();
for(const i of skin)lookup.set(keys.subarray(i*3,i*3+3).join(','),i);
const pos=mesh.geometry.attributes.position,skinIndex=[];
for(let i=0;i<pos.count;i++){
 const id=lookup.get(new T.Vector3().fromBufferAttribute(pos,i).toArray().map(x=>Math.round(x*100000)).join(','));
 assert.notEqual(id,undefined);skinIndex[id]=i;
}
const base=Float32Array.from(keys,x=>x/100000),rig={mesh,base,points:base.slice(),skinIndex,nearest,tights,count};
const materialFiles=new Set(readdirSync(new URL('../vendor/bundled/hair-materials/',import.meta.url)));
let textured=0;
const realRelief=process.argv.includes('--relief');
function decodeTexture(blob){
 const r=spawnSync('python3',['-c','import sys,io,struct; from PIL import Image; im=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert("RGBA"); sys.stdout.buffer.write(struct.pack("<II",*im.size)+im.tobytes())'],{input:Buffer.from(blob,'base64'),maxBuffer:8*1024*1024});
 assert.equal(r.status,0,r.stderr.toString());
 const w=r.stdout.readUInt32LE(0),h=r.stdout.readUInt32LE(4),t=new T.DataTexture(new Uint8Array(r.stdout.subarray(8)),w,h);
 t.flipY=true;return t;
}
for(const f of readdirSync(new URL('../vendor/bundled/equipment/',import.meta.url)).filter(f=>f.endsWith('.gz'))){
 const source=JSON.parse(gunzipSync(readFileSync(new URL('../vendor/bundled/equipment/'+f,import.meta.url))));
 const g=garment(rig,source);g.userData.fit(0,.012);
 const original=g.geometry,index=original.index.array.slice(),positions=original.attributes.position.array.slice();
 if(materialFiles.has(f)){
  const data=JSON.parse(gunzipSync(readFileSync(new URL('../vendor/bundled/hair-materials/'+f,import.meta.url))));
  const material=new T.MeshPhysicalMaterial({alphaTest:data.alpha ? .3 : 0,normalScale:new T.Vector2(data.normalScale,data.normalScale)});
  if(realRelief)for(const key of ['map','normalMap'])if(data.maps[key])material[key]=decodeTexture(data.maps[key]);
  assert(data.maps.map&&data.uv.length&&data.corners.length);
  for(const blob of Object.values(data.maps))assert.equal(Buffer.from(blob,'base64').subarray(8,12).toString(),'WEBP');
  installHairSurface(g,data,material);textured++;
  assert(g.geometry.attributes.uv.array.every(Number.isFinite));
  assert.deepEqual(g.geometry.attributes.position.array.slice(0,positions.length),positions);
  assert.deepEqual(g.userData.printHairGeometry.index.array,index);
  assert.deepEqual(Array.from(g.geometry.index.array,i=>g.geometry.userData.hairRefs[i]),data.triangles);
  assert.equal(g.geometry.index.count,data.triangles.length);
 }
 const p=g.geometry.attributes.position,a=p.array.slice(),size=g.geometry.boundingBox.getSize(new T.Vector3());
 assert(a.every(Number.isFinite));assert(size.toArray().every(x=>x>0&&x<2));assert(g.geometry.index.array.length>100);
 assert(g.geometry.attributes.skinWeight.array.every(Number.isFinite));
 rig.points=Float32Array.from(base,(x,i)=>i%3===0?x*1.12:x);
 g.userData.fit(0,.012);assert(p.array.every(Number.isFinite));assert.notDeepEqual(p.array,a);
 for(const bone of mesh.skeleton.bones)if((bone.userData.name||bone.name)==='lowerarm01.L')bone.rotateZ(-.6);
 scene.updateMatrixWorld(true);mesh.skeleton.update();
 const v=new T.Vector3();
 for(let i=0;i<p.count;i++)assert(g.getVertexPosition(i,v).toArray().every(Number.isFinite));
 console.log(f,p.count,size.toArray().map(x=>x.toFixed(3)),g.userData.detailSurface.shell?'shell':'solid');
 if(g.userData.printHairGeometry){
  const print=g.userData.printHairGeometry;
  assert.deepEqual(p.array.slice(0,print.attributes.position.array.length),print.attributes.position.array);
  for(let i=0;i<p.count;i++){
   const ref=g.geometry.userData.hairRefs[i];
   for(let j=0;j<3;j++)assert.equal(p.getComponent(i,j),p.getComponent(ref,j));
  }
  const posed=posedPoints(g),baked=posedGeometry(g,posed);
  assert(baked.attributes.uv&&baked.index.count===g.geometry.index.count);
  assert(baked.attributes.position.array.every(Number.isFinite));baked.dispose();
  if(realRelief){
   const points=posed.slice(0,print.attributes.position.count*3),strength=.12*1.7/28;
   const level=Math.max(1,Math.min(2,Math.floor(Math.log(240000/(g.userData.detailSurface.triangles.length/3))/Math.log(4))));
   const relief=detailedGarment(g,points,1,null,null,{},1,{strength,cache:new WeakMap()});
   const plain=detailedGarment(g,points,level,null,null,{},1);
   assert.deepEqual(relief.index.array,plain.index.array);
   const a=relief.attributes.position.array,b=plain.attributes.position.array,n=a.length/2;
   let max=0;
   for(let i=0;i<n;i+=3){
    max=Math.max(max,Math.hypot(a[i]-b[i],a[i+1]-b[i+1],a[i+2]-b[i+2]));
    for(let j=0;j<3;j++)assert(Math.abs((a[i+j]-b[i+j])-(a[n+i+j]-b[n+i+j]))<3e-7);
   }
   assert(a.every(Number.isFinite));assert(max>1e-7&&max<=strength+1e-6,f);
   console.log('  actual texture relief max print mm',max*28/1.7);
   relief.dispose();plain.dispose();
  }
  disposeHairSurface(g);
 }
 rig.points=base.slice();g.geometry.dispose();
}

assert.equal(textured,26);console.log("26 textured hair surfaces preserve the original print mesh and UVs through morph/pose/GLB baking.");
