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
    window.mirrorState=()=>accessories.filter(a=>!a.source).map(a=>{
     const frame=bodyRig.frames.get(a.joint).clone().setPosition(0,0,0),g=a.mesh.geometry,p=g.attributes.position,
       v=new T.Vector3(),points=[],det=a.mesh.matrix.determinant();
     for(let i=0;i<p.count;i++)points.push(v.fromBufferAttribute(p,i).applyMatrix4(a.mesh.matrix).applyMatrix4(frame).toArray());
     let volume=0;for(let i=0;i<p.count;i+=3){
      const a=new T.Vector3().fromBufferAttribute(p,i),b=new T.Vector3().fromBufferAttribute(p,i+1),c=new T.Vector3().fromBufferAttribute(p,i+2);
      volume+=a.dot(b.cross(c))/6;
     }
     return {name:a.name,side:a.joint,mirror:!!a.mirrored,det,volume,points,grip:a.savedGrip,slot:a.slot};
    });
    window.setMirrorTestPose=()=>{
     for(const j of joints.filter(j=>/^wrist\\.[LR]$|^finger[1-5]-[1-3]\\.R$/.test(j.id))){
      j.values=(j.id==='wrist.L'?[35,-25,40]:j.id==='wrist.R'?[-20,15,-30]:j.id.startsWith('finger1')?[5,-25,-12]:[0,0,-40]).map((v,i)=>angleLimit(j,i,v));apply(j);
     }align();
    };
    window.mirrorPose=()=>Object.fromEntries(joints.filter(j=>/^wrist\\.[LR]$|^finger[1-5]-[1-3]\\.[LR]$/.test(j.id)).map(j=>[j.id,j.values.slice()]));
    window.expectedGrip=()=>mirrorGrip(bodyRig,captureGrip(accessories.find(a=>a.joint==='wrist.R')));
   `});
  });
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');await page.waitForSelector('#clothing');
  const slot=s=>page.click('[data-slot="'+s+'"]');
  await slot('Right hand');
  // Deliberately asymmetric, closed tetrahedron, with outward winding.
  await page.locator('#stl-file').setInputFiles({name:'asymmetric.obj',mimeType:'text/plain',buffer:Buffer.from('v 0 0 0\nv 1 0 0\nv 0 2 0\nv 0.4 0.3 3\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n')});
  await page.getByRole('button',{name:'asymmetric.obj · Right hand',exact:true}).waitFor();
  await page.evaluate(()=>window.setMirrorTestPose());
  const adjust=(name,value)=>page.locator('#accessory-edit').getByRole('slider',{name,exact:true}).fill(value);
  await adjust('Size','1.35');await adjust('X width','1.8');await adjust('Y height','0.65');await adjust('Z rotation','47');await adjust('X rotation','-28');await adjust('X offset','0.15');await adjust('Z offset','-0.09');
  const original=(await page.evaluate(()=>window.mirrorState()))[0],pose=await page.evaluate(()=>window.mirrorPose()),grip=await page.evaluate(()=>window.expectedGrip());
  const compare=(a,b,reflect)=>{
   assert(a.det>0&&b.det>0,'right-handed transforms');
   assert(Math.sign(a.volume)===Math.sign(b.volume),'mesh winding');
   assert.equal(a.points.length,b.points.length);
   // Reflection reverses triangle winding: compare points by nearest match.
   for(const p of a.points){
    const expected=[reflect?-p[0]:p[0],p[1],p[2]];
    assert(b.points.some(q=>Math.hypot(...q.map((x,i)=>x-expected[i]))<1e-6),'reflected vertex mismatch');
   }
  };
  await page.getByRole('button',{name:'Save to equipment library',exact:true}).click();
  const name='Mirror test '+Date.now();
  await page.locator('#equipment-name').fill(name);await page.locator('#confirm-equipment').click();
  await page.waitForFunction(name=>document.querySelector('#status').textContent==='Saved '+name+' to equipment library',name);
  // Move button mirrors in bone-space without changing either wrist pose.
  await page.getByRole('button',{name:'Mirror to Left hand',exact:true}).click();
  let items=await page.evaluate(()=>window.mirrorState());
  assert.equal(items.length,1);assert.equal(items[0].side,'wrist.L');assert(items[0].mirror);compare(original,items[0],true);
  const after=await page.evaluate(()=>window.mirrorPose());
  for(const [id,values] of Object.entries(pose))if(id.endsWith('.R')||id.startsWith('wrist'))assert.deepEqual(after[id],values);
  for(const [id,values] of Object.entries(grip))assert(after[id].every((x,i)=>Math.abs(x-values[i])<1e-6),id);
  // Copy back to the right: two separate meshes, and the reflection reverses.
  await page.getByRole('button',{name:'Mirror copy to Right hand',exact:true}).click();
  items=await page.evaluate(()=>window.mirrorState());assert.equal(items.length,2);assert(!items[1].mirror);compare(original,items[1],false);
  // Saved right-hand item automatically appears as a mirrored left entry.
  await slot('Left hand');await page.selectOption('#library-items',{label:name+' (mirrored to Left hand)'});
  await page.click('#equip-library');await page.getByRole('button',{name:name+' · Left hand',exact:true}).waitFor();
  items=await page.evaluate(()=>window.mirrorState());assert.equal(items.length,3);compare(original,items[2],true);
  // Mirrored library export is a new left-hand record, not a mutation.
  async function download(id){const p=page.waitForEvent('download');await page.click('#'+id);return fs.readFileSync(await (await p).path());}
  const exported=JSON.parse(await download('export-library'));assert.equal(exported.item.joint,'wrist.L');assert(exported.item.mirrored);
  const project=await download('save');assert(JSON.parse(project).accessories[0].mirrored);
  await page.locator('#project-file').setInputFiles({name:'mirror.json',mimeType:'application/json',buffer:project});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  items=await page.evaluate(()=>window.mirrorState());assert.equal(items.length,3);compare(original,items[0],true);compare(original,items[1],false);compare(original,items[2],true);
  // A rigid built-in is mirrored from its original fitted bone, not regenerated
  // with a different handed orientation. Verify geometry and subsequent refit.
  await slot('Right hand');await page.selectOption('#catalog-items','axe');await page.click('#equip-catalog');
  const axe=(await page.evaluate(()=>window.mirrorState())).at(-1);
  await page.getByRole('button',{name:'Mirror copy to Left hand',exact:true}).click();
  const axeMirror=(await page.evaluate(()=>window.mirrorState())).at(-1);assert(axeMirror.mirror);compare(axe,axeMirror,true);
  await page.selectOption('#shape-preset','Dwarf');
  assert((await page.evaluate(()=>window.mirrorState())).every(a=>a.points.every(p=>p.every(Number.isFinite))));
  await slot('Left hand');await page.selectOption('#library-items',{label:name+' (mirrored to Left hand)'});page.on('dialog',d=>d.accept());await page.click('#delete-library');
  await page.waitForFunction(name=>![...document.querySelector('#library-items').options].some(o=>o.text.includes(name)),name);
  assert.deepEqual(errors,[]);console.log('Equipment mirroring passed: asymmetric mesh, transformed props, wrist pose, mirrored grip, library, duplicate, move, catalog refitting and project roundtrip.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
