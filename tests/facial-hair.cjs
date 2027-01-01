const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1400,height:1000}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',e=>{if(e.type()==='error')errors.push(e.text());});
  await page.route('**/app.js*',async route=>{
   const r=await route.fetch();
   await route.fulfill({response:r,body:await r.text()+
    '\nwindow.hairTest={project:projectRecord,restore:applyProject,state:()=>Object.fromEntries(Object.entries(bodyRig.facialHair).map(([k,m])=>[k,{name:m.name,visible:m.visible,triangles:m.geometry.index.count/3,color:"#"+m.material.color.getHexString(),specular:m.material.specularIntensity,points:Array.from(m.geometry.attributes.position.array.slice(0,9))}])),focus:()=>{root.updateMatrixWorld(true);const head=bodyRig.mesh.localToWorld(new T.Vector3(0,.735,.13));orbit.target.copy(head);camera.position.copy(head).add(new T.Vector3(0,0,.32));orbit.update();},draw:()=>{renderViewport();return renderer.info.render.triangles;}};'});
  });
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789/');
  await page.waitForFunction(()=>/pose controls/.test(document.querySelector('#status').textContent),{},{timeout:120000});
  assert.equal(await page.locator('#eyebrows-picker button').count(),15);
  assert.equal(await page.locator('#eyelashes-picker button').count(),6);
  assert.equal(await page.locator('#eyebrows-picker [aria-pressed=true]').textContent(),'None');
  const select=async(kind,id)=>{
   await page.locator('#'+kind+'-picker button[data-style="'+id+'"]').click();
   await page.waitForFunction(([kind,id])=>document.querySelector('#'+kind+'-picker [aria-pressed=true]')?.dataset.style===id,[kind,id]);
  };
  await page.evaluate(()=>window.hairTest.focus());
  const before=await page.evaluate(()=>window.hairTest.draw());
  await select('eyebrows','eyebrows-01');await select('eyelashes','eyelashes-01');
  const selected=await page.evaluate(()=>window.hairTest.state());
  assert.equal(Object.keys(selected).length,2);
  const color=async kind=>(await page.evaluate(()=>window.hairTest.state()))[kind].color;
  assert.equal(await color('eyebrows'),'#594536');
  assert.equal(await color('eyelashes'),'#433429');
  await page.locator('#hair-color').fill('#a08040');
  assert.equal(await color('eyebrows'),'#a08040');
  assert.equal(await color('eyelashes'),'#786030');
  await page.locator('#eyebrows-color').fill('#a0522d');
  await page.locator('#eyelashes-color').fill('#28201d');
  await page.locator('#hair-color').fill('#604020');
  assert.equal(await color('eyebrows'),'#a0522d');
  assert.equal(await color('eyelashes'),'#28201d');
  assert.equal((await page.evaluate(()=>window.hairTest.state())).eyebrows.specular,0);
  await page.locator('#eyelashes-color-auto').click();
  assert.equal(await color('eyelashes'),'#483018');
  await page.locator('#eyelashes-color').fill('#28201d');
  const after=await page.evaluate(()=>window.hairTest.draw());
  assert(after>=before+selected.eyebrows.triangles+selected.eyelashes.triangles);
  if(process.env.HAIR_SCREENSHOT)await page.screenshot({path:process.env.HAIR_SCREENSHOT});
  await select('eyebrows','eyebrows-02');
  assert.equal((await page.evaluate(()=>window.hairTest.state())).eyebrows.name,'MakeHuman · eyebrows-02');
  assert.equal(await color('eyebrows'),'#a0522d');
  await page.locator('#topology-select').selectOption('');
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Topology:'));
  assert.equal(Object.keys(await page.evaluate(()=>window.hairTest.state())).length,2);
  // Use a skin without painted eyebrows and check that the fitted meshes
  // survive the normal material selection and complete GLB export path.
  await page.locator('#skin-select').selectOption('blindsaypatten_uniform_skin_texture');
  await page.waitForFunction(()=>window.hairTest.project().appearance.skin==='blindsaypatten_uniform_skin_texture');
  assert.equal(Object.keys(await page.evaluate(()=>window.hairTest.state())).length,2);
  const downloadPromise=page.waitForEvent('download',{timeout:120000});
  await page.locator('#export-glb').click();
  const download=await downloadPromise;
  const bytes=require('node:fs').readFileSync(await download.path());
  assert.equal(bytes.readUInt32LE(0),0x46546c67);
  const gltf=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)).toString('utf8'));
  const linear=n=>{const s=n/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;};
  for(const [id,hex] of [['eyebrows-02','#a0522d'],['eyelashes-01','#28201d']]){
   const node=gltf.nodes.find(n=>n.name==='MakeHuman · '+id);assert(node);
   const material=gltf.materials[gltf.meshes[node.mesh].primitives[0].material];
   const expected=hex.slice(1).match(/../g).map(s=>linear(parseInt(s,16)));
   material.pbrMetallicRoughness.baseColorFactor.slice(0,3).forEach((v,i)=>assert(Math.abs(v-expected[i])<1e-5,[id,v,expected[i]]));
  }
  const project=await page.evaluate(()=>window.hairTest.project());
  assert.equal(project.appearance.eyebrows,'eyebrows-02');assert.equal(project.appearance.eyelashes,'eyelashes-01');
  assert.equal(project.appearance.eyebrowColor,'#a0522d');
  assert.equal(project.appearance.eyelashColor,'#28201d');
  await select('eyebrows','');assert.equal(Object.keys(await page.evaluate(()=>window.hairTest.state())).length,1);
  await select('eyebrows','eyebrows-01');assert.equal(await color('eyebrows'),'#a0522d');
  await page.evaluate(p=>window.hairTest.restore(p),project);
  assert.equal((await page.evaluate(()=>window.hairTest.state())).eyebrows.name,'MakeHuman · eyebrows-02');
  assert.equal(await color('eyebrows'),'#a0522d');
  assert.equal(await page.locator('#eyelashes-picker [aria-pressed=true]').textContent(),'Lashes 01');
  assert.equal(await color('eyelashes'),'#28201d');
  const legacy=JSON.parse(JSON.stringify(project));delete legacy.appearance.eyebrowColor;delete legacy.appearance.eyelashColor;
  await page.evaluate(p=>window.hairTest.restore(p),legacy);
  assert.equal(await color('eyebrows'),'#604020');assert.equal(await color('eyelashes'),'#483018');
  assert(await page.locator('#eyebrows-color-auto').isDisabled());
  assert(await page.locator('#eyelashes-color-auto').isDisabled());
  assert.deepEqual(errors,[]);
  console.log('Selectors, colour defaults and overrides, replacement, topology switching, None, GLB colours and saved/legacy project roundtrip passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
