const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
(async()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'poser-morphs-')),fixture=path.join(tmp,'morphs.glb');
 let browser;
 try{
  execFileSync(process.execPath,[path.join(__dirname,'imported-shapes.mjs'),fixture]);
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:1280,height:850}}),errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e);});
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
  await page.locator('#shape-preset').waitFor({timeout:30000});
  assert.equal(await page.locator('#shape-preset').inputValue(),'Human');
  assert.equal(await page.locator('#shape-controls input').count(),8);
  await page.locator('#glb-file').setInputFiles(fixture);
  await page.waitForFunction(()=>document.querySelector('#figure-name').textContent==='Imported GLB');
  assert.equal(await page.locator('#shape-preset').isVisible(),false);
  const openNative=()=>page.getByText('Detailed native adjustments',{exact:true}).click();
  await openNative();
  const search=page.getByRole('searchbox',{name:'Find morph'});
  await search.fill('muscularity');
  const controls=page.locator('[data-morph]');
  assert.equal(await controls.count(),2);
  const linked=controls.first(); // first source morph, linked to Shirt
  assert.equal(await linked.inputValue(),'0.25');
  await page.uncheck('#repair');await page.uncheck('#base');await page.selectOption('#quality','0');
  async function download(selector){
   const result=page.waitForEvent('download');await page.click(selector);
   return fs.readFileSync(await (await result).path());
  }
  const baseline=await download('#export');
  await linked.fill('0.8');
  const changed=await download('#export');
  assert.notDeepEqual(changed,baseline);
  assert.equal(await controls.nth(1).inputValue(),'0.5');
  await page.selectOption('#quality','1');
  await page.click('#preview-detail');
  await page.waitForFunction(()=>document.querySelector('#preview-detail').getAttribute('aria-pressed')==='true');
  await linked.fill('0.7');
  assert.equal(await page.locator('#preview-detail').getAttribute('aria-pressed'),'false');
  await page.selectOption('#quality','0');
  await page.locator('#joints button').nth(1).click();
  await page.locator('#sliders input').first().fill('30');
  const posed=await download('#export');
  assert.equal(await linked.inputValue(),'0.7');
  const glb=await download('#export-glb');assert.equal(glb.toString('ascii',0,4),'glTF');
  const project=JSON.parse(await download('#save'));
  assert.equal(project.glbMorphs.length,1);assert.equal(project.glbMorphs[0].value,.7);
  assert.deepEqual(Buffer.from(project.glb,'base64'),fs.readFileSync(fixture));
  async function open(record){
   await page.locator('#project-file').setInputFiles({name:'test.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(record))});
   await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  }
  await open(project);await openNative();await page.getByRole('searchbox',{name:'Find morph'}).fill('muscularity');
  assert.equal(await controls.first().inputValue(),'0.7');
  assert.deepEqual(await download('#export'),posed);
  await page.getByRole('button',{name:'Reset native morphs'}).click();
  assert.deepEqual(JSON.parse(await download('#save')).glbMorphs,[]);
  delete project.glbMorphs;await open(project);await openNative();
  await page.getByRole('searchbox',{name:'Find morph'}).fill('muscularity');
  assert.equal(await controls.first().inputValue(),'0.25');
  await page.locator('[data-model="makehuman"]').click();
  await page.locator('#shape-preset').waitFor({timeout:30000});
  assert.equal(await page.locator('#shape-preset').inputValue(),'Human');
  assert.equal(await page.locator('#shape-controls input').count(),8);
  assert.deepEqual(errors,[]);
  console.log('Imported Body shape UI, search, preview invalidation, pose, export, reset, project roundtrip, legacy defaults and MakeHuman switch passed.');
 } finally {await browser?.close();fs.rmSync(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exit(1)});
