const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
(async()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'poser-anatomy-')),fixture=path.join(tmp,'anatomy.glb');let browser;
 try{
  execFileSync(process.execPath,[path.join(__dirname,'anatomical-shape.mjs'),fixture]);
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:1280,height:850}}),errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e);});
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
  await page.locator('#shape-preset').waitFor({timeout:30000});
  assert.equal(await page.locator('#shape-controls input').count(),7);
  await page.locator('#glb-file').setInputFiles(fixture);
  await page.waitForFunction(()=>document.querySelector('#figure-name').textContent==='Imported GLB');
  await page.getByText('Register body meshes',{exact:true}).click();
  const body=page.getByRole('combobox',{name:'Body registration role'}),shirt=page.getByRole('combobox',{name:'Shirt registration role'});
  assert.equal(await body.inputValue(),'body');assert.equal(await shirt.inputValue(),'none');
  await page.locator('#registration-preview').check();
  await page.locator('#registration-preview').uncheck();
  await shirt.selectOption('follow');
  await page.uncheck('#base');await page.uncheck('#repair');await page.selectOption('#quality','0');
  async function download(selector){
   const result=page.waitForEvent('download');await page.click(selector);
   return fs.readFileSync(await (await result).path());
  }
  const baseline=await download('#export');
  await page.getByRole('button',{name:'Register selected body'}).click();
  await page.locator('#shape-muscle').waitFor({timeout:60000});
  assert.equal(await page.locator('#shape-controls input[type=range]').count(),2);
  assert.equal(await page.locator('#shape-build').inputValue(),'50');
  assert.deepEqual(await download('#export'),baseline);
  await page.locator('#shape-build').fill('80');
  await page.locator('#shape-muscle').fill('85');
  assert.notDeepEqual(await download('#export'),baseline);
  await page.getByRole('button',{name:'Left forearm (Left elbow)',exact:true}).click();
  await page.locator('#sliders input').nth(2).fill('-50');
  const posed=await download('#export');
  const project=JSON.parse(await download('#save'));
  assert.deepEqual(project.anatomicalShape.values,{build:80,muscle:85});
  assert.equal(project.anatomicalShape.body.length,1);assert.equal(project.anatomicalShape.follow.length,1);
  assert.deepEqual(Buffer.from(project.glb,'base64'),fs.readFileSync(fixture));
  await page.locator('#project-file').setInputFiles({name:'registered.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded',null,{timeout:60000});
  assert.equal(await page.locator('#shape-build').inputValue(),'80');
  assert.equal(await page.locator('#shape-muscle').inputValue(),'85');
  assert.deepEqual(await download('#export'),posed);
  await page.getByRole('button',{name:'Reset body shape',exact:true}).click();
  assert.equal(await page.locator('#shape-muscle').inputValue(),'50');
  await page.getByRole('button',{name:'Clear body registration'}).click();
  assert.equal((await page.locator('#shape-muscle').count()),0);
  assert.equal(JSON.parse(await download('#save')).anatomicalShape,undefined);
  await page.locator('[data-model="makehuman"]').click();
  await page.locator('#shape-preset').waitFor({timeout:30000});
  assert.equal(await page.locator('#shape-controls input').count(),7);
  assert.deepEqual(errors,[]);
  console.log('Body/garment picker, original neutral export, standardized sliders, posed export, project reload, registration reset/clear and MakeHuman UI passed.');
 }finally{await browser?.close();fs.rmSync(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exit(1)});
