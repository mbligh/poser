// Shared, presentation-only tree. Every mesh appears exactly once; collection
// metadata is optional and never changes the underlying rig or transforms.
const objectName=o=>String(o.userData?.name||o.name||o.type||'Unnamed');
function collectionPath(object,root){
 for(let o=object;o;o=o.parent){
  let paths=o.userData?.poserCollectionPaths;
  if(typeof paths==='string')try{paths=JSON.parse(paths);}catch{paths=null;}
  if(Array.isArray(paths)){
   const valid=paths.filter(p=>Array.isArray(p)&&p.length&&p.every(n=>typeof n==='string'&&n.length));
   if(valid.length)return valid.slice().sort((a,b)=>b.length-a.length||JSON.stringify(a).localeCompare(JSON.stringify(b)))[0];
  }
  if(o===root)break;
 }
 return [];
}
export function buildMeshTree(root,records){
 const top={children:[],groups:new Map()},parents=new Set();
 for(const r of records)for(let p=(r.object||r.mesh).parent;p&&p!==root;p=p.parent)parents.add(p);
 function group(parent,key,name,type,object=null){
  if(!parent.groups.has(key)){
   const n={key:(parent.key||'')+'/'+encodeURIComponent(key),name,type,object,children:[],groups:new Map(),records:[],path:[parent.path,name].filter(Boolean).join(' / ')};
   parent.groups.set(key,n);parent.children.push(n);
  }
  return parent.groups.get(key);
 }
 for(const record of records){
  const o=record.object||record.mesh,ancestry=[],collections=collectionPath(o,root);
  for(let p=o.parent;p&&p!==root;p=p.parent)if(!p.isBone&&(!collections.length||p.isMesh||p.name||p.userData?.name))ancestry.unshift(p);
  let parent=top;
  for(const name of collections){
   parent=group(parent,'collection:'+name,name,'Collection');parent.records.push(record);
  }
  for(const p of ancestry){
   parent=group(parent,'object:'+p.id,objectName(p),'Group',p);parent.records.push(record);
  }
  // If a mesh itself parents other meshes, include its geometry in its group.
  if(o!==root&&parents.has(o)){
   parent=group(parent,'object:'+o.id,objectName(o),'Group',o);parent.records.push(record);
  }
  parent.children.push({key:'mesh:'+o.id,name:record.name,type:'Mesh',record,records:[record],children:[]});
 }
 return top.children;
}
export function filterMeshTree(nodes,term){
 if(!term)return nodes;
 return nodes.flatMap(n=>{
  if(n.name.toLowerCase().includes(term))return [n];
  const children=filterMeshTree(n.children,term);
  return children.length?[{...n,children}]:[];
 });
}
// Disclosure is separate from controls, so collapsed groups remain actionable.
export function renderMeshTree(container,nodes,{rowFor,expanded=new Set(),searching=false}){
 for(const n of nodes){
  const wrapper=document.createElement('div');wrapper.className='mesh-tree-node';
  const line=document.createElement('div');line.className='mesh-tree-line';
  if(!n.record){
   const toggle=document.createElement('button'),children=document.createElement('div');
   toggle.type='button';toggle.className='mesh-tree-toggle';children.className='mesh-tree-children';
   let open=searching||expanded.has(n.key);
   function sync(){toggle.textContent=open?'▾':'▸';toggle.setAttribute('aria-expanded',String(open));toggle.setAttribute('aria-label',(open?'Collapse ':'Expand ')+n.name);children.hidden=!open;}
   toggle.onclick=()=>{open=!open;if(open)expanded.add(n.key);else expanded.delete(n.key);sync();};
   sync();line.append(toggle,rowFor(n));wrapper.append(line,children);
   renderMeshTree(children,n.children,{rowFor,expanded,searching});
  }else{
   const spacer=document.createElement('span');spacer.className='mesh-tree-spacer';
   line.append(spacer,rowFor(n));wrapper.append(line);
  }
  container.append(wrapper);
 }
}
