const choosePose=require('./choose-pose.cjs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:850}});
  const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e);});
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
  await page.locator('#topology-select').waitFor({timeout:30000});
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('pose controls'));
  await page.uncheck('#repair');await page.uncheck('#base');await page.selectOption('#quality','0');
  async function download(selector){
   const result=page.waitForEvent('download',{timeout:60000});await page.click(selector);
   return fs.readFileSync(await (await result).path());
  }
  async function stl(){
   const f=await download('#export'),n=f.readUInt32LE(80);assert.equal(f.length,84+50*n);
   let lo=Infinity,hi=-Infinity;
   for(let i=0;i<n;i++)for(let k=0;k<9;k++){
    const x=f.readFloatLE(96+i*50+k*4);assert(Number.isFinite(x));
    if(k%3===2){lo=Math.min(lo,x);hi=Math.max(hi,x);}
   }
   assert(Math.abs(lo)<.001);assert(hi>25&&hi<40,hi);
   return {n,f};
  }
  async function select(id){
   const name=await page.locator('#topology-select option').evaluateAll((opts,id)=>opts.find(o=>o.value===id).textContent,id);
   await page.selectOption('#topology-select',id);
   await page.waitForFunction(name=>document.querySelector('#status').textContent==='Topology: '+name,name,{timeout:30000});
  }
  assert.equal(await page.inputValue('#topology-select'),'hm08_detailed');
  assert.equal(await page.inputValue('#shape-muscle-layer'),'100');
  assert.equal(JSON.parse(await download('#save')).muscleLayer,100);
  const dense=await stl();
  assert.equal(dense.n,59732);
  await select('');
  const original=await stl();
  for(const layer of [undefined,0,57]){
   const record={version:1,kind:'makehuman',topology:'',muscleLayer:layer};
   await page.locator('#project-file').setInputFiles({name:'original.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(record))});
   await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
   assert.equal(await page.inputValue('#topology-select'),'');
   assert.equal(await page.inputValue('#shape-muscle-layer'),String(layer??0));
  }
  await page.uncheck('#repair');await page.uncheck('#base');await page.selectOption('#quality','0');
  await select('hm08_detailed');
  await page.locator('#shape-muscle').fill('100');
  await page.locator('#shape-abs').fill('100');
  const defined=await stl();assert.equal(defined.n,dense.n);assert(!defined.f.equals(dense.f));
  const project=JSON.parse(await download('#save'));assert.equal(project.topology,'hm08_detailed');
  await page.locator('#project-file').setInputFiles({name:'detailed.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  assert.equal(await page.inputValue('#topology-select'),'hm08_detailed');
  const restoredDense=await stl();assert.equal(restoredDense.n,defined.n);
  let denseDelta=0;for(let i=0;i<defined.n;i++)for(let k=0;k<9;k++)denseDelta=Math.max(denseDelta,Math.abs(defined.f.readFloatLE(96+i*50+k*4)-restoredDense.f.readFloatLE(96+i*50+k*4)));
  assert(denseDelta<.001);
  // Restore neutral settings for the existing proxy tests.
  await page.selectOption('#shape-preset','Human');
  console.log('Detailed HM08 live shaping and project round trip passed');
  for(const [id,quads] of Object.entries({female1605:1584,female_generic:13866,female_muscle_13442:13512,male1591:1570,male_generic:13650,male_muscle_13290:13288,proxy741:730})){
   await select(id);const model=await stl();
   const eyes=model.n-quads*2;assert(eyes>0&&eyes<1000,eyes);
   console.log(id,model.n,'triangles');
  }
  await select('');assert.equal((await stl()).n,original.n);
  await select('proxy741');const neutral=await stl();
  await choosePose(page,'standing01');const posed=await stl();assert(!posed.f.equals(neutral.f));
  await page.locator('#shape-gender').fill('100');const morphed=await stl();assert(!morphed.f.equals(posed.f));
  const record=JSON.parse(await download('#save'));assert.equal(record.topology,'proxy741');assert.equal(record.shape.gender,100);
  await select('male_generic');const after=JSON.parse(await download('#save'));assert.deepEqual(after.pose,record.pose);
  await page.locator('#project-file').setInputFiles({name:'topology.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(record))});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  assert.equal(await page.inputValue('#topology-select'),'proxy741');
  const restored=await stl();assert.equal(restored.n,morphed.n);
  let maxDelta=0;for(let i=0;i<restored.n;i++)for(let k=0;k<9;k++)maxDelta=Math.max(maxDelta,Math.abs(restored.f.readFloatLE(96+i*50+k*4)-morphed.f.readFloatLE(96+i*50+k*4)));
  assert(maxDelta<.001,'Reloaded geometry changed by '+maxDelta+' mm');console.log('Project reloaded, max delta',maxDelta);
  const glb=await download('#export-glb'),json=JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)).toString());
  assert.equal(json.meshes.length,1);assert(json.nodes.some(n=>n.name?.includes('Proxy741')));
  assert.equal(json.meshes[0].primitives.reduce((n,p)=>n+json.accessors[p.indices].count/3,0),neutral.n);
  await page.selectOption('#quality','1');assert.equal((await stl()).n,neutral.n*4);
  await page.selectOption('#quality','0');
  await page.click('[data-cut="Trousers"]');
  const equipped=await stl();assert(equipped.n>neutral.n);
  await select('female_generic');assert((await stl()).n>28012);
  await page.click('[data-slot="Head"]');
  const obj='v -1 -1 -1\nv 1 -1 -1\nv 0 1 -1\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4';
  await page.setInputFiles('#head-file',{name:'test.obj',mimeType:'application/octet-stream',buffer:Buffer.from(obj)});
  await page.waitForFunction(()=>document.querySelector('#topology-note').textContent.includes('temporarily'));
  await select('proxy741');assert((await page.textContent('#topology-note')).includes('temporarily'));
  await page.getByRole('button',{name:'Remove item'}).click();assert.equal(await page.textContent('#topology-note'),'');
  assert.equal((await stl()).n,equipped.n);
  assert.deepEqual(errors,[]);
  console.log('All topologies, morphs, pose, project persistence, GLB, subdivision, equipment and replacement-head fallback passed.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
