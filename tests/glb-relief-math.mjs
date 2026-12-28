import assert from 'node:assert/strict';
import {Texture} from 'three';
import {surfaceHeights,refineReliefUV} from '../surface-detail.js';

const tex=new Texture();tex.flipY=false;tex.updateMatrix();
const w=64,h=64,slopes=new Float32Array(w*h*2);
// An analytic vertical wave; normal-map tangent.w=-1 must reverse the
// recovered height even though all UV triangles have positive winding.
for(let y=0;y<h;y++)for(let x=0;x<w;x++)slopes[2*(y*w+x)+1]=.5*Math.cos(8*Math.PI*(y+.5)/h);
const map={tex,w,h,slopes},positions=[],triangles=[],uv=[],size=64;
for(let y=0;y<=size;y++)for(let x=0;x<=size;x++)positions.push(x/size,y/size,0);
for(let y=0;y<size;y++)for(let x=0;x<size;x++){
 const a=y*(size+1)+x,b=a+1,c=a+size+1,d=c+1;triangles.push(a,b,d,a,d,c);
}
for(const i of triangles)uv.push(positions[i*3],positions[i*3+1]);
const groups=[{start:0,count:triangles.length,materialIndex:0}],positive=new Int8Array(triangles.length/3).fill(1),negative=new Int8Array(positive.length).fill(-1);
const input=[Float32Array.from(positions),Uint32Array.from(triangles),Float32Array.from(uv),groups,[map],4];
const a=surfaceHeights(...input,positive),b=surfaceHeights(...input,negative);
let dot=0,ss=0,tt=0;
for(let y=8;y<size-8;y++)for(let x=8;x<size-8;x++){
 const i=y*(size+1)+x,s=Math.sin(8*Math.PI*y/size);
 assert(Math.abs(a[i]+b[i])<1e-7,'explicit tangent handedness must reverse relief');
 dot+=a[i]*s;ss+=a[i]*a[i];tt+=s*s;
}
const corr=dot/Math.sqrt(ss*tt);assert(corr>.95,'recovered wave correlation '+corr);
const twice=Float32Array.from(positions,x=>x*2),scaled=surfaceHeights(twice,...input.slice(1),positive);
for(let i=0;i<a.length;i++)assert(Math.abs(scaled[i]-2*a[i])<1e-6,'physical scale changes height proportionally');
const flat=surfaceHeights(...input.slice(0,4),[{...map,slopes:new Float32Array(slopes.length)}],4,positive);
assert(flat.every(x=>x===0),'flat map produces no displacement');

// Two welded faces on different UV islands; splitting their common edge
// must introduce one shared position, never a crack or T-junction.
const square={
 positions:Float32Array.from([0,0,0,1,0,0,1,1,0,0,1,0]),
 triangles:Uint32Array.from([0,1,2,0,2,3]),
 uv:Float32Array.from([0,0,1,0,1,1,.1,.1,.2,.2,.1,.2]),
 groups:[{start:0,count:6,materialIndex:0}],handedness:Int8Array.from([1,-1]),faceIds:Uint32Array.from([0,1])
};
for(let budget=3;budget<=8;budget++){
 const refined=refineReliefUV(square,[map],budget,.01),edges=new Map();let area=0;
 assert(refined.triangles.length/3<=budget);
 for(let i=0;i<refined.triangles.length;i+=3){
  const ids=refined.triangles.subarray(i,i+3),p=refined.positions;
  assert.equal(refined.handedness[i/3],square.handedness[refined.faceIds[i/3]]);
  const [x,y,z]=ids;
  const cross=(p[3*y]-p[3*x])*(p[3*z+1]-p[3*x+1])-(p[3*y+1]-p[3*x+1])*(p[3*z]-p[3*x]);
  assert(cross>0,'refinement must retain winding');area+=cross/2;
  for(let k=0;k<3;k++){
   const u=ids[k],v=ids[(k+1)%3],key=[Math.min(u,v),Math.max(u,v)].join(',');
   edges.set(key,(edges.get(key)||0)+1);
  }
 }
 assert(Math.abs(area-1)<1e-6);
 for(const [key,count] of edges)if(count===1){
  const [u,v]=key.split(',').map(Number),p=refined.positions;
  assert((p[3*u]===p[3*v]&&[0,1].includes(p[3*u]))||(p[3*u+1]===p[3*v+1]&&[0,1].includes(p[3*u+1])),'interior edge cannot be open');
 }else assert.equal(count,2);
}
console.log('Physical normal-slope integration, tangent handedness, scale, flat normals and seam-safe adaptive refinement passed; wave correlation',corr.toFixed(4));
