const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),{gunzipSync}=require('node:zlib');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e);});
  await page.route(/\/app\.js(?:\?.*)?$/,async route=>{
   const response=await route.fetch();
   await route.fulfill({response,body:await response.text()+`
   window.poseTest=()=>({values:Object.fromEntries(joints.map(j=>[j.id,j.values.slice()])),extras:extraPose(),shape:bodyRig?.values,items:accessories.map(a=>a.catalog||a.source?.asset),points:Object.fromEntries(joints.map(j=>[j.id,j.target.getWorldPosition(new T.Vector3()).toArray()])),finite:bodyRig.pivots.every(p=>p.bone.quaternion.toArray().every(Number.isFinite))});
   `});
  });
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
  await page.waitForFunction(()=>document.querySelectorAll('#stock-pose option').length===19);
  assert.equal(await page.locator('#pose-library summary').textContent(),'Poses');
  assert.equal(await page.locator('[data-pose]').count(),0);
  const state=()=>page.evaluate(()=>window.poseTest());
  const neutral=await state();await page.uncheck('#base');await page.uncheck('#repair');await page.selectOption('#quality','0');
  async function apply(id){await page.selectOption('#stock-pose',id);await page.click('#apply-stock-pose');const s=await state();assert(s.finite);return s;}
  async function download(id){const result=page.waitForEvent('download');await page.click(id);return fs.readFileSync(await(await result).path());}
  const poses=JSON.parse(gunzipSync(fs.readFileSync('vendor/bundled/poses/stock.json.gz')));
  for(const p of poses){
   const s=await apply(p.id);assert.notDeepEqual(s.values,neutral.values);assert(Object.keys(s.extras).length>0);
   assert(s.points['head'].every(Number.isFinite));console.log(p.id,await page.textContent('#status'));
  }
  await apply('neutral');assert.deepEqual((await state()).values,neutral.values);assert.deepEqual((await state()).extras,{});
  await page.selectOption('#shape-preset','Dwarf');await page.click('[data-slot="Right hand"]');await page.selectOption('#catalog-items','sword');await page.click('#equip-catalog');
  const equipped=await state(),posed=await apply('fight02');assert.deepEqual(posed.shape,equipped.shape);assert.deepEqual(posed.items,equipped.items);
  for(const id of Object.keys(posed.values).filter(id=>id.startsWith('finger')&&id.endsWith('.R')))assert.deepEqual(posed.values[id],equipped.values[id]);
  const saved=JSON.parse(await download('#save-pose'));assert.equal(saved.kind,'makehuman-pose');assert(Object.keys(saved.extras).length);
  await apply('neutral');
  await page.setInputFiles('#pose-file',{name:'saved-pose.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved))});
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('saved-pose.json applied'));
  // Exporting and loading the project must retain auxiliary rotations.
  const project=JSON.parse(await download('#save'));assert(Object.keys(project.poseExtras).length);
  const check=await state();
  await page.setInputFiles('#project-file',{name:'stock.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  const restored=await state();
  assert.deepEqual(restored.values,check.values);
  for(const [id,q] of Object.entries(check.extras))assert(q.every((v,i)=>Math.abs(v-restored.extras[id][i])<1e-6));
  await page.setInputFiles('#pose-file',{name:'standing01.bvh',mimeType:'application/octet-stream',buffer:Buffer.from(poses.find(p=>p.id==='standing01').bvh)});
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('standing01.bvh applied'));
  const stl=await download('#export');assert(stl.readUInt32LE(80)>10000);
  // Hidden catalog entries still regenerate from saved projects.
  await page.setInputFiles('#project-file',{name:'legacy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({version:1,kind:'makehuman',accessories:[{catalog:'helmet',slot:'Head',joint:'head'},{catalog:'hood',slot:'Head',joint:'head'}]}))});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  assert.deepEqual((await state()).items,['helmet','hood']);
  await page.click('[data-slot="Head"]');
  const ids=await page.locator('#catalog-items option').evaluateAll(o=>o.map(x=>x.value));
  assert(!ids.includes('helmet')&&!ids.includes('hood')&&!ids.includes('hair-quiff'));assert(ids.includes('warrior-helmet')&&ids.includes('monk-hood'));
  assert.deepEqual(errors,[]);console.log('All stock poses, BVH/JSON import, grip, project and legacy catalog tests passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
