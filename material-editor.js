// Imported material overrides are keyed by deterministic first traversal order,
// not material names (which may be duplicated) or random Three.js UUIDs.
const scalarFields=['roughness','metalness','specularIntensity'];
const bounded=v=>typeof v==='number'&&Number.isFinite(v);
export function createImportedMaterialEditor(){
 const records=[],byMaterial=new Map();
 function add(material,detail){
  if(!Number.isFinite(material?.roughness))return;
  let record=byMaterial.get(material);
  if(!record){
   const original=Object.fromEntries(scalarFields.filter(k=>bounded(material[k])).map(k=>[k,material[k]]));
   record={id:records.length,material,original,roughnessMap:material.roughnessMap||null,targets:new Set([material]),overrides:{}};
   byMaterial.set(material,record);records.push(record);
  }
  if(detail)record.targets.add(detail);
  return record;
 }
 function apply(record){
  for(const material of record.targets){
   for(const [key,value] of Object.entries(record.original))material[key]=record.overrides[key]??value;
   const map=record.overrides.useRoughnessMap===false?null:record.roughnessMap;
   if(material.roughnessMap!==map){material.roughnessMap=map;material.needsUpdate=true;}
  }
 }
 function set(record,key,value){
  if(!record||records[record.id]!==record)return;
  if(Object.hasOwn(record.original,key)&&bounded(value)){
   value=Math.max(0,Math.min(1,value));
   if(value===record.original[key])delete record.overrides[key];else record.overrides[key]=value;
  }else if(key==='useRoughnessMap'&&record.roughnessMap&&typeof value==='boolean'){
   if(value)delete record.overrides[key];else record.overrides[key]=false;
  }else return;
  apply(record);
 }
 function reset(record){
  if(!record||records[record.id]!==record)return;
  record.overrides={};apply(record);
 }
 return {
  add,recordFor:material=>byMaterial.get(material),set,reset,
  // Keep the original map even when disabled for reset and disposal.
  originalTextures:()=>records.map(r=>r.roughnessMap).filter(Boolean),
  snapshot:()=>records.filter(r=>Object.keys(r.overrides).length).map(r=>({id:r.id,...r.overrides})),
  restore(data){
   for(const r of records)reset(r);
   if(!Array.isArray(data))return;
   for(const item of data){
    if(!item||!Number.isInteger(item.id)||!records[item.id])continue;
    for(const key of [...scalarFields,'useRoughnessMap'])set(records[item.id],key,item[key]);
   }
  }
 };
}
