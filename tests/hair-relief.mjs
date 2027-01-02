import assert from 'node:assert/strict';
import * as T from 'three';
import {installHairSurface} from '../clothing.js';
import {detailedGarment,hairReliefMap} from '../surface-detail.js';

// A closed printable shell, with a source UV seam and a strand texture.
// Parallel outer/inner vertices match the fitted garment layout.
const outside=[0,0,0,.2,0,0,.2,.2,0,0,.2,0];
const inside=outside.map((x,i)=>i%3===2?x-.009:x);
const triangles=[0,1,2,0,2,3],all=[...triangles,6,5,4,7,6,4];
for(const [a,b] of [[0,1],[1,2],[2,3],[3,0]])all.push(b,a,a+4,b,a+4,b+4);
const geometry=new T.BufferGeometry();
geometry.setAttribute('position',new T.Float32BufferAttribute([...outside,...inside],3));
geometry.setIndex(all);geometry.computeVertexNormals();
const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial());
mesh.userData.detailSurface={n:4,triangles,shell:true,reference:Float32Array.from(outside)};
mesh.userData.fit=()=>{};

function texture(kind){
 const w=64,h=64,bytes=new Uint8Array(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=(x+y*w)*4,value=Math.sin(x*Math.PI/4);
  if(kind==='normal'){bytes[i]=Math.round(128+75*value);bytes[i+1]=128;bytes[i+2]=230;}
  else{bytes[i]=bytes[i+1]=bytes[i+2]=Math.round(128+90*value);}
  bytes[i+3]=255;
 }
 const t=new T.DataTexture(bytes,w,h);t.flipY=true;return t;
}
const diffuse=texture('diffuse'),normal=texture('normal');
const material=new T.MeshPhysicalMaterial({map:diffuse});
installHairSurface(mesh,{uv:[[0,0],[1,0],[1,1],[0,1],[0,0],[1,1]],triangles,corners:[0,1,2,4,5,3]},material);
const posed=Float32Array.from([...outside,...inside]);
const cache=new WeakMap(),strength=.002;
const plain=detailedGarment(mesh,posed,3,null,null,{},1);
const before=posed.slice();
function closed(g){
 const edges=new Map();
 const index=g.index.array;
 for(let i=0;i<index.length;i+=3)for(const [a,b] of [[index[i],index[i+1]],[index[i+1],index[i+2]],[index[i+2],index[i]]]){
  const key=[a,b].sort((x,y)=>x-y).join(':');edges.set(key,(edges.get(key)||0)+1);
 }
 return [...edges.values()].every(n=>n===2);
}
for(const kind of ['diffuse','normal']){
 material.normalMap=kind==='normal'?normal:null;
 const map=hairReliefMap(material,cache);assert(map.slopes.some(x=>Math.abs(x)>.05));
 const g=detailedGarment(mesh,posed,2,null,null,{},1,{strength,cache});
 assert.deepEqual(g.index.array,plain.index.array);assert(closed(g));
 const a=g.attributes.position.array,b=plain.attributes.position.array,n=a.length/2;
 let max=0;
 for(let i=0;i<n;i+=3){
  const d=Math.hypot(a[i]-b[i],a[i+1]-b[i+1],a[i+2]-b[i+2]);
  max=Math.max(max,d);
  // Each liner vertex receives precisely the matching outer displacement.
  for(let j=0;j<3;j++)assert(Math.abs((a[i+j]-b[i+j])-(a[n+i+j]-b[n+i+j]))<1e-7);
 }
 assert(max>1e-6&&max<=strength+1e-7,kind+' max displacement '+max);
 assert(a.every(Number.isFinite));assert.deepEqual(posed,before);
 console.log(kind,'relief displacement',max,'closed shell');
 g.dispose();
}
const off=detailedGarment(mesh,posed,3,null,null,{},1,{strength:0,cache});
assert.deepEqual(off.attributes.position.array,plain.attributes.position.array);
assert.deepEqual(off.index.array,plain.index.array);
console.log('Zero relief is unchanged; normal and diffuse grooves share the printed shell.');
