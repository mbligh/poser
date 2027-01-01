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
  // A feature at texture coordinate c has a new mesh UV of
  // .5 + .88 * (c - .5), so its full diameter shrinks exactly 12%.
  for(const [u,v] of [[.5,.5],[.25,.5],[.75,.5],[.5,.25],[.5,.75]]){
   const uv=new T.Vector2(.5+.88*(u-.5),.5+.88*(v-.5));
   uv.applyMatrix3(map.matrix);
   close(uv.x,u);close(uv.y,v);
  }
  // Offset/repeat are exported directly by GLTFExporter.
  close(map.repeat.x,1/.88);close(map.repeat.y,1/.88);
  close(map.offset.x,(1-1/.88)/2);close(map.offset.y,map.offset.x);
  assert.deepEqual(map.center.toArray(),[0,0]);
  map.dispose();material.dispose();
 }
 assert.equal(paths.length,9);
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
 console.log('Nine stock eye presets: centered 12% iris reduction, unchanged gloss, clamped sclera; legacy color unchanged.');
}finally{
 T.TextureLoader.prototype.loadAsync=load;delete globalThis.document;
}
