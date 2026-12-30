// GLTFLoader exposes morph weights on each primitive. Keep the original GLB
// immutable; controls address targets by deterministic scene traversal/index.
// Names are presentation and a conservative cross-primitive linking hint.
const genericName=name=>!name||/^(?:\d+|basis|(?:key|shape|target|morph)[\s_.-]*\d*)$/i.test(name);
const words=name=>name.replace(/([A-Z]+)([A-Z][a-z])/g,'$1 $2').replace(/([a-z0-9])([A-Z])/g,'$1 $2').replace(/[_-]+/g,' ').trim();
export function morphSection(name){
 const s=words(name).toLowerCase();
 if(/(?:^|[^a-z])(?:jcm|pjcm|erc|corrective|pose|flexion)(?:$|[^a-z])|joint correct/.test(s))return 'Pose correctives';
 if(/expression|smile|frown|blink|viseme|squint|phoneme|laugh|brow raise/.test(s))return 'Expressions';
 if(/muscl|muscul|body ?build|body ?type|weight|body ?fat|gender|feminine|masculine|height|stature|\bage\b|fitness|athletic|\bfbm\b/.test(s))return 'General';
 if(/head|face|nose|eye|ear|jaw|chin|cheek|lip|mouth|brow|teeth|tongue|forehead/.test(s))return 'Head and face';
 if(/torso|chest|breast|pectoral|rib|waist|abdomen|belly|stomach|back|spine|hip|pelvis|glute|buttock/.test(s))return 'Torso';
 if(/arm|shoulder|elbow|wrist|hand|finger|thumb|bicep|tricep|deltoid/.test(s))return 'Arms and hands';
 if(/leg|thigh|knee|calf|ankle|foot|feet|toe|quadricep|hamstring/.test(s))return 'Legs and feet';
 return 'Additional morphs';
}
export const morphSections=['General','Torso','Arms and hands','Legs and feet','Head and face','Expressions','Pose correctives','Additional morphs'];
export function createImportedShapes(root){
 const fields=[],byId=new Map(),linked=new Map();
 let meshIndex=0;
 root?.traverse(mesh=>{
  if(!mesh.isMesh)return;
  const ordinal=meshIndex++,weights=mesh.morphTargetInfluences,positions=mesh.geometry?.morphAttributes?.position;
  if(!Array.isArray(weights)||!positions?.length)return;
  const names=new Map();
  for(const [name,index] of Object.entries(mesh.morphTargetDictionary||{})){
   if(Number.isInteger(index)&&index>=0&&index<weights.length)names.set(index,name);
  }
  for(let i=0;i<Math.min(weights.length,positions.length);i++){
   if(!Number.isFinite(weights[i])||positions[i].count!==mesh.geometry.attributes.position?.count)continue;
   const name=names.get(i)||'',baseline=weights[i],id=ordinal+':'+i;
   // No name guessing or normalization for linking. Different defaults
   // remain independently editable, as do anonymous/generic Blender keys.
   const key=genericName(name)?null:JSON.stringify([name,baseline]);
   let field=key===null?null:linked.get(key);
   if(field?.targets.some(t=>t.mesh===mesh))field=null;
   if(!field){
    field={id,name,label:genericName(name)?(name||'Morph '+(i+1)):words(name),baseline,value:baseline,
     min:Math.min(0,Math.floor(baseline*100)/100),max:Math.max(1,Math.ceil(baseline*100)/100),
     section:morphSection(name),targets:[]};
    fields.push(field);byId.set(id,field);
    if(key!==null&&!linked.has(key))linked.set(key,field);
   }
   field.targets.push({mesh,index:i,ordinal});
  }
 });
 const labelCounts=new Map();
 for(const f of fields)labelCounts.set(f.label,(labelCounts.get(f.label)||0)+1);
 for(const f of fields){
  const t=f.targets[0];f.meshNames=[...new Set(f.targets.map(t=>t.mesh.name||'Mesh '+(t.ordinal+1)))];
  if(labelCounts.get(f.label)>1||genericName(f.name))f.label+=' · '+(t.mesh.name||'Mesh')+' #'+(t.ordinal+1)+' ('+(t.index+1)+')';
 }
 function set(id,value){
  const f=byId.get(id);
  if(!f||!Number.isFinite(value))return false;
  f.value=Math.max(f.min,Math.min(f.max,value));
  for(const {mesh,index} of f.targets){
   mesh.morphTargetInfluences[index]=f.value;
   // SkinnedMesh caches posed bounds for raycasting. Recalculate on demand.
   if(mesh.isSkinnedMesh){mesh.boundingBox=null;mesh.boundingSphere=null;}
  }
  return true;
 }
 function reset(){for(const f of fields)set(f.id,f.baseline);}
 function snapshot(){return fields.filter(f=>f.value!==f.baseline).map(f=>({id:f.id,value:f.value}));}
 function restore(record){
  reset();
  if(Array.isArray(record))for(const entry of record)if(entry&&typeof entry.id==='string')set(entry.id,entry.value);
 }
 return {fields,set,reset,snapshot,restore};
}
