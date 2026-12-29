// Browser integration test for the source-side reference workspace.
// Run with a standing Biped GLB path and an already running Poser server.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const path=process.argv[2];if(!path)throw Error('Pass a standing Biped GLB path');
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const errors=[];page.on('pageerror',err=>errors.push(err.message));
  page.on('dialog',dialog=>dialog.accept());
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
  await page.locator('#shape-preset').waitFor({timeout:30000});
  await page.locator('#glb-file').setInputFiles(path);
  await page.locator('#start-reference').waitFor({timeout:30000});
  await page.click('#start-reference');
  await page.locator('#reference-controls').waitFor({timeout:30000});
  await page.waitForFunction(()=>!document.querySelector('#save-reference').disabled);
  assert.equal(await page.locator('#shape-heading').textContent(),'Reference body shape');
  await page.locator('#shape-gender').fill('0');
  await page.locator('#shape-build').fill('35');
  await page.locator('#reference-waist').fill('103');
  await page.locator('#reference-opacity').fill('60');
  assert(await page.locator('#reference-torso-correction').isChecked());
  await page.click('#reference-refit');
  await page.locator('#reference-pose-panel summary').click();
  await page.locator('#reference-pose-joint').selectOption('upperleg01.L');
  await page.locator('#reference-pose-x').fill('4');
  await page.click('#reference-refit');
  await page.locator('#reference-leg-panel summary').click();
  await page.locator('#reference-leg-thigh-offset').fill('-12');
  await page.locator('#reference-leg-calf-depth').fill('90');
  await page.locator('#reference-leg-side').selectOption('L');
  await page.locator('#reference-leg-calf-offset').fill('14');
  await page.locator('#reference-torso-correction').uncheck();
  const saved=page.waitForEvent('download');await page.click('#save');
  const project=JSON.parse(fs.readFileSync(await (await saved).path()));
  assert.equal(project.kind,'glb');assert.equal(project.shape,undefined);
  assert.equal(project.extractionReference.waist,103);
  assert.equal(project.extractionReference.opacity,60);
  assert.equal(project.extractionReference.correctTorso,false);
  assert(project.extractionReference.fitSamples.length>=4);
  assert.deepEqual(project.extractionReference.referencePose['upperleg01.L'],[4,0,0]);
  assert(project.extractionReference.legSamples.L.calf.length>=4);
  assert.equal(project.extractionReference.legProfile.L.thigh.offset,-12);
  assert.equal(project.extractionReference.legProfile.R.thigh.offset,-12);
  assert.equal(project.extractionReference.legProfile.L.calf.offset,14);
  assert.equal(project.extractionReference.legProfile.R.calf.offset,0);
  assert.equal(project.extractionReference.legProfile.R.calf.depth,90);
  assert(Object.values(project.pose).every(angles=>angles.every(v=>Math.abs(v)<1e-6)));
  assert.deepEqual(project.extractionReference.values.slice(0,2),[0,35]);
  // Reopen the source project: helper geometry itself was never serialized.
  await page.locator('#project-file').setInputFiles({name:'reference.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  assert.equal(await page.locator('#reference-waist').inputValue(),'103');
  assert.equal(await page.locator('#shape-build').inputValue(),'35');
  assert.equal(await page.locator('#reference-opacity').inputValue(),'60');
  assert(!(await page.locator('#reference-torso-correction').isChecked()));
  await page.locator('#reference-torso-correction').check();
  assert.equal(await page.locator('#reference-pose-joint').inputValue(),'upperleg01.L');
  assert.equal(await page.locator('#reference-pose-x').inputValue(),'4');
  assert.equal(await page.locator('#reference-leg-side').inputValue(),'L');
  assert.equal(await page.locator('#reference-leg-calf-offset').inputValue(),'14');
  assert.equal(await page.locator('#reference-leg-calf-depth').inputValue(),'90');
  // Intercept the POST so this test never alters real equipment storage.
  let record;
  await page.route('**/api/equipment?**',async route=>{
   if(route.request().method()!=='POST')return route.continue();
   record=route.request().postDataJSON();
   await route.fulfill({json:{id:'equipment/Legs/reference-test',name:record.item.name,slot:'Legs',rig:'makehuman'}});
  });
  await page.locator('#reference-name').fill('reference-test');
  await page.click('#save-reference');
  await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('Saved reference-test'),{},{timeout:30000});
  assert.equal(record.rig,'makehuman');
  assert.equal(record.item.slot,'Legs');
  assert.equal(record.item.source.extracted,'biped-reference-v1');
  assert(record.item.source.mapping.includes('basemesh hm08'));
  await page.click('#stop-reference');
  assert(await page.locator('#reference-controls').isHidden());
  assert(await page.locator('#shape').isHidden());
  assert.deepEqual(errors,[]);
  console.log('Source reference controls, project persistence, direct equipment payload and clean dismissal passed');
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
