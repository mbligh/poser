const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:850}}),errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e);});
  await page.route(/\/app\.js(?:\?.*)?$/,async route=>{
   const r=await route.fetch();
   await route.fulfill({response:r,body:await r.text()+`
    window.headState=()=>{
     root.updateMatrixWorld(true);const g=bodyRig.mesh.geometry,a=accessories.find(a=>a.replacement);
     const mask=bodyRig.headMask;
     const edgeCounts=new Map();
     for(let i=0;i<g.index.count;i+=3)for(let j=0;j<3;j++){
      const id=i=>bodyRig.indices[i]??bodyRig.count+i;
      const x=id(g.index.getX(i+j)),y=id(g.index.getX(i+(j+1)%3)),k=[x,y].sort((a,b)=>a-b).join(':');
      const prev=edgeCounts.get(k)||[0,0];prev[0]++;prev[1]+=x<y?1:-1;edgeCounts.set(k,prev);
     }
     return {triangles:g.index.count/3,mask:!!mask,items:accessories.length,head:a?.name,parent:a?.mesh.parent===joints.find(j=>j.id==='head').target,
       pose:a?.mesh.matrixWorld.toArray(),top:mask?Math.max(...[...mask.used].map(i=>g.attributes.position.getY(i))):null,
       boundary:[...edgeCounts.values()].filter(([n])=>n===1).length,badWinding:[...edgeCounts.values()].filter(([n,w])=>n===2&&w!==0).length};
    };
   `});
  });
  const file=(name,data)=>({name,mimeType:'application/octet-stream',buffer:Buffer.from(data)});
  const obj='v -1 -1 -1\nv 1 -1 -1\nv 0 1 -1\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4';
  async function download(id){const d=page.waitForEvent('download');await page.click(id);return fs.readFileSync(await(await d).path());}
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');page.setDefaultTimeout(20000);
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('pose controls'));
  await page.click('[data-slot="Head"]');
  const bare=await page.evaluate(()=>window.headState());
  await page.setInputFiles('#head-file',file('test.obj',obj));
  await page.waitForFunction(()=>window.headState().mask);
  const a=await page.evaluate(()=>window.headState());
  console.log({bare,a});
  assert(a.triangles<bare.triangles&&a.top>.68&&a.top<.71&&a.parent);
  assert(a.boundary<=bare.boundary,'Neck cut should not introduce an open boundary');
  assert(a.badWinding<=bare.badWinding,'Neck cap winding must be consistent');
  const extension=page.getByRole('slider',{name:'Neck extension (model mm)'});
  await extension.fill('0');assert((await page.evaluate(()=>window.headState())).top<.612);
  await extension.fill('120');assert((await page.evaluate(()=>window.headState())).top>.71);
  await page.getByRole('button',{name:'Head',exact:true}).click();
  await page.locator('#sliders input').first().fill('30');
  assert.notDeepEqual((await page.evaluate(()=>window.headState())).pose,a.pose);
  await page.selectOption('#shape-preset','Orc');
  assert((await page.evaluate(()=>window.headState())).mask);
  await page.uncheck('#repair');await page.uncheck('#base');
  for(const quality of ['0','1','2']){
   await page.selectOption('#quality',quality);
   const stl=await download('#export');assert(stl.readUInt32LE(80)>0);
   if(quality!=='0'){await page.click('#preview-detail');await page.waitForFunction(()=>document.querySelector('#preview-detail').textContent==='Edit pose');await page.click('#preview-detail');}
  }
  await page.click('[data-slot="Head"]');await page.locator('#accessories button').click();
  await page.getByRole('button',{name:'Save to equipment library'}).click();await page.fill('#equipment-name','Replacement regression test');await page.fill('#equipment-folder','tests/heads');await page.click('#confirm-equipment');
  await page.waitForFunction(()=>!document.querySelector('#save-equipment-dialog').open);
  const savedId=await page.locator('#library-items').inputValue();
  await extension.fill('140');
  await page.getByRole('button',{name:'Save to equipment library'}).click();
  assert.equal(await page.locator('#equipment-name').inputValue(),'Replacement regression test');assert.equal(await page.locator('#equipment-folder').inputValue(),'tests/heads');
  await page.click('#confirm-equipment');
  await page.waitForFunction(()=>!document.querySelector('#save-equipment-dialog').open);
  assert.equal(await page.locator('#library-items').inputValue(),savedId);
  assert.equal(await page.locator('#library-items option').filter({hasText:'Replacement regression test'}).count(),1);
  await extension.fill('120');
  const saved=JSON.parse(await download('#save'));assert.equal(saved.accessories[0].replacement,'Head');assert.equal(saved.accessories[0].neckExtension,120);
  await page.getByRole('button',{name:'Remove item'}).click();assert.equal((await page.evaluate(()=>window.headState())).triangles,bare.triangles);
  await page.click('#equip-library');await page.waitForFunction(()=>window.headState().mask);assert.equal(await extension.inputValue(),'140');
  await page.setInputFiles('#head-file',file('next.obj',obj));await page.waitForFunction(()=>window.headState().head==='next.obj');assert.equal((await page.evaluate(()=>window.headState())).items,1);
  await page.setInputFiles('#project-file',file('project.json',JSON.stringify(saved)));await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');assert.equal((await page.evaluate(()=>window.headState())).head,'test.obj');assert.equal(await extension.inputValue(),'120');
  await page.click('#save-server-project');
  await page.fill('#project-name','Head test project');await page.fill('#project-folder','tests/heads');
  await page.click('#confirm-project-save');
  await page.waitForFunction(()=>!document.querySelector('#save-project-dialog').open);
  await extension.fill('100');await page.click('#save-server-project');
  assert.equal(await page.locator('#project-name').inputValue(),'Head test project');assert.equal(await page.locator('#project-folder').inputValue(),'tests/heads');
  await page.click('#confirm-project-save');
  await page.waitForFunction(()=>!document.querySelector('#save-project-dialog').open);
  await extension.fill('50');
  await page.click('#load');
  await page.selectOption('#saved-projects',{label:'tests/heads/Head test project'});
  await page.click('#open-saved-project');
  await page.waitForFunction(()=>!document.querySelector('#open-project-dialog').open);
  assert.equal(await extension.inputValue(),'100');
  await page.click('#load');
  await page.selectOption('#saved-projects',{label:'tests/heads/Head test project'});
  page.once('dialog',d=>d.accept());await page.click('#delete-project');
  await page.waitForFunction(()=>![...document.querySelector('#saved-projects').options].some(o=>o.text==='tests/heads/Head test project'));
  await page.click('#cancel-project-open');
  assert.deepEqual(errors,[]);
  console.log('Replacement head mask, cap, pose, morph, preview, export, library and project roundtrip passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
