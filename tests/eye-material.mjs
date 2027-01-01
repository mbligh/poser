import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import * as T from 'three';
import {eyeMaterial,eyePresets,defaultEye} from '../appearance.js';

// Use the real material factory with Three.js textures, without requiring
// a browser image decoder. Validate the bundled paths and actual UV matrix.
const paths=[];
const load=T.TextureLoader.prototype.loadAsync;
T.TextureLoader.prototype.loadAsync=async url=>{
 assert(existsSync(new URL('../'+url,import.meta.url)),url);
 paths.push(url);return new T.Texture();
};
const close=(a,b)=>assert(Math.abs(a-b)<1e-10,[a,b]);
// Measured original community diffuse diameters in pixels (see eye-colors).
const communityDiameters={'amber':223.6,'blue-alt':223.9,'grey-alt':224.3,
 'hazel':224.3,'sea-breeze':226.7,'brown-alt':220.1,'sapphire-blue':222.3,
 'reptile':266.1,'cat-blue':296.9,'cat-brown':296.4,'cat-green':297.5,
 'cat-sapphire':296.9,'cat-yellow':297.0,'alien':238.7,'alien-2':231.7,'dragon':238.4};
const stockMean=238.84,baseZoom=24.2/(28.2*.88);
const targetMM=stockMean/512*24.2/baseZoom;
try{
 for(const [id] of eyePresets){
  const material=await eyeMaterial(id),map=material.map;
  assert(material.isMeshPhysicalMaterial);
  assert.equal(material.clearcoat,1);
  assert.equal(material.roughness,.26);
  assert.equal(material.ior,1.376);
  assert.equal(material.specularIntensity,1);
  assert.equal(map.colorSpace,T.SRGBColorSpace);
  assert.equal(map.anisotropy,4);
  assert.equal(map.wrapS,T.ClampToEdgeWrapping);
  assert.equal(map.wrapT,T.ClampToEdgeWrapping);
  map.updateMatrix();
  // Compensate the anatomically smaller globe so the previous corrected
  // physical iris diameter is maintained.
  const sourceDiameter=communityDiameters[id]??stockMean;
  const zoom=baseZoom*sourceDiameter/stockMean;
  for(const [u,v] of [[.5,.5],[.25,.5],[.75,.5],[.5,.25],[.5,.75]]){
   const uv=new T.Vector2(.5+(u-.5)/zoom,.5+(v-.5)/zoom);
   uv.applyMatrix3(map.matrix);
   close(uv.x,u);close(uv.y,v);
  }
  // Offset/repeat are exported directly by GLTFExporter.
  close(map.repeat.x,zoom);close(map.repeat.y,zoom);
  // Actual projected iris diameter: reference stock mean for all community eyes.
  close(sourceDiameter/512*24.2/map.repeat.x,targetMM);
  if(!Object.hasOwn(communityDiameters,id))close(map.repeat.x,baseZoom);
  close(map.offset.x,(1-zoom)/2);close(map.offset.y,map.offset.x);
  assert.deepEqual(map.center.toArray(),[0,0]);
  map.dispose();material.dispose();
 }
 assert.equal(paths.length,25);
 for(const id of Object.keys(communityDiameters)){
  assert(eyePresets.some(([preset])=>preset===id),id);
  assert(existsSync(new URL("../vendor/bundled/eyes/"+id+"-thumb.webp",import.meta.url)),id);
 }
 assert(paths.every((p,i)=>p.endsWith('/'+eyePresets[i][0]+'.webp')));
 const material=await eyeMaterial();assert(paths.at(-1).endsWith('/'+defaultEye+'.webp'));
 material.map.dispose();material.dispose();
 // Old saved hex colors keep their original procedural UVs.
 globalThis.document={createElement:()=>({getContext:()=>({
  createRadialGradient:()=>({addColorStop(){}}),fillRect(){},beginPath(){},arc(){},fill(){}
 })})};
 const legacy=await eyeMaterial('#123456');
 assert.deepEqual(legacy.map.repeat.toArray(),[1,1]);
 assert.deepEqual(legacy.map.offset.toArray(),[0,0]);
 assert.equal(legacy.clearcoat,1);
 legacy.map.dispose();legacy.dispose();
 console.log('Twenty-five eye presets: community iris diameters match stock mean; original UVs, unchanged gloss, clamped sclera and legacy colors verified.');
}finally{
 T.TextureLoader.prototype.loadAsync=load;delete globalThis.document;
}
