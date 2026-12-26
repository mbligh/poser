const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(/\/app\.js(?:\?.*)?$/,async route=>{
   const response=await route.fetch();
   await route.fulfill({response,body:await response.text()+`
    window.orientation=()=>activeAccessory.mesh.quaternion.toArray();
    window.turnExpected=(start,i,degrees)=>{
     const axis=new T.Vector3().setComponent(i,1);
     if(activeAccessory.catalog)axis.transformDirection(activeAccessory.mesh.userData.fitBasis);
     return new T.Quaternion().fromArray(start).multiply(new T.Quaternion().setFromAxisAngle(axis,T.MathUtils.degToRad(degrees))).toArray();
    };
    window.eulerExpected=values=>new T.Quaternion().setFromEuler(new T.Euler(...values.map(T.MathUtils.degToRad),'XYZ')).toArray();
   `});
  });
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
  await page.waitForSelector('#slots button');await page.uncheck('#repair');await page.uncheck('#base');
  const slot=s=>page.click('[data-slot="'+s+'"]');
  const state=()=>page.evaluate(()=>window.orientation());
  const expectQ=(actual,expected)=>assert(Math.abs(Math.abs(actual.reduce((s,v,i)=>s+v*expected[i],0))-1)<1e-10,'orientation differs');
  const control=axis=>page.locator('#accessory-edit').getByRole('slider',{name:axis+' rotation',exact:true});
  async function rotate(axis,angle){
   const before=await state(),expected=await page.evaluate(([q,i,d])=>window.turnExpected(q,i,d),[before,'XYZ'.indexOf(axis),angle]);
   await control(axis).fill(String(angle));
   assert.equal(await control(axis).inputValue(),'0','slider recenters');
   const actual=await state();expectQ(actual,expected);return actual;
  }
  const reset=async()=>{await page.getByRole('button',{name:'Reset rotation',exact:true}).click();expectQ(await state(),[0,0,0,1]);};
  const download=async selector=>{const d=page.waitForEvent('download');await page.click(selector);return fs.readFileSync(await (await d).path());};
  const load=async project=>{
   await page.locator('#project-file').setInputFiles({name:'rotation.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
   await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  };
  // Asymmetric STL makes axes testable even when a helmet is visually symmetric.
  await slot('Head');
  await page.locator('#stl-file').setInputFiles({name:'Helmet.stl',mimeType:'application/octet-stream',buffer:Buffer.from('solid helmet\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 2 1\nendloop\nendfacet\nendsolid helmet')});
  await control('Y').waitFor();
  for(const sign of [1,-1]){
   await reset();await rotate('Y',sign*90);
   const x=await rotate('X',45);
   await reset();await rotate('Y',sign*90);
   const z=await rotate('Z',45);
   const dot=Math.abs(x.reduce((s,v,i)=>s+v*z[i],0));
   assert(dot<.99,'X and Z must remain distinct at Y = '+sign*90);
  }
  // Consecutive input events from one drag apply only the delta.
  await reset();const before=await state();
  await control('X').evaluate(el=>{for(const n of [10,40,30]){el.value=n;el.dispatchEvent(new Event('input'));}el.dispatchEvent(new Event('change'));});
  expectQ(await state(),await page.evaluate(q=>window.turnExpected(q,0,30),before));
  await rotate('X',30);await rotate('Y',90);await rotate('Z',-40);
  await page.getByRole('slider',{name:'Width (X)',exact:true}).fill('1.5');
  const saved=JSON.parse(await download('#save')),q=await state(),stl=await download('#export');
  expectQ(saved.accessories[0].rotationQuat,q);
  expectQ(await page.evaluate(v=>window.eulerExpected(v),saved.accessories[0].rotation),q);
  await load(saved);expectQ(await state(),q);const reexport=await download('#export');
  assert.equal(reexport.length,stl.length);let max=0;
  for(let off=96;off<stl.length;off+=50)for(let k=off;k<off+36;k+=4)max=Math.max(max,Math.abs(stl.readFloatLE(k)-reexport.readFloatLE(k)));
  assert(max<.001,'STL vertex roundtrip '+max);
  // Older Euler-only projects retain orientation even at the singularity.
  delete saved.accessories[0].rotationQuat;saved.accessories[0].rotation=[0,90,0];
  await load(saved);expectQ(await state(),await page.evaluate(()=>window.eulerExpected([0,90,0])));
  await rotate('X',35);await rotate('Z',-35);
  await reset();assert.equal(await page.getByRole('slider',{name:'Width (X)',exact:true}).inputValue(),'1.5');
  // Catalog equipment uses its intrinsic axes, not the joint's Euler axes.
  await slot('Head');await page.selectOption('#catalog-items','helmet');await page.click('#equip-catalog');
  await rotate('Y',90);await rotate('X',45);await rotate('Z',45);
  const helmet=await state();await page.selectOption('#shape-preset','Dwarf');
  await slot('Head');await page.getByRole('button',{name:/^Helmet · /}).click();
  expectQ(await state(),helmet);await reset();
  assert.deepEqual(errors,[]);
  console.log('Independent quaternion axes, relative controls, legacy conversion, shape refit and STL roundtrip passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
