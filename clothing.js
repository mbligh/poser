import * as T from 'three';

const fabric=new T.MeshStandardMaterial({color:0x7396a8,roughness:.9,side:T.DoubleSide});
const metal=new T.MeshStandardMaterial({color:0x8e9cae,roughness:.52,side:T.DoubleSide});
const leather=new T.MeshStandardMaterial({color:0x917259,roughness:.95,side:T.DoubleSide});
const cloak=new T.MeshStandardMaterial({color:0x806780,roughness:1,side:T.DoubleSide});
// Signed distances in the original HM08 rest pose. Below the armpit the
// sleeve needs an angled cut, while the shirt body keeps a horizontal hem.
const cuts={
 Shirt:(x,y)=>Math.min(y-.058,.595-y,x>.2 ? y-x-.025 : Infinity),
 // Raise the waist by 83 mm on the 1.67 m reference body (about 3.6 in at 6 ft).
 Trousers:(x,y)=>Math.min(.175-y,y+.67),
 Boots:(x,y)=>-.54-y,
 Breastplate:(x,y)=>Math.min(y-.15,.57-y,.168-x),
 'Leather armour':(x,y)=>Math.min(y-.09,.56-y,.173-x)
};

function cutPattern(rig,cut,maps,faces){
 const ids=new Map(),base=rig.base;
 const distance=i=>cut(Math.abs(base[3*i]),base[3*i+1]);
 function vertex(key,map){
  if(!ids.has(key)){ids.set(key,maps.length);maps.push(map);}
  return ids.get(key);
 }
 // Each helper quad meets at most one cutting plane. Reuse crossings on
 // shared edges so the lining closes only the actual garment openings.
 for(const face of rig.tights){
  const polygon=[];
  let a=face.at(-1),da=distance(a);
  for(const b of face){
   const db=distance(b);
   if(da*db<0){
    const t=da/(da-db),key=Math.min(a,b)+':'+Math.max(a,b);
    // Two-point interpolation using the same mapping as imported garments.
    polygon.push(vertex(key,[a,b,b,1-t,t,0,0,0,0]));
   }
   if(db>=0)polygon.push(vertex(b,[b]));
   a=b;da=db;
  }
  if(polygon.length>=3)faces.push(polygon);
 }
}

function pattern(rig,source){
 const maps=[],faces=[],scales=[];
 if(source.cut==='Cloak'){
  // A draped cape anchored across the upper back and hips. Use the nearest
  // back-surface reference for shape and skinning, with an offset for folds.
  const base=rig.base,ref=Object.keys(rig.skinIndex).map(Number).filter(i=>{
   const [x,y,z]=base.subarray(i*3,i*3+3);
   return Math.abs(x)<.19&&y>-.055&&y<.58&&z<.015;
  });
  const rows=24,cols=24;
  for(let row=0;row<=rows;row++){
   const t=row/rows,y=.535-1.10*t,width=.16+.15*t;
   for(let col=0;col<=cols;col++){
    const u=2*col/cols-1,x=u*width,ay=Math.max(-.035,y),ax=T.MathUtils.clamp(x,-.15,.15);
    let anchor=ref[0],best=Infinity;
    for(const i of ref){
     const dx=base[3*i]-ax,dy=base[3*i+1]-ay,dz=base[3*i+2]+.11;
     const score=dx*dx+dy*dy+dz*dz*.12;
     if(score<best){best=score;anchor=i;}
    }
    const back=base[anchor*3+2];
    const z=back-.012-.13*t-.025*t*Math.cos(u*Math.PI*5);
    maps.push([anchor,anchor,anchor,1,0,0,(x-base[3*anchor])*10,(y-base[3*anchor+1])*10,(z-back)*10]);
    if(row<rows&&col<cols){const i=row*(cols+1)+col;faces.push([i,i+cols+1,i+cols+2,i+1].reverse());}
   }
  }
 }else if(Object.hasOwn(cuts,source.cut)){
  cutPattern(rig,cuts[source.cut],maps,faces);
 }else{
  let reading=false,count=0;
  const valid=i=>Number.isInteger(i)&&i>=0&&i<rig.count;
  for(const line of source.mapping.split(/\r?\n/)){
   const fields=line.split('#')[0].trim().split(/\s+/),key=fields[0];
   if(key==='basemesh'&&fields[1].toLowerCase()!=='hm08')throw Error('Only MakeHuman HM08 clothing is supported.');
   if(key==='verts'){reading=true;continue;}
   if(key==='delete'||key==='delete_verts'||key==='weights')reading=false;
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

// Average adjacent rim normals so narrow clipped faces don't kink the
// lining. Keep both sides of the rim on the same cutting plane.
function smoothRims(g,edges,cut,maps,base){
 const {normal}=g.attributes,raw=normal.clone();
 const adjacent=new Map();
 for(const [a,b] of edges.values()){
  if(!adjacent.has(a))adjacent.set(a,[]);
  if(!adjacent.has(b))adjacent.set(b,[]);
  adjacent.get(a).push(b);adjacent.get(b).push(a);
 }
 const v=new T.Vector3(),neighbor=new T.Vector3(),axis=new T.Vector3();
 for(const [i,others] of adjacent){
  v.fromBufferAttribute(raw,i).multiplyScalar(2);
  for(const j of others)v.add(neighbor.fromBufferAttribute(raw,j));
  const x=base[3*maps[i][0]];
  const sleeve=cut==='Shirt'&&Math.abs(x)>.2;
  if(cut==='Breastplate'||cut==='Leather armour'){
   const m=maps[i],x=m.length===1?base[3*m[0]]:m[3]*base[3*m[0]]+m[4]*base[3*m[1]],y=m.length===1?base[3*m[0]+1]:m[3]*base[3*m[0]+1]+m[4]*base[3*m[1]+1];
   const d=cut==='Breastplate'?[.15,.57,.168]:[.09,.56,.173];
   axis.set(Math.abs(Math.abs(x)-d[2])<Math.min(Math.abs(y-d[0]),Math.abs(y-d[1]))?1:0,0,0);
   if(!axis.x)axis.y=1;
  }else axis.set(sleeve ? -Math.sign(x) : 0,1,0).normalize();
  v.projectOnPlane(axis).normalize();
  normal.setXYZ(i,v.x,v.y,v.z);
 }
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
 const material=source.cut==='Breastplate'?metal:source.cut==='Leather armour'?leather:source.cut==='Cloak'?cloak:fabric;
 const mesh=new T.SkinnedMesh(g,Number.isInteger(source.color)&&source.color>=0&&source.color<=0xffffff?new T.MeshStandardMaterial({color:source.color,roughness:.9,side:T.DoubleSide}):material);
 mesh.normalizeSkinWeights();mesh.bind(body.skeleton,body.bindMatrix);mesh.frustumCulled=false;
 // Keep the outside topology and neutral anatomical sample coordinates for
 // the high-detail bake. Subdividing the matching liner with the same
 // stencils preserves its thickness and lets folds displace both surfaces.
 const reference=new Float32Array(n*3),restScale=[.1,.1,.1];
 scales.forEach(([a,b,d],axis)=>restScale[axis]=Math.abs(rig.base[3*a+axis]-rig.base[3*b+axis])/d);
 maps.forEach((m,i)=>{for(let axis=0;axis<3;axis++){
  let value=rig.base[m[0]*3+axis];
  if(m.length===9)value=value*m[3]+rig.base[m[1]*3+axis]*m[4]+rig.base[m[2]*3+axis]*m[5]+restScale[axis]*m[6+axis];
  reference[i*3+axis]=value;
 }});
 mesh.userData.detailSurface={n,triangles,shell,reference};
 mesh.userData.fit=(clearance,thickness=.022)=>{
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
  if(Object.hasOwn(cuts,source.cut))smoothRims(g,edges,source.cut,maps,rig.base);
  for(let i=0;i<n;i++)for(let k=0;k<3;k++){
   const x=pos.getComponent(i,k),normal=g.attributes.normal.getComponent(i,k);
   pos.setComponent(i,k,x+normal*clearance);
   if(shell)pos.setComponent(i+n,k,x+normal*(clearance-thickness));
  }
  g.setIndex(complete);pos.needsUpdate=true;g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();
 };
 return mesh;
}

// The render surface uses the original per-corner UV mapping. The first
// printVertexCount vertices remain in their original order (including the
// lining), so posing and printing still use the exact welded geometry.
export function hairUVGeometry(mesh,data){
 const print=mesh.geometry,{triangles,n}=mesh.userData.detailSurface;
 if(data.triangles.length!==triangles.length||data.corners.length!==triangles.length||
    !triangles.every((v,i)=>v===data.triangles[i]))throw Error('Hair UVs do not match the fitted mesh');
 const count=print.attributes.position.count,refs=Array.from({length:count},(_,i)=>i),uv=Array(count*2).fill(0),seen=new Map(),first=new Set(),indices=[];
 for(let i=0;i<triangles.length;i++){
  const v=triangles[i],t=data.corners[i],coord=data.uv[t],key=v+':'+t;
  if(v<0||v>=n||!coord||coord.length!==2||!coord.every(Number.isFinite))throw Error('Invalid hair UV corner');
  if(!seen.has(key)){
   let id=v;
   if(first.has(v)){id=refs.length;refs.push(v);}else first.add(v);
   seen.set(key,id);uv[id*2]=coord[0];uv[id*2+1]=coord[1];
  }
  indices.push(seen.get(key));
 }
 const render=new T.BufferGeometry();
 for(const [name,a] of Object.entries(print.attributes)){
  const out=new a.array.constructor(refs.length*a.itemSize);
  for(let i=0;i<refs.length;i++)out.set(a.array.subarray(refs[i]*a.itemSize,(refs[i]+1)*a.itemSize),i*a.itemSize);
  render.setAttribute(name,new T.BufferAttribute(out,a.itemSize,a.normalized));
 }
 render.setAttribute('uv',new T.Float32BufferAttribute(uv,2));render.setIndex(indices);
 render.userData.skinRefs=refs;render.userData.skinOriginalCount=count;
 render.userData.hairRefs=refs;
 return render;
}
export function installHairSurface(mesh,data,material){
 const print=mesh.geometry,render=hairUVGeometry(mesh,data),plain=mesh.material,fit=mesh.userData.fit;
 const sync=()=>{
  // Normals are computed on the original connectivity, then shared across
  // UV seams. Do not let UV duplication change the morphed surface.
  for(const name of ['position','normal']){
   const src=print.attributes[name],dst=render.attributes[name];
   for(let i=0;i<render.userData.hairRefs.length;i++){
    const k=render.userData.hairRefs[i]*src.itemSize;
    dst.array.set(src.array.subarray(k,k+src.itemSize),i*src.itemSize);
   }
   dst.needsUpdate=true;
  }
  render.computeBoundingBox();render.computeBoundingSphere();
  mesh.boundingBox=null;mesh.boundingSphere=null;
 };
 mesh.userData.printHairGeometry=print;
 mesh.userData.printHairMaterial=plain;
 mesh.userData.fit=(...args)=>{fit(...args);sync();};
 material.color.copy(plain.color);
 mesh.geometry=render;mesh.material=material;mesh.userData.equipmentColor=true;sync();
}
export function disposeHairSurface(mesh){
 const print=mesh.userData.printHairGeometry;
 if(!print)return false;
 print.dispose();mesh.userData.printHairMaterial.dispose();
 for(const t of Object.values(mesh.material))if(t?.isTexture)t.dispose();
 mesh.material.dispose();
 return true;
}

export async function loadHairMaterial(id){
 const r=await fetch('./vendor/bundled/hair-materials/'+id+'.json.gz');
 if(!r.ok)throw Error('Hair material bundle missing: '+id);
 const data=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json(),maps={};
 try{
  for(const [key,value] of Object.entries(data.maps)){
   if(!['map','normalMap','bumpMap','specularIntensityMap'].includes(key))continue;
   const tex=await new T.TextureLoader().loadAsync('data:image/webp;base64,'+value);
   tex.colorSpace=key==='map'?T.SRGBColorSpace:T.NoColorSpace;tex.anisotropy=4;maps[key]=tex;
  }
  const material=new T.MeshPhysicalMaterial({...maps,color:0xffffff,side:T.DoubleSide,roughness:.72,
   specularIntensity:.35,normalScale:new T.Vector2(data.normalScale,data.normalScale),
   bumpScale:.002,alphaTest:data.alpha ? .3 : 0,alphaToCoverage:!!data.alpha});
  return {data,material};
 }catch(error){for(const t of Object.values(maps))t.dispose();throw error;}
}
