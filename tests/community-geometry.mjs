import {readFileSync,readdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {garment} from '../clothing.js';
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
for(const f of readdirSync(new URL('../vendor/bundled/equipment/',import.meta.url)).filter(f=>f.endsWith('.gz'))){
 const source=JSON.parse(gunzipSync(readFileSync(new URL('../vendor/bundled/equipment/'+f,import.meta.url))));
 const g=garment(rig,source);g.userData.fit(0,.012);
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
 rig.points=base.slice();g.geometry.dispose();
}
