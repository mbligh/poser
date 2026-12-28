const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');

// A four-vertex tetrahedron, with one joint and no uncompressed POSITION
// fallback. POSITION bytes were encoded with meshoptimizer 0.18.1 using
// encodeVertexBuffer(Uint8Array view of Float32Array([-1,-1,-1,1,-1,-1,0,1,-1,0,0,1]),4,12).
function compressedFixture(){
 const encoded=Buffer.from('oAAAAQwAAAD/ATwAAAD/fQAAAQMAAAD/AQ8AAAD/fQAAAAEDAAAA/wAAAAAAAAAAAAAAAAAAAAAAAAAAAACAvwAAgL8AAIC/','base64');
 const bin=Buffer.alloc(Math.ceil(encoded.length/4)*4+16+64+24);
 encoded.copy(bin);
 const offset=Math.ceil(encoded.length/4)*4;
 for(let i=0;i<4;i++)bin.writeFloatLE(1,offset+16+i*16);
 [0,2,1,0,1,3,1,2,3,2,0,3].forEach((n,i)=>bin.writeUInt16LE(n,offset+80+i*2));
 const ext='EXT_meshopt_compression',json={
  asset:{version:'2.0'},extensionsUsed:[ext],extensionsRequired:[ext],
  scene:0,scenes:[{nodes:[0,1]}],nodes:[{mesh:0,skin:0},{name:'Test joint'}],
  skins:[{joints:[1]}],
  meshes:[{primitives:[{attributes:{POSITION:0,JOINTS_0:1,WEIGHTS_0:2},indices:3}]}],
  buffers:[{byteLength:bin.length},{byteLength:48,extensions:{[ext]:{fallback:true}}}],
  bufferViews:[
   {buffer:1,byteLength:48,byteStride:12,extensions:{[ext]:{buffer:0,byteLength:encoded.length,byteStride:12,count:4,mode:'ATTRIBUTES',filter:'NONE'}}},
   {buffer:0,byteOffset:offset,byteLength:16},
   {buffer:0,byteOffset:offset+16,byteLength:64},
   {buffer:0,byteOffset:offset+80,byteLength:24}
  ],
  accessors:[
   {bufferView:0,componentType:5126,count:4,type:'VEC3',min:[-1,-1,-1],max:[1,1,1]},
   {bufferView:1,componentType:5121,count:4,type:'VEC4'},
   {bufferView:2,componentType:5126,count:4,type:'VEC4'},
   {bufferView:3,componentType:5123,count:12,type:'SCALAR'}
  ]
 };
 const raw=Buffer.from(JSON.stringify(json)),padded=Buffer.alloc(Math.ceil(raw.length/4)*4,32);raw.copy(padded);
 const header=Buffer.alloc(12),jsonHeader=Buffer.alloc(8),binHeader=Buffer.alloc(8);
 header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(28+padded.length+bin.length,8);
 jsonHeader.writeUInt32LE(padded.length);jsonHeader.write('JSON',4);
 binHeader.writeUInt32LE(bin.length);binHeader.writeUInt32LE(0x004e4942,4);
 return Buffer.concat([header,jsonHeader,padded,binHeader,bin]);
}

(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:850}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.error(m.text());}});
  page.setDefaultTimeout(30000);
  const download=async id=>{const d=page.waitForEvent('download');await page.click(id);return fs.readFileSync(await(await d).path());};
  const save=async()=>JSON.parse(await download('#save'));
  const status=async s=>page.waitForFunction(s=>document.querySelector('#status').textContent.includes(s),s);
  const file=(name,buffer)=>({name,buffer,mimeType:'application/octet-stream'});
  const inputs=[{name:'meshopt-test.glb',buffer:compressedFixture(),triangles:4},...process.argv.slice(2).map(p=>({name:path.basename(p),buffer:fs.readFileSync(p)}))];
  for(const {name,buffer,triangles} of inputs){
   await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
   await status('pose controls'); // normal uncompressed MakeHuman still opens
   await page.uncheck('#repair');await page.uncheck('#base');await page.selectOption('#quality','0');
   await page.setInputFiles('#glb-file',file(name,buffer));
   await page.waitForFunction(()=>document.querySelector('#figure-name').textContent==='Imported GLB');
   await status('pose controls');
   const saved=await save();assert.equal(saved.kind,'glb');assert(Object.keys(saved.pose).length>0);
   assert.deepEqual(Buffer.from(saved.glb,'base64'),buffer);
   const stl=await download('#export'),count=stl.readUInt32LE(80);
   assert(count>0);if(triangles)assert.equal(count,triangles);
   assert.equal(stl.length,84+count*50);
   for(let t=0;t<count;t++)for(let v=0;v<9;v++)assert(Number.isFinite(stl.readFloatLE(84+t*50+12+4*v)));
   await page.setInputFiles('#project-file',file('meshopt-project.json',Buffer.from(JSON.stringify(saved))));
   await status('Project loaded');assert.equal((await download('#export')).length,stl.length);
   await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');await status('pose controls');
   await page.click('[data-slot="Head"]');
   await page.setInputFiles('#stl-file',file(name,buffer));
   await page.getByRole('button',{name:name+' · Head',exact:true}).waitFor();
   const rigid=(await save()).accessories[0];assert.equal(rigid.name,name);
   assert.equal(Buffer.from(rigid.data,'base64').readUInt32LE(80),count);
   await page.getByRole('button',{name:'Remove item',exact:true}).click();
   await page.setInputFiles('#head-file',file(name,buffer));
   await page.getByRole('button',{name:name+' · Replacement head',exact:true}).waitFor();
   const head=(await save()).accessories[0];assert.equal(head.replacement,'Head');
   assert.equal(Buffer.from(head.data,'base64').readUInt32LE(80),count);
   console.log(name+': character, project reload, STL export, rigid equipment and replacement head passed ('+count+' triangles)');
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
