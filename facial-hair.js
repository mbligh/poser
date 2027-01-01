// Mindfront's CC0 geometric HM08 hair: fit the original signed barycentric
// correspondence, retain face-corner UVs and do not add a garment liner.
import * as T from 'three';
import {readGzipJSON} from './poses.js';
import {smoothSkinNormals} from './appearance.js';

const directory='./vendor/bundled/facial-hair/';
export const facialHairKinds=['eyebrows','eyelashes'];
export const facialHairColorKeys=Object.freeze({eyebrows:'eyebrowColor',eyelashes:'eyelashColor'});
export const defaultHairColor='#594536';
export function facialHairColor(kind,appearance){
 const valid=color=>typeof color==='string'&&/^#[0-9a-f]{6}$/i.test(color);
 const override=appearance[facialHairColorKeys[kind]];
 if(valid(override))return override.toLowerCase();
 const hair=valid(appearance.hair)?appearance.hair.toLowerCase():defaultHairColor;
 if(kind==='eyebrows')return hair;
 // Darken display-space RGB by 25%, keeping the hair's hue, rather than
 // modifying the physical material's lighting or specular response.
 return '#'+hair.slice(1).match(/../g).map(v=>Math.round(parseInt(v,16)*.75).toString(16).padStart(2,'0')).join('');
}
export const facialHairPresets=Object.fromEntries(facialHairKinds.map((kind,k)=>[kind,
 [['','None'],...Array.from({length:k?5:14},(_,i)=>{
  const number=String(i+1).padStart(2,'0');return [kind+'-'+number,(k?'Lashes ':'Brows ')+number];
 })]]));
export const validFacialHair=(kind,id)=>facialHairPresets[kind]?.some(([key])=>key===id)===true;
export const facialHairThumbnail=id=>directory+id+'-thumb.webp';
export async function loadFacialHair(kind,id){
 if(!id||!validFacialHair(kind,id))throw Error('Unknown facial hair style');
 return readGzipJSON(directory+id+'.json.gz');
}

export function createFacialHair(rig,source,id){
 const maps=[],scales=[],uv=[],refs=[],tex=[],triangles=[],seams=new Map();
 const valid=i=>Number.isInteger(i)&&i>=0&&i<rig.count;
 let reading=false,vertices=0;
 for(const line of source.mapping.split(/\r?\n/)){
  const f=line.split('#')[0].trim().split(/\s+/),key=f[0];
  if(key==='basemesh'&&f[1]!=='hm08')throw Error('Expected an HM08 fitting map');
  if(key==='verts'){reading=true;continue;}
  if(['delete','delete_verts','weights'].includes(key))reading=false;
  if(/^[xyz]_scale$/.test(key)){
   const [a,b,d]=f.slice(1).map(Number);
   if(!valid(a)||!valid(b)||!Number.isFinite(d)||d<=0)throw Error('Invalid facial hair scale');
   scales['xyz'.indexOf(key[0])]=[a,b,d];
  }
  if(!reading||!/^\d/.test(key))continue;
  const m=f.map(Number);
  if(![1,9].includes(m.length)||!m.every(Number.isFinite)||!m.slice(0,3).every(valid))throw Error('Invalid facial hair map');
  maps.push(m);
 }
 for(const line of source.obj.split(/\r?\n/)){
  const [key,...f]=line.split('#')[0].trim().split(/\s+/);
  if(key==='v')vertices++;
  if(key==='vt')uv.push(f.slice(0,2).map(Number));
  if(key!=='f')continue;
  const face=f.map(corner=>{
   const [v,t]=corner.split('/').map(Number),i=v-1,j=t-1;
   if(i<0||i>=maps.length||j<0||j>=uv.length||!uv[j].every(Number.isFinite))throw Error('Invalid facial hair OBJ corner');
   const key=i+':'+j;
   if(!seams.has(key)){seams.set(key,refs.length);refs.push(i);tex.push(...uv[j]);}
   return seams.get(key);
  });
  for(let j=2;j<face.length;j++)triangles.push(face[0],face[j-1],face[j]);
 }
 if(vertices!==maps.length||!triangles.length)throw Error('Facial hair mesh / map mismatch');
 const attrs=rig.mesh.geometry.attributes,bones=[],weights=[];
 // Signed correspondence weights are appropriate for geometry; use the
 // positive influence mix for stable shared-skeleton skinning.
 for(const m of maps){
  const mix=new Map();
  for(let k=0;k<(m.length===1?1:3);k++){
   const j=rig.skinIndex[rig.nearest[m[k]]],w=m.length===1?1:Math.max(0,m[k+3]);
   if(j===undefined)throw Error('Missing facial hair skinning reference');
   for(let s=0;s<4;s++){
    const bone=attrs.skinIndex.getComponent(j,s);
    mix.set(bone,(mix.get(bone)||0)+w*attrs.skinWeight.getComponent(j,s));
   }
  }
  const top=[...mix].sort((a,b)=>b[1]-a[1]).slice(0,4);
  for(let s=0;s<4;s++){bones.push(top[s]?.[0]||0);weights.push(top[s]?.[1]||0);}
 }
 const g=new T.BufferGeometry(),pos=new T.Float32BufferAttribute(new Float32Array(refs.length*3),3);
 g.setAttribute('position',pos);g.setAttribute('uv',new T.Float32BufferAttribute(tex,2));
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute(refs.flatMap(i=>bones.slice(i*4,i*4+4)),4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute(refs.flatMap(i=>weights.slice(i*4,i*4+4)),4));
 g.setIndex(triangles);g.userData.skinRefs=refs;g.userData.skinOriginalCount=maps.length;
 const fields=Object.fromEntries(source.material.split(/\r?\n/).filter(l=>/^(diffuseColor|specularColor|opacity|backfaceCull|shininess)\s/.test(l)).map(l=>{
  const [key,...v]=l.trim().split(/\s+/);return [key,v];
 }));
 const opacity=Number(fields.opacity[0]),rgb=fields.diffuseColor.map(Number),spec=fields.specularColor.map(Number);
 const material=new T.MeshPhysicalMaterial({color:new T.Color(...rgb),specularColor:new T.Color(...spec),
  specularIntensity:Math.max(...spec),roughness:1,metalness:0,opacity,transparent:opacity<1,
  side:fields.backfaceCull[0]==='False'?T.DoubleSide:T.FrontSide});
 const mesh=new T.SkinnedMesh(g,material);mesh.name='MakeHuman · '+id;mesh.frustumCulled=false;
 mesh.userData.facialHair=true;mesh.normalizeSkinWeights();mesh.bind(rig.mesh.skeleton,rig.mesh.bindMatrix);
 const coords=new Float32Array(maps.length*3);
 mesh.userData.fitFacialHair=()=>{
  const xyz=rig.points,scale=[.1,.1,.1];
  scales.forEach(([a,b,d],axis)=>scale[axis]=Math.abs(xyz[3*a+axis]-xyz[3*b+axis])/d);
  for(let i=0;i<maps.length;i++){
   const m=maps[i];
   for(let k=0;k<3;k++)coords[i*3+k]=m.length===1?xyz[m[0]*3+k]:
    xyz[m[0]*3+k]*m[3]+xyz[m[1]*3+k]*m[4]+xyz[m[2]*3+k]*m[5]+scale[k]*m[6+k];
  }
  refs.forEach((id,i)=>pos.setXYZ(i,...coords.subarray(id*3,id*3+3)));
  pos.needsUpdate=true;smoothSkinNormals(g);g.computeBoundingBox();g.computeBoundingSphere();
  mesh.boundingBox=null;mesh.boundingSphere=null;
 };
 mesh.userData.fitFacialHair();return mesh;
}
export function disposeFacialHair(mesh){
 if(!mesh)return;
 mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();
}
