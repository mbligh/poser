// Exercise the decision panel with the real streamed response and UI workflow
// without requiring WebGL. The test uses a small GLB and a large triangle count.
import assert from 'node:assert/strict';
import {resolveObjectURL} from 'node:buffer';
import {setupBlenderImport,conversionDiagnostics} from '../blender-import.js';

const MiB=1024**2;
const diagnostics=conversionDiagnostics({triangles:234892,beforeTriangles:266674,afterTriangles:234892,
 imageBytes:320*MiB,imageCount:63,resizedTextures:63,protectedMorphTriangles:200000,morphData:{position:{bytes:100*MiB},normal:{bytes:30*MiB}}},
 351.1*MiB,{file:'figure.blend',targetTriangles:100000,maxTextureSize:2048,bakeMorphs:false},3000);
assert.match(diagnostics.report,/351.1 MiB/);
assert.match(diagnostics.report,/320.0 MiB · other GLB data: 31.1 MiB/);
assert.match(diagnostics.report,/above requested budget/);
assert.match(diagnostics.report,/200,000 shape-key/);
assert.match(diagnostics.report,/position 100.0 MiB · normal 30.0 MiB/);
assert.deepEqual(diagnostics.reasons,['GLB exceeds 256 MiB']);

class Element {
 constructor(){this.textContent='';this.value='';this.options=[];this.hidden=true;}
 replaceChildren(...children){this.options=children;this.value=children[0]?.value??'';}
 addEventListener(){}
 focus(){}
 showModal(){this.hidden=false;}
 close(){this.hidden=true;}
}
const elements=new Map();
const $=id=>{
 if(!elements.has(id))elements.set(id,new Element());
 return elements.get(id);
};
globalThis.document={getElementById:$};
globalThis.Option=class {constructor(label,value){this.label=label;this.value=value;}};
globalThis.requestAnimationFrame=fn=>setTimeout(fn,0);
let cancelled=0,loaded=0,dazAvailable=false;
const glb=new Uint8Array(128);
new DataView(glb.buffer).setUint32(0,0x46546c67,true);
const materialDiagnostics={blenderVersion:'4.3.2',sourceCount:1,exportCount:1,source:[{name:'Skin',meshCount:1,meshes:['Face'],principled:[{node:'Principled BSDF',directSurface:true,inputs:{specularLevel:{socket:'Specular IOR Level',linked:false,default:.75}}}]}],exported:[{name:'Skin',index:0,specularFactor:1,specularFactorExplicit:false,specularColorFactor:[1.5,1.5,1.5],specularColorFactorExplicit:true,specularExtension:true,roughness:.5,metallic:0,ior:1.5,alphaMode:'OPAQUE',baseColor:[1,1,1,1],textures:{}}]};
materialDiagnostics.source[0].shaderTree='g1';
materialDiagnostics.source[0].surface=[{node:'Dual lobe',type:'GROUP'}];
materialDiagnostics.shaderGraphs={trees:[{id:'g1',name:'Material',nodeCount:1,linkCount:0,nodes:[{name:'Dual lobe',type:'GROUP',groupName:'DAZ Dual Lobe PBR',groupTree:'g2',inputs:[{name:'Roughness',enabled:true,default:.4,linked:false}]}],links:[]},{id:'g2',name:'DAZ Dual Lobe PBR',nodeCount:0,linkCount:0,nodes:[],links:[]}],truncated:false};
const meta={materialTranslationEnabled:true,materialTranslations:[{name:"Skin",layers:["dual-lobe roughness and reflection"],fields:{Roughness:{image:"Poser Skin Roughness",range:[.2,.8]}},notes:["Approximation"]}],materialDiagnostics,glbBytes:glb.length,triangles:1600000,imageCount:4,imageBytes:64,warnings:['Shape keys protected']};
const header=new TextEncoder().encode(JSON.stringify(meta));
const wire=new Uint8Array(4+header.length+glb.length);
new DataView(wire.buffer).setUint32(0,header.length);
wire.set(header,4);wire.set(glb,4+header.length);
globalThis.fetch=async(url,options)=>{
 if(url==='/api/blender')return Response.json({available:true,dazAvailable,packages:[{id:'model',files:['figure.blend']},{id:'daz',files:['figure.duf']}]});
 if(url!=='/api/blender/convert')throw Error('Unexpected fetch: '+url);
 const settings=JSON.parse(options.body);
 if(settings.reportOnly){
  assert.equal(settings.targetTriangles,0);
  assert.equal(settings.bakeMorphs,true);
  assert.equal(settings.discardMorphNormals,true);
  assert.equal(settings.translateDazMaterials,true);
  assert.equal(settings.eyeTintRetention,75);
  const skin={meshCount:31,armatureCount:1,boundMeshes:20,enabledMeshes:20,weightedMeshes:20,weightedVertices:1000,details:[],armatures:[{name:"Rig",bones:554,deformBones:200,weightedBones:150}]};
  return Response.json({...meta,skinBefore:skin,skinAfter:skin,skinExport:{skins:1,skinnedNodes:20,skinnedMeshes:20,joints:554,weightedPrimitives:20,attributeVertices:2000}});
 }
 let offset=0;
 return new Response(new ReadableStream({
  pull(controller){
   if(offset===wire.length){controller.close();return;}
   const end=Math.min(wire.length,offset+3);controller.enqueue(wire.subarray(offset,end));offset=end;
  },
  cancel(){cancelled++;}
 }));
};
setupBlenderImport(async data=>{assert.deepEqual(new Uint8Array(data),glb);loaded++;});
$('import-blender').onclick();
await new Promise(resolve=>setTimeout(resolve,0));
$('blender-packages').value='model';$('blender-packages').onchange();
$('blender-triangles').value='100000';$('blender-textures').value='1024';
const waitDecision=async()=>{
 for(let i=0;i<100;i++){
  if(!$('blender-decision').hidden)return;
  await new Promise(resolve=>setTimeout(resolve,1));
 }
 throw Error('Inline decision did not appear');
};
let job=$('blender-convert').onclick();
await waitDecision();
assert.match($('blender-decision-message').textContent,/1,500,000/);
assert.match($('blender-report').textContent,/1,600,000/);
assert.equal($('blender-warnings').textContent,'Shape keys protected');
assert.match($('blender-report').textContent,/Specular IOR Level: value 0.75/);
assert.match($('blender-report').textContent,/Specular factor: 1 \(implicit default\) · linear specular colour: \[1.5, 1.5, 1.5\]/);
assert.equal($('blender-download-report').hidden,false);
assert.equal(loaded,0);
const previous=$('blender-report').textContent;
$('blender-decline').onclick();
await job;
assert.equal(cancelled,1);
assert.equal(loaded,0);
assert.equal($('blender-report').textContent,previous);
assert.match($('blender-status').textContent,/cancelled/);
assert.equal($('blender-decision').hidden,true);
job=$('blender-convert').onclick();
await waitDecision();
$('blender-continue').onclick();
await job;
assert.equal(loaded,1);
assert.match($('blender-status').textContent,/Imported/);
assert.match($('blender-report').textContent,/1,600,000/);
$('blender-bake-morphs').checked=true;
$('blender-discard-morph-normals').checked=true;
$('blender-eye-tint').value='75';
$('blender-triangles').value='0';$('blender-triangles').onchange();
assert.equal($('blender-bake-morphs').checked,true);
assert.equal($('blender-bake-morphs').disabled,false);
await $('blender-analyze').onclick();
assert.equal(loaded,1,'analysis must not call the GLB loader');
assert.match($('blender-status').textContent,/Analysis complete/);
assert.match($('blender-report').textContent,/Material diagnostics/);
assert.match($('blender-report').textContent,/DAZ shader conversion: 1 adapted/);
assert.match($('blender-report').textContent,/Poser Skin Roughness/);
assert.match($('blender-report').textContent,/Captured 2 shader trees/);
assert.match($('blender-report').textContent,/DAZ Dual Lobe PBR → g2/);
assert.match($('blender-report').textContent,/Roughness: 0.4/);
assert.equal($('blender-download-report').hidden,false);
assert.match($('blender-report').textContent,/original detail · 1,024 px textures · bake shape keys/);
assert.match($('blender-report').textContent,/discard morph normals/);
assert.match($('blender-report').textContent,/Source Blender: 31 visible meshes/);
assert.match($('blender-report').textContent,/Source rig Rig: 554 bones · 200 deform-enabled · 150 with positive mesh weights/);
assert.match($('blender-report').textContent,/After optimization: 31 visible meshes/);
assert.match($('blender-report').textContent,/Exported GLB: 1 skins · 20 skinned nodes/);
let link;
document.createElement=tag=>{assert.equal(tag,'a');return {click(){link=this;}};};
$('blender-download-report').onclick();
assert.equal(link.download,'poser-conversion-report.json');
const saved=JSON.parse(await resolveObjectURL(link.href).text());
assert.equal(saved.settings.file,'figure.blend');
assert.deepEqual(saved.metadata.materialDiagnostics,materialDiagnostics);
$('blender-packages').value='daz';$('blender-packages').onchange();
assert.match($('blender-status').textContent,/install-daz/);
$('blender-packages').value='model';$('blender-packages').onchange();
assert.doesNotMatch($('blender-status').textContent,/install-daz/);
dazAvailable=true;
$('blender-packages').value='daz';
$('import-blender').onclick();
await new Promise(resolve=>setTimeout(resolve,0));
assert.match($('blender-status').textContent,/~\/\.poser\/daz/);
await $('blender-analyze').onclick();
assert.match($('blender-report').textContent,/figure\.duf/);
assert.equal(loaded,1);
console.log('Inline decision, report preservation, cancellation, explicit load, independent baking and analysis-only verified.');
