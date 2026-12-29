import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {addSkinUV} from '../appearance.js';
import {topologies,createTopology} from '../topology.js';
import {snapshotGLB,posedPoints,disposeGLBSnapshot} from '../glb-export.js';
import {smoothBody} from '../surface-detail.js';

const read=p=>readFileSync(new URL('../vendor/bundled/'+p,import.meta.url));
globalThis.fetch=async url=>new Response(read(url.split('bundled/')[1]));
const data=read('MakeHuman.glb');
const {scene}=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
let mesh;scene.traverse(o=>{if(o.isSkinnedMesh)mesh=o;});scene.updateMatrixWorld(true);
const pack=read('shapes-v2.bin'),offset=pack.readUInt32LE(0),{count,skin,nearest}=JSON.parse(pack.subarray(4,4+offset));
const keys=new Int32Array(pack.buffer,pack.byteOffset+4+offset,count*3),lookup=new Map();
for(const i of skin)lookup.set(keys.subarray(i*3,i*3+3).join(','),i);
const pos=mesh.geometry.attributes.position,ids=[];
for(let i=0;i<pos.count;i++){
 const id=lookup.get(new T.Vector3().fromBufferAttribute(pos,i).toArray().map(x=>Math.round(x*100000)).join(','));
 assert.notEqual(id,undefined);ids.push(id);
}
const indices=await addSkinUV(mesh,ids),skinIndex=[];
indices.forEach((id,i)=>skinIndex[id]=i);
const base=Float32Array.from(keys,x=>x/100000),rig={mesh,base,points:base.slice(),skinIndex,nearest,indices,restIndex:mesh.geometry.index,restGroups:mesh.geometry.groups.map(g=>({...g}))};
const eyes=rig.restGroups.filter(g=>g.materialIndex===1).reduce((n,g)=>n+g.count,0);
const arm=mesh.skeleton.bones.find(b=>(b.userData.name||b.name)==='lowerarm01.L'),original=arm.quaternion.clone();
for(const id of Object.keys(topologies).filter(Boolean)){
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
