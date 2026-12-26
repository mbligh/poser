import * as T from 'three';

const fabric=new T.MeshStandardMaterial({color:0x7396a8,roughness:.9,side:T.DoubleSide});
const cuts={
 Shirt:([x,y])=>y>.032&&y<.595&&(Math.abs(x)<.19||y-Math.abs(x)>.025),
 Trousers:([x,y])=>y<.092&&y>-.67&&Math.abs(x)<.32,
 Boots:([,y])=>y<-.54
};

function pattern(rig,source){
 const maps=[],faces=[],scales=[];
 if(Object.hasOwn(cuts,source.cut)){
  const ids=new Map();
  for(const face of rig.tights){
   const center=new T.Vector3();
   for(const i of face)center.add(new T.Vector3().fromArray(rig.base,i*3));
   if(!cuts[source.cut](center.divideScalar(face.length).toArray()))continue;
   faces.push(face.map(i=>{
    if(!ids.has(i)){ids.set(i,maps.length);maps.push([i]);}
    return ids.get(i);
   }));
  }
 }else{
  let reading=false,count=0;
  const valid=i=>Number.isInteger(i)&&i>=0&&i<rig.count;
  for(const line of source.mapping.split(/\r?\n/)){
   const fields=line.split('#')[0].trim().split(/\s+/),key=fields[0];
   if(key==='basemesh'&&fields[1].toLowerCase()!=='hm08')throw Error('Only MakeHuman HM08 clothing is supported.');
   if(key==='verts'){reading=true;continue;}
   if(key==='delete'||key==='weights')reading=false;
   if(/^[xyz]_scale$/.test(key)){
    const [a,b,d]=fields.slice(1).map(Number);
    if(!valid(a)||!valid(b)||!Number.isFinite(d)||d<=0)throw Error('Invalid clothing scale.');
    scales['xyz'.indexOf(key[0])]=[a,b,d];
   }
   if(!reading||!/^\d/.test(key))continue;
   const m=fields.map(Number);
   if(![1,9].includes(m.length)||!m.every(Number.isFinite)||!m.slice(0,3).every(valid))throw Error('Invalid clothing vertex mapping.');
   maps.push(m);
  }
  for(const line of source.obj.split(/\r?\n/)){
   const [key,...args]=line.split('#')[0].trim().split(/\s+/);
   if(key==='v')count++;
   if(key==='f')faces.push(args.map(p=>{
    const i=Number(p.split('/')[0]);return i<0?count+i:i-1;
   }));
  }
  if(count!==maps.length)throw Error('OBJ vertex count does not match the clothing map.');
 }
 if(!faces.length||faces.some(f=>f.length<3||f.some(i=>!Number.isInteger(i)||i<0||i>=maps.length)))throw Error('Invalid clothing faces.');
 return {maps,faces,scales};
}

// Borrow the strongest four influences from each mapped triangle. Helper
// vertices use the nearest skin vertex in the original, unposed body.
export function garment(rig,source){
 const {maps,faces,scales}=pattern(rig,source),n=maps.length;
 const g=new T.BufferGeometry(),body=rig.mesh,attrs=body.geometry.attributes;
 const indices=[],weights=[],triangles=[],edges=new Map();
 for(const m of maps){
  const mix=new Map();
  for(let k=0;k<(m.length===1?1:3);k++){
   const i=rig.skinIndex[rig.nearest[m[k]]],factor=m.length===1?1:Math.max(0,m[k+3]);
   for(let j=0;j<4;j++){
    const id=attrs.skinIndex.getComponent(i,j);
    mix.set(id,(mix.get(id)||0)+factor*attrs.skinWeight.getComponent(i,j));
   }
  }
  const top=[...mix].sort((a,b)=>b[1]-a[1]);
  for(let j=0;j<4;j++){indices.push(top[j]?.[0]||0);weights.push(top[j]?.[1]||0);}
 }
 for(const f of faces){
  for(let i=2;i<f.length;i++)triangles.push(f[0],f[i-1],f[i]);
  for(let i=0;i<f.length;i++){
   const a=f[i],b=f[(i+1)%f.length],key=Math.min(a,b)*n+Math.max(a,b);
   if(edges.has(key))edges.delete(key);else edges.set(key,[a,b]);
  }
 }
 // Give open garments a lining and close the hems for printing.
 const shell=edges.size>0,all=triangles.slice();
 if(shell){
  for(let i=0;i<triangles.length;i+=3)all.push(n+triangles[i+2],n+triangles[i+1],n+triangles[i]);
  for(const [a,b] of edges.values())all.push(b,a,a+n,b,a+n,b+n);
 }
 const pos=new T.Float32BufferAttribute(new Float32Array((shell?2:1)*3*n),3);
 g.setAttribute('position',pos);
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute(shell?indices.concat(indices):indices,4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute(shell?weights.concat(weights):weights,4));
 g.setIndex(triangles);
 const outside=g.index;
 g.setIndex(all);
 const complete=g.index;
 const mesh=new T.SkinnedMesh(g,fabric);
 mesh.normalizeSkinWeights();mesh.bind(body.skeleton,body.bindMatrix);mesh.frustumCulled=false;
 mesh.userData.fit=clearance=>{
  const xyz=rig.points,scale=[.1,.1,.1];
  scales.forEach(([a,b,d],axis)=>scale[axis]=Math.abs(xyz[3*a+axis]-xyz[3*b+axis])/d);
  maps.forEach((m,i)=>{
   for(let axis=0;axis<3;axis++){
    let value=xyz[m[0]*3+axis];
    if(m.length===9)value=value*m[3]+xyz[m[1]*3+axis]*m[4]+xyz[m[2]*3+axis]*m[5]+scale[axis]*m[6+axis];
    if(!Number.isFinite(value)||Math.abs(value)>10)throw Error('Invalid garment dimensions.');
    pos.setComponent(i,axis,value);
   }
  });
  g.setIndex(outside);g.computeVertexNormals();
  for(let i=0;i<n;i++)for(let k=0;k<3;k++){
   const x=pos.getComponent(i,k),normal=g.attributes.normal.getComponent(i,k);
   pos.setComponent(i,k,x+normal*clearance);
   if(shell)pos.setComponent(i+n,k,x+normal*(clearance-.022));
  }
  g.setIndex(complete);pos.needsUpdate=true;g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();
 };
 return mesh;
}
