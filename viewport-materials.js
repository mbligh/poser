// Temporary render-only material variants. Never change a source texture or
// assign a diagnostic material to the editable model outside a render pass.
import * as T from 'three';

export function createViewportMaterials(){
 const cache=new Map();
 const normalKeys=['normalMap','clearcoatNormalMap'];
 function clear(){
  for(const {material} of cache.values())material.dispose();
  cache.clear();
 }
 function variant(source,options,used){
  const unlit=!options.lighting&&source.color?.isColor;
  const noNormal=!options.normalMaps&&normalKeys.some(key=>source[key]);
  const noBump=!options.bumpMaps&&source.bumpMap;
  if(!unlit&&!noNormal&&!noBump)return source;
  const mode=unlit?'unlit':String(!!noNormal)+String(!!noBump);
  let entry=cache.get(source);
  if(entry?.mode!==mode||entry.version!==source.version){
   entry?.material.dispose();
   entry={mode,version:source.version,material:unlit?new T.MeshBasicMaterial():source.clone()};
   cache.set(source,entry);
  }
  used.add(source);
  const material=entry.material;
  if(unlit){
   // Preserve coverage, tint, vertex colours, and depth/blending behaviour,
   // but omit lighting, AO, emissive, specular, environment and normal maps.
   T.Material.prototype.copy.call(material,source);
   material.color.copy(source.color);
   material.map=source.map||null;
   material.alphaMap=source.alphaMap||null;
   material.wireframe=!!source.wireframe;
   material.fog=false;
   material.toneMapped=false;
  }else{
   // Scalar edits (e.g. the imported material editor) need not bump the
   // source version. Refresh them while keeping the compiled variant.
   material.copy(source);
   if(noNormal)for(const key of normalKeys)if(key in material)material[key]=null;
   if(noBump)material.bumpMap=null;
  }
  return material;
 }
 function render(roots,options,draw){
  if(options.lighting&&options.normalMaps&&options.bumpMaps){clear();return draw();}
  const swaps=[],used=new Set();
  // Shared materials need only be copied once per frame.
  const frame=new Map();
  const resolve=m=>{
   if(!m)return m;
   if(!frame.has(m))frame.set(m,variant(m,options,used));
   return frame.get(m);
  };
  try{
   for(const root of roots)root?.traverseVisible(mesh=>{
    if(!mesh.isMesh||!mesh.material)return;
    const original=mesh.material;
    const active=Array.isArray(original)?original.map(resolve):resolve(original);
    if(Array.isArray(original)?active.some((m,i)=>m!==original[i]):active!==original){
     swaps.push([mesh,original]);mesh.material=active;
    }
   });
   return draw();
  }finally{
   for(const [mesh,original] of swaps)mesh.material=original;
   for(const [source,{material}] of cache)if(!used.has(source)){material.dispose();cache.delete(source);}
  }
 }
 return {render,clear};
}
