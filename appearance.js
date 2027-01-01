// HM08 UVs are face-corner data: split only texture seams, not the print surface.
import * as T from 'three';
const directory='./vendor/bundled/skins/';
let uvPack, catalog;
export async function loadSkins(){
 if(!catalog){const r=await fetch(directory+'catalog.json');if(!r.ok)throw Error('Skin catalog missing');catalog=await r.json();for(const skin of catalog)skin.name=skin.name.replace(/^Toigo light skin (?:female |male )?/,'Light skin · ').replace(/^Joepal /,'');}
 return catalog;
}
async function mapping(){
 if(!uvPack){const r=await fetch(directory+'hm08-uv.json.gz');if(!r.ok)throw Error('HM08 UV mapping missing');uvPack=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json();}
 return uvPack;
}
const key=(a,b,c)=>[a,b,c].sort((x,y)=>x-y).join(',');
export async function addSkinUV(mesh,ids){
 const {uv,faces}=await mapping(),lookup=new Map(),old=mesh.geometry,source=old.index.array;
 for(const [kind,...pairs] of faces){
  const v=[],t=[];for(let i=0;i<pairs.length;i+=2){v.push(pairs[i]);t.push(pairs[i+1]);}
  for(let a=0;a<v.length;a++)for(let b=a+1;b<v.length;b++)for(let c=b+1;c<v.length;c++)lookup.set(key(v[a],v[b],v[c]),{kind,v,t});
 }
 const eyeBounds=[null,new T.Box2(),new T.Box2()],pos=old.attributes.position;
 const matches=[];
 for(let i=0;i<source.length;i+=3){
  const face=lookup.get(key(ids[source[i]],ids[source[i+1]],ids[source[i+2]]));
  if(!face)throw Error('HM08 UV map does not match the body mesh');
  matches.push(face);
  if(face.kind)for(let j=i;j<i+3;j++)eyeBounds[face.kind].expandByPoint(new T.Vector2(pos.getX(source[j]),pos.getY(source[j])));
 }
 const refs=[],coords=[],indices=[],seams=new Map(),groups=[];
 for(let i=0;i<source.length;i+=3){
  const {kind,v,t}=matches[i/3],material=kind?1:0;
  if(groups.at(-1)?.materialIndex!==material)groups.push({start:i,count:0,materialIndex:material});
  groups.at(-1).count+=3;
  for(let j=i;j<i+3;j++){
   const p=source[j],u=t[v.indexOf(ids[p])],k=p+':'+(kind?'eye'+kind:u);
   if(!seams.has(k)){
    seams.set(k,refs.length);refs.push(p);
    if(kind){const b=eyeBounds[kind];coords.push((pos.getX(p)-b.min.x)/(b.max.x-b.min.x),(pos.getY(p)-b.min.y)/(b.max.y-b.min.y));}
    else coords.push(...uv[u]);
   }
   indices.push(seams.get(k));
  }
 }
 const g=new T.BufferGeometry();
 for(const [name,attr] of Object.entries(old.attributes)){
  const a=new attr.array.constructor(refs.length*attr.itemSize);
  refs.forEach((p,i)=>a.set(attr.array.subarray(p*attr.itemSize,(p+1)*attr.itemSize),i*attr.itemSize));
  g.setAttribute(name,new T.BufferAttribute(a,attr.itemSize,attr.normalized));
 }
 g.setAttribute('uv',new T.Float32BufferAttribute(coords,2));g.setIndex(indices);
 for(const gr of groups)g.addGroup(gr.start,gr.count,gr.materialIndex);
 g.userData.skinRefs=refs;g.userData.skinOriginalCount=pos.count;
 mesh.geometry=g;old.dispose();return refs.map(i=>ids[i]);
}
// Average UV seam normals after morphs, just as on the unsplit model.
export function smoothSkinNormals(g){
 g.computeVertexNormals();
 const refs=g.userData.skinRefs;if(!refs)return;
 const normal=g.attributes.normal,acc=new Float32Array(g.userData.skinOriginalCount*3);
 // Weight each seam copy by its incident face area.
 const p=g.attributes.position,idx=g.index.array,a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3();
 for(let i=0;i<idx.length;i+=3){
  a.fromBufferAttribute(p,idx[i]);b.fromBufferAttribute(p,idx[i+1]).sub(a);c.fromBufferAttribute(p,idx[i+2]).sub(a);b.cross(c);
  for(let j=i;j<i+3;j++){const ref=refs[idx[j]];if(ref===undefined)continue;const k=3*ref;acc[k]+=b.x;acc[k+1]+=b.y;acc[k+2]+=b.z;}
 }
 for(let i=0;i<refs.length;i++){a.fromArray(acc,refs[i]*3).normalize();normal.setXYZ(i,a.x,a.y,a.z);}
 normal.needsUpdate=true;
}
async function decodeTexture(data,range,color){
 if(!range)return null;
 const [offset,length]=range,url=URL.createObjectURL(new Blob([data.slice(offset,offset+length)],{type:'image/webp'}));
 try{const tex=await new T.TextureLoader().loadAsync(url);tex.colorSpace=color?T.SRGBColorSpace:T.NoColorSpace;tex.anisotropy=4;return tex;}
 finally{URL.revokeObjectURL(url);}
}
export async function skinMaterial(spec){
 const r=await fetch(directory+spec.id+'.bin');if(!r.ok)throw Error('Skin texture missing: '+spec.name);
 const data=await r.arrayBuffer(),textures={};
 try{
  for(const name of ['map','normalMap','bumpMap'])if(spec[name])textures[name]=await decodeTexture(data,spec[name],name==='map');
  return new T.MeshStandardMaterial({...textures,color:0xffffff,roughness:.8,normalScale:new T.Vector2(.65,.65),bumpScale:.002});
 }catch(e){for(const t of Object.values(textures))t.dispose();throw e;}
}
export const eyePresets=Object.freeze([
 ['blue','Blue'],['bluegreen','Blue green'],['brown','Brown'],
 ['brownlight','Light brown'],['deepblue','Deep blue'],['green','Green'],
 ['grey','Grey'],['ice','Ice'],['lightblue','Light blue'],
 ['amber','Amber'],['blue-alt','Blue (alternative)'],['grey-alt','Grey (alternative)'],
 ['hazel','Hazel'],['sea-breeze','Sea breeze'],['brown-alt','Brown (alternative)'],
 ['sapphire-blue','Sapphire blue'],
 ['reptile','Reptile'],['cat-blue','Cat – blue'],['cat-brown','Cat – brown'],
 ['cat-green','Cat – green'],['cat-sapphire','Cat – sapphire'],['cat-yellow','Cat – yellow'],
 ['alien','Alien'],['alien-2','Alien 2'],['dragon','Dragon']
]);
// Measured iris-to-sclera boundary diameters in the 512 px diffuse crops.
// Stock mean: 238.84 px. Community sources have differently sized irises despite
// using the same atlas layout. Normalize their projected diameter without
// resampling the source texture or changing the existing stock materials.
const communityIrisDiameter=Object.freeze({
 'amber':223.6,'blue-alt':223.9,'grey-alt':224.3,'hazel':224.3,
 'sea-breeze':226.7,'brown-alt':220.1,'sapphire-blue':222.3,
 'reptile':266.1,'cat-blue':296.9,'cat-brown':296.4,'cat-green':297.5,
 'cat-sapphire':296.9,'cat-yellow':297.0,'alien':238.7,'alien-2':231.7,'dragon':238.4
});
const stockIrisDiameter=238.84;
export const defaultEye='brown';
export const validEye=value=>eyePresets.some(([id])=>id===value)||typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);
export const eyeThumbnail=id=>'./vendor/bundled/eyes/'+id+'-thumb.webp';
function glossyEye(map){
 // MakeHuman's stock eye litsphere uses strong white highlights. Three.js
 // approximates the wet corneal surface with a dielectric clearcoat instead.
 return new T.MeshPhysicalMaterial({map,color:0xffffff,metalness:0,roughness:.26,
  ior:1.376,specularIntensity:1,clearcoat:1,clearcoatRoughness:.12});
}
export async function eyeMaterial(value=defaultEye){
 if(eyePresets.some(([id])=>id===value)){
  const map=await new T.TextureLoader().loadAsync('./vendor/bundled/eyes/'+value+'.webp');
  map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
  // The globe now has a 24.2 mm width rather than 28.2 mm. Compensate
  // for the geometry correction so the previous 11.4 mm iris is unchanged.
  // Explicit offset (rather than Texture.center) also exports to glTF.
  const zoom=24.2/(28.2*.88)*((communityIrisDiameter[value]??stockIrisDiameter)/stockIrisDiameter);
  map.repeat.setScalar(zoom);map.offset.setScalar((1-zoom)/2);
  return glossyEye(map);
 }
 // Preserve custom procedural colours in old saved projects.
 const color=validEye(value)?value:'#796047';
 const canvas=document.createElement('canvas');canvas.width=canvas.height=128;
 const ctx=canvas.getContext('2d');ctx.fillStyle='#e9e4df';ctx.fillRect(0,0,128,128);
 const gradient=ctx.createRadialGradient(64,64,8,64,64,29);
 gradient.addColorStop(0,'#161616');gradient.addColorStop(.35,color);gradient.addColorStop(.82,color);gradient.addColorStop(1,'#252220');
 ctx.fillStyle=gradient;ctx.beginPath();ctx.arc(64,64,29,0,Math.PI*2);ctx.fill();
 ctx.fillStyle='#121212';ctx.beginPath();ctx.arc(64,64,11,0,Math.PI*2);ctx.fill();
 const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
 return glossyEye(map);
}
export function releaseSkin(material){
 if(!Array.isArray(material))return;
 for(const m of material){for(const key of ['map','normalMap','bumpMap'])m[key]?.dispose();m.dispose();}
}
