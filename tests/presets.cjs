const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const choosePose=require('./choose-pose.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(/\/app\.js(?:\?.*)?$/,async route=>{
   const response=await route.fetch();
   await route.fulfill({response,body:await response.text()+`
    window.inspectPose=()=>({
     kind, values:Object.fromEntries(joints.map(j=>[j.id,j.values.slice()])),
     limits:joints.every(j=>j.values.every((v,i)=>Number.isFinite(v)&&v>=angleRange(j,i)[0]-1e-6&&v<=angleRange(j,i)[1]+1e-6)),
     points:Object.fromEntries(joints.map(j=>[j.id,j.target.getWorldPosition(new T.Vector3()).toArray()])),
     shape:bodyRig?.values, details:bodyRig?.detailValues, items:accessories.map(a=>a.name),
     quaternions:joints.map(j=>j.object.quaternion.toArray())
    });`});
  });
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('pose controls'));
  const state=()=>page.evaluate(()=>window.inspectPose());
  const press=async name=>{
   await choosePose(page,name);
   const s=await state();
   assert(s.limits,name+' respects limits');
   assert(s.quaternions.flat().every(Number.isFinite));
   return s;
  };
  const neutral=await state();
  assert.equal(neutral.kind,'makehuman');
  await page.uncheck('#markers');await page.uncheck('#base');
  const ready=await press('standing01'),stride=await press('run01'),wave=await press('fight02');
  assert.notDeepEqual(ready.values,neutral.values);
  assert.notDeepEqual(stride.values,ready.values);
  assert.notDeepEqual(wave.values,stride.values);
  for(const name of ['standing01','run01','fight02']){await press(name);if(process.env.SCREENSHOT)await page.screenshot({path:process.env.SCREENSHOT+'-'+name+'.png'});}
  assert.deepEqual((await press('neutral')).values,neutral.values);
  await page.selectOption('#shape-preset','Dwarf');
  await page.click('[data-slot="Right hand"]');await page.selectOption('#catalog-items','sword');await page.click('#equip-catalog');
  const equipped=await state();assert.equal(equipped.items.length,1);
  for(const name of ['standing01','run01','fight02']){
   const posed=await press(name);
   assert.deepEqual(posed.shape,equipped.shape);
   assert.deepEqual(posed.details,equipped.details);
   assert.deepEqual(posed.items,equipped.items);
   for(const id of Object.keys(posed.values).filter(id=>id.startsWith('finger')&&id.endsWith('.R')))assert.deepEqual(posed.values[id],equipped.values[id]);
  }
  const before=await state(),download=page.waitForEvent('download');
  await page.click('#save');const file=await (await download).path();
  await page.locator('#project-file').setInputFiles({name:'posed.json',mimeType:'application/json',buffer:fs.readFileSync(file)});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  const after=await state();assert.deepEqual(after.values,before.values);assert.deepEqual(after.shape,before.shape);assert.deepEqual(after.items,before.items);
  // Preserve compatibility with older mannequin projects.
  await page.locator('#project-file').setInputFiles({name:'legacy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({version:1,kind:'male'}))});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  assert.equal((await state()).kind,'male');
  assert.deepEqual(await page.locator('#stock-pose option').evaluateAll(options=>options.map(o=>o.value)),['','neutral']);
  assert(await page.locator('#pose-file-actions').isHidden());
  await press('neutral');
  assert.deepEqual(errors,[]);
  console.log('Stock poses and legacy neutral reset, joint limits, reset, shape/equipment/grip retention and saved pose passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
