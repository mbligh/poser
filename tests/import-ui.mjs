import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {setupBlenderImport} from '../blender-import.js';

const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
for(const [id,value] of [['blender-triangles','100000'],['blender-textures','1024']]){
 const select=html.match(new RegExp('<select id="'+id+'">([^]*?)</select>'))[1];
 assert.match(select,new RegExp('<option value="'+value+'" selected>'));
}
for(const id of ['blender-bake-morphs','blender-discard-morph-normals'])
 assert.match(html,new RegExp('id="'+id+'" checked'));

const nodes=new Map();
function element(id){
 if(!nodes.has(id))nodes.set(id,{
  disabled:false,hidden:true,checked:false,value:'',options:[],
  replaceChildren(...options){this.options=options;this.value=options[0]?.value||'';},
  showModal(){},close(){},addEventListener(){},focus(){}
 });
 return nodes.get(id);
}
globalThis.document={getElementById:element};
globalThis.Option=class {constructor(label,value){Object.assign(this,{label,value});}};
globalThis.requestAnimationFrame=fn=>fn();
element('blender-triangles').value='100000';
element('blender-textures').value='1024';
element('blender-bake-morphs').checked=element('blender-discard-morph-normals').checked=true;
let numConversions=0,loads=0,failLoad=false;
const meta={glbBytes:12,triangles:100};
const hdr=new TextEncoder().encode(JSON.stringify(meta));
const bytes=new Uint8Array(4+hdr.length+12);
new DataView(bytes.buffer).setUint32(0,hdr.length);
bytes.set(hdr,4);
new DataView(bytes.buffer).setUint32(4+hdr.length,0x46546c67,true);
globalThis.fetch=async (url,options)=>{
 if(url==='/api/blender')return Response.json({available:true,dazAvailable:true,packages:[{id:'blend',files:['figure.blend']},{id:'daz',files:['figure.duf']}]});
 assert.equal(url,'/api/blender/convert');numConversions++;
 const settings=JSON.parse(options.body);
 assert.equal(settings.targetTriangles,100000);
 assert.equal(settings.bakeMorphs,true);
 assert.equal(settings.discardMorphNormals,true);
 return settings.reportOnly?Response.json(meta):new Response(bytes);
};
setupBlenderImport(async()=>{loads++;if(failLoad)throw Error('test failed load');});
const convert=element('blender-convert'),analyze=element('blender-analyze'),pkg=element('blender-packages');
element('import-blender').onclick();
await new Promise(resolve=>setImmediate(resolve));
pkg.value='blend';pkg.onchange();
assert.equal(convert.disabled,false);
await analyze.onclick();
assert.equal(convert.disabled,false);assert.equal(loads,0);
failLoad=true;
const log=console.error;console.error=()=>{};
try{await convert.onclick();}finally{console.error=log;}
assert.equal(convert.disabled,false);
failLoad=false;
await convert.onclick();
assert.equal(convert.disabled,true);assert.equal(convert.textContent,'Imported');
assert.equal(loads,2);
await convert.onclick();assert.equal(numConversions,3);
element('blender-textures').value='2048';element('blender-textures').onchange();
assert.equal(convert.disabled,false);assert.equal(convert.textContent,'Convert and import');
await convert.onclick();assert.equal(convert.disabled,true);
pkg.value='daz';pkg.onchange();
assert.equal(convert.disabled,false);await convert.onclick();
assert.equal(convert.disabled,true);assert.match(element('blender-status').textContent,/Imported DAZ figure/);
element('import-blender').onclick();
await new Promise(resolve=>setImmediate(resolve));
assert.equal(convert.disabled,false);

// Exercise the real pointerdown handler with a hidden marker toggle. No
// raycasting or event cancellation should occur; OrbitControls owns the gesture.
const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const handler=app.match(/canvas\.addEventListener\('pointerdown',e=>\{[^]*?\n\},true\);/)[0];
let pointerdown, picks=0;
const sandbox={canvas:{addEventListener(type,fn){pointerdown=fn;}},
 $:()=>({checked:false}),loading:false,model:{},extraction:false,detailPreview:false,previewPending:false,drag:null,
 pickGrab(){picks++;return null;}};
vm.runInNewContext(handler,sandbox);
const event={button:0,altKey:false,preventDefault(){assert.fail('prevented orbit');},stopImmediatePropagation(){assert.fail('blocked orbit');}};
pointerdown(event);assert.equal(picks,0);
sandbox.$=()=>({checked:true});pointerdown(event);assert.equal(picks,1);
console.log('Import defaults, successful completion lock, retry, setting/source reset, and hidden-handle orbit passed.');
