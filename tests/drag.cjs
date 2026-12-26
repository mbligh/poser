const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs=require('fs'),assert=require('assert'),os=require('os'),path=require('path');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'poser-test-'));
const output=name=>path.join(temp,name);
process.on('exit',()=>fs.rmSync(temp,{recursive:true,force:true}));
(async()=>{
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN || undefined,headless:true,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:1280,height:850}});
let errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e)});
await page.route('**/app.js',async r=>{
 const res=await r.fetch();
 const body=await res.text();
 await r.fulfill({response:res,body:body+`
 window.testPose = {
  point(label){const j=joints.find(j=>j.label===label),p=projectPoint(j.target.getWorldPosition(new T.Vector3())),r=canvas.getBoundingClientRect();return [p.x+r.left,p.y+r.top];},
  inspect(){return {kind,selected:selected?.label,values:Object.fromEntries(joints.map(j=>[j.label,j.values.slice()])),rot:Object.fromEntries(joints.map(j=>[j.label,j.object.quaternion.toArray()])),camera:camera.position.toArray(),drag:drag&&{label:drag.joint.label,axis:drag.axis,parents:drag.chain.map(j=>j.label),error:score(drag)}};},
  surface(label){const j=joints.find(j=>j.label===label),p=projectPoint(j.target.getWorldPosition(new T.Vector3())),r=canvas.getBoundingClientRect();for(let radius=15;radius<100;radius+=5){for(let a=0;a<Math.PI*2;a+=Math.PI/12){const x=p.x+r.left+radius*Math.cos(a),y=p.y+r.top+radius*Math.sin(a);if(pickGrab({clientX:x,clientY:y})?.joint===j)return [x,y];}}throw Error('surface not located '+label);}
 };`});
});
await page.goto(process.env.POSER_URL || 'http://127.0.0.1:8789');
await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('pose controls'));
const state=()=>page.evaluate(()=>window.testPose.inspect());
const point=label=>page.evaluate(label=>window.testPose.point(label),label);
async function dragTo(p,dx,dy,button='left'){
 await page.mouse.move(...p);await page.mouse.down({button});let down=await state();assert(down.drag,'no drag');await page.mouse.move(p[0]+dx,p[1]+dy,{steps:5});await page.waitForTimeout(300);let active=await state();console.log('drag active',active.drag);await page.mouse.up({button});return {down,active,after:await state()};
}
let initial=await state();let p=await point('Left wrist');let r=await dragTo(p,-60,-130);
assert(r.down.drag.parents.includes('Left elbow'));assert(r.after.values['Left elbow'][0]!==initial.values['Left elbow'][0]);assert.deepStrictEqual(r.after.camera,initial.camera);
assert(r.active.drag.error<16);console.log('mannequin IK angles',r.after.values['Left elbow'],r.after.values['Left shoulder']);
await page.screenshot({path:output('poser-drag-mannequin.png')});
// Explicit axis, single joint, surface drag
await page.locator('#ik').uncheck();await page.locator('#drag-axis').selectOption('z');await page.locator('#markers').uncheck();
p=await page.evaluate(()=>window.testPose.surface('Right elbow'));r=await dragTo(p,45,-75);assert.equal(r.down.drag.label,'Right elbow');assert.equal(r.down.drag.axis,'z');assert.equal(r.down.drag.parents.length,1);
assert.notDeepStrictEqual(r.after.values['Right elbow'],r.down.values['Right elbow']);console.log('surface drag',r.after.values['Right elbow']);
await page.locator('#markers').check();await page.locator('#drag-axis').selectOption('auto');
p=await point('Right shoulder');r=await dragTo(p,30,-15,'right');assert.equal(r.down.drag.axis,'x');assert.notDeepStrictEqual(r.after.values['Right shoulder'],r.down.values['Right shoulder']);
p=await point('Right shoulder');r=await dragTo(p,20,10,'middle');assert.equal(r.down.drag.axis,'y');assert.notDeepStrictEqual(r.after.values['Right shoulder'],r.down.values['Right shoulder']);
console.log('Mouse axis shortcuts');
let cameraBefore=(await state()).camera;
p=await point('Right shoulder');await page.keyboard.down('Alt');await page.mouse.move(...p);await page.mouse.down();await page.mouse.move(p[0]+100,p[1]+10,{steps:5});await page.mouse.up();await page.keyboard.up('Alt');await page.waitForTimeout(150);
assert.notDeepStrictEqual((await state()).camera,cameraBefore);
// Saving exact joint rotations and opening the project
let download=page.waitForEvent('download');await page.locator('#save').click();let file=await download;await file.saveAs(output('poser-drag-project.json'));
let before=await state();await page.locator('#project-file').setInputFiles(output('poser-drag-project.json'));await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');let after=await state();
for(let key of Object.keys(before.rot)){let a=before.rot[key],b=after.rot[key];let dot=Math.abs(a.reduce((sum,v,i)=>sum+v*b[i],0));assert(dot>.9999,key+' rotation changed: '+dot);}
console.log('reload exact orientation');
await page.getByRole('button',{name:'MakeHuman · anatomical'}).click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('49 pose controls'));
await page.locator('#ik').check();await page.locator('#drag-axis').selectOption('auto');await page.locator('#markers').check();
initial=await state();p=await point('Left wrist');r=await dragTo(p,80,-110);
assert(r.down.drag.parents.includes('Left elbow'));assert(r.active.drag.error<144);assert.notDeepStrictEqual(r.after.values['Left elbow'],initial.values['Left elbow']);console.log('weighted IK angles',r.after.values['Left elbow'],r.after.values['Left shoulder']);
await page.locator('#markers').uncheck();p=await page.evaluate(()=>window.testPose.surface('Right elbow'));r=await dragTo(p,-55,-55);assert.equal(r.down.drag.label,'Right elbow');assert.notDeepStrictEqual(r.after.values['Right shoulder'],r.down.values['Right shoulder']);
await page.screenshot({path:output('poser-drag-human.png')});
await page.locator('#repair').uncheck();download=page.waitForEvent('download');await page.locator('#export').click();file=await download;await file.saveAs(output('poser-drag.stl'));assert(fs.statSync(output('poser-drag.stl')).size>1000);
console.log('export',file.suggestedFilename(),fs.statSync(output('poser-drag.stl')).size);assert.equal(errors.length,0);await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
