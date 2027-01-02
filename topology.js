// The MakeHuman 1.3.0 proxies are fitted to the original HM08 points,
// not to the reduced render mesh. Keep that rig as the source of truth.
import * as T from 'three';
import {smoothSkinNormals} from './appearance.js';
import {detailedTopology,refineMuscles} from './detailed-topology.js';
import {curveBodyEdges} from './body-fairing.js';

export const topologies={
 '':'None (original HM08)',hm08_detailed:'HM08 detailed (experimental)',
 female1605:'Female1605',female_generic:'Female generic',female_muscle_13442:'Female muscle 13442',
 male1591:'Male1591',male_generic:'Male generic',male_muscle_13290:'Male muscle 13290',proxy741:'Proxy741'
};
const packs=new Map();
export async function loadTopology(id){
 if(!id||!Object.hasOwn(topologies,id))throw Error('Unknown topology');
 if(!packs.has(id)){
  const r=await fetch(id==='hm08_detailed'?'./vendor/bundled/hm08-detail-v1.bin':'./vendor/bundled/topologies/'+id+'.json.gz');
  if(!r.ok)throw Error('Topology data unavailable: '+topologies[id]);
  const decoded=new Response(r.body.pipeThrough(new DecompressionStream('gzip')));
  packs.set(id,id==='hm08_detailed'?new Int16Array(await decoded.arrayBuffer()):await decoded.json());
 }
 return packs.get(id);
}

export function createTopology(rig,id,data){
 if(id==='hm08_detailed')data=detailedTopology(rig,data);
 const {refs,weights,offsets,scales,faces,faceUV,uv,refined}=data;
 const body=rig.mesh,attrs=body.geometry.attributes,n=refs.length;
 // Transfer the strongest four bone influences from each mapped triangle;
 // signed correspondence weights are retained for geometry, not skinning.
 const bones=[],skin=[];
 for(let i=0;i<n;i++){
  const mix=new Map();
  for(let k=0;k<3;k++){
   const j=rig.skinIndex[rig.nearest[refs[i][k]]],w=Math.max(0,weights[i][k]);
   for(let s=0;s<4;s++){
    const b=attrs.skinIndex.getComponent(j,s);
    mix.set(b,(mix.get(b)||0)+w*attrs.skinWeight.getComponent(j,s));
   }
  }
  const top=[...mix].sort((a,b)=>b[1]-a[1]).slice(0,4);
  for(let s=0;s<4;s++){bones.push(top[s]?.[0]||0);skin.push(top[s]?.[1]||0);}
 }
 const seam=new Map(),source=[],tex=[],indices=[],si=[],sw=[];
 function vertex(i,u){
  const key=i+':'+u;
  if(!seam.has(key)){
   seam.set(key,source.length);source.push(i);tex.push(...uv[u]);
   si.push(...bones.slice(i*4,i*4+4));sw.push(...skin.slice(i*4,i*4+4));
  }
  return seam.get(key);
 }
 for(let i=0;i<faces.length;i++){
  const f=faces[i],t=faceUV[i],v=f.map((p,j)=>vertex(p,t[j]));
  for(let j=2;j<v.length;j++)indices.push(v[0],v[j-1],v[j]);
 }
 const bodyCount=indices.length,proxyCount=source.length,eyeSource=[];
 // MakeHuman proxies replace the skin, not the separately rendered eyeballs.
 // Retain the original eye geometry, UVs and bone weights.
 const eyes=new Map(),originalIndex=rig.restIndex;
 if(attrs.uv)for(const group of rig.restGroups.filter(g=>g.materialIndex===1)){
  for(let j=group.start;j<group.start+group.count;j++){
   const i=originalIndex.getX(j);
   if(!eyes.has(i)){
    eyes.set(i,source.length);source.push(n+eyeSource.length);eyeSource.push(rig.indices[i]);
    tex.push(attrs.uv.getX(i),attrs.uv.getY(i));
    for(let k=0;k<4;k++){si.push(attrs.skinIndex.getComponent(i,k));sw.push(attrs.skinWeight.getComponent(i,k));}
   }
   indices.push(eyes.get(i));
  }
 }
 const g=new T.BufferGeometry(),pos=new T.Float32BufferAttribute(new Float32Array(source.length*3),3);
 g.setAttribute('position',pos);g.setAttribute('uv',new T.Float32BufferAttribute(tex,2));
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute(si,4));g.setAttribute('skinWeight',new T.Float32BufferAttribute(sw,4));
 g.setIndex(indices);g.addGroup(0,bodyCount,0);
 if(indices.length>bodyCount)g.addGroup(bodyCount,indices.length-bodyCount,1);
 g.userData.skinRefs=source;g.userData.skinOriginalCount=n+eyeSource.length;
 const mesh=new T.SkinnedMesh(g,body.material);
 mesh.name='MakeHuman · '+topologies[id];mesh.frustumCulled=false;
 mesh.normalizeSkinWeights();mesh.bind(body.skeleton,body.bindMatrix);
 const coords=new Float32Array(n*3);
 mesh.userData.fitTopology=()=>{
  const xyz=rig.points,scale=scales.map(([a,b,d],axis)=>Math.abs(xyz[3*a+axis]-xyz[3*b+axis])/d);
  for(let i=0;i<n;i++)for(let axis=0;axis<3;axis++)
   coords[i*3+axis]=refs[i].reduce((sum,j,k)=>sum+xyz[j*3+axis]*weights[i][k],0)+offsets[i][axis]*scale[axis];
  if(refined){refineMuscles(coords,rig,refined);curveBodyEdges(coords,rig,data);}
  for(let i=0;i<proxyCount;i++)pos.setXYZ(i,...coords.subarray(source[i]*3,source[i]*3+3));
  for(let i=0;i<eyeSource.length;i++)pos.setXYZ(proxyCount+i,...xyz.subarray(eyeSource[i]*3,eyeSource[i]*3+3));
  pos.needsUpdate=true;smoothSkinNormals(g);g.computeBoundingBox();g.computeBoundingSphere();
  mesh.boundingBox=null;mesh.boundingSphere=null;
 };
 mesh.userData.fitTopology();
 return mesh;
}
