const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs=require('fs'),assert=require('assert'),os=require('os'),path=require('path');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'poser-test-'));
const output=name=>path.join(temp,name);
process.on('exit',()=>fs.rmSync(temp,{recursive:true,force:true}));
(async()=>{
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN || undefined,headless:true,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:1280,height:850}});
let errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e)});
await page.route(/\/app\.js(?:\?.*)?$/,async r=>{
 const res=await r.fetch();
 const body=await res.text();
 await r.fulfill({response:res,body:body+`
 window.testPose = {
  point(label){const j=joints.find(j=>j.label===label),p=projectPoint(segmentPoint(j)),r=canvas.getBoundingClientRect();return [p.x+r.left,p.y+r.top];},
  bendDirection(label,p){const j=joints.find(j=>j.label===label),point=p?pickGrab({clientX:p[0],clientY:p[1]}).point:()=>segmentPoint(j),t=rotationTangent({joint:j,point},0);return t.length()>.2?t.normalize().multiplyScalar(55).toArray():[30,-40];},
  editAngle(label,axis,value){const j=joints.find(j=>j.label===label),i=j.axes.indexOf(axis);setDragAngle(j,i,value);syncJoint(j);align();refreshSliders();return mannequinAngle(j,axis);},
  inspect(){return {kind,selected:selected?.label,values:Object.fromEntries(joints.map(j=>[j.label,j.values.slice()])),rot:Object.fromEntries(joints.map(j=>[j.label,j.object.quaternion.toArray()])),camera:camera.position.toArray(),drag:drag&&{label:drag.joint.label,axis:drag.axis,parents:drag.chain.map(j=>j.label),error:score(drag)}};},
  surface(label){const j=joints.find(j=>j.label===label),p=projectPoint(j.target.getWorldPosition(new T.Vector3())),r=canvas.getBoundingClientRect();for(let radius=15;radius<100;radius+=5){for(let a=0;a<Math.PI*2;a+=Math.PI/12){const x=p.x+r.left+radius*Math.cos(a),y=p.y+r.top+radius*Math.sin(a);if(pickGrab({clientX:x,clientY:y})?.joint===j)return [x,y];}}throw Error('surface not located '+label);}
 };`});
});
await page.goto(process.env.POSER_URL || 'http://127.0.0.1:9789');
await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('pose controls'));
const state=()=>page.evaluate(()=>window.testPose.inspect());
assert.equal((await state()).kind,'makehuman');
assert.equal(await page.locator('[data-model]').count(),1);
async function openLegacy(kind){
 await page.locator('#project-file').setInputFiles({name:'legacy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({version:1,kind}))});
 await page.waitForFunction(k=>window.testPose.inspect().kind===k&&document.querySelector('#status').textContent==='Project loaded',kind);
}
for(const kind of ['female','child','male'])await openLegacy(kind);
const point=label=>page.evaluate(label=>window.testPose.point(label),label);
async function dragTo(p,dx,dy,button='left'){
 await page.mouse.move(...p);await page.mouse.down({button});let down=await state();assert(down.drag,'no drag');await page.mouse.move(p[0]+dx,p[1]+dy,{steps:5});await page.waitForTimeout(300);let active=await state();console.log('drag active',active.drag);await page.mouse.up({button});return {down,active,after:await state()};
}

for(const label of ['Left wrist','Right wrist']){
 for(const axis of ['tilt','turn','bend']){
  for(const v of [120,-120,0]){
   const a=await page.evaluate(args=>window.testPose.editAngle(...args),[label,axis,v]);
   assert(Math.abs(a-Math.sign(v)*90)<0.001,label+axis+a);
  }
 }
}
console.log('mannequin hands passed');

// Named anatomical limits are used for the slider, mouse/IK trial setter,
// and coupled edits to another rotational axis.
for(const [label,part,axis,limit,other] of [
 ['Left ankle','Left foot (Left ankle)','turn',30,'tilt'],
 ['Right ankle','Right foot (Right ankle)','turn',30,'tilt'],
 ['Left shoulder','Left upper arm (Left shoulder)','turn',90,'raise'],
 ['Right shoulder','Right upper arm (Right shoulder)','turn',90,'raise'],
 ['Head','Head','tilt',45,'turn'],
 ['Head','Head','turn',45,'nod'],
 ['Head','Head','nod',45,'tilt']
]){
 await page.getByRole('button',{name:part,exact:true}).click();
 const control=page.locator('#sliders input[aria-label="'+axis[0].toUpperCase()+axis.slice(1)+'"]');
 assert.equal(await control.getAttribute('min'),String(-limit));assert.equal(await control.getAttribute('max'),String(limit));
 await control.fill(String(limit));
 const index=await page.evaluate(({label,axis})=>window.testPose.inspect().values[label],{label,axis});
 assert(index.some(x=>Math.abs(x-limit)<1e-5),label+' slider reaches positive limit');
 let actual=await page.evaluate(x=>window.testPose.editAngle(...x),[label,axis,180]);
 assert(Math.abs(actual-limit)<1e-5,label+' positive drag bound: '+actual);
 actual=await page.evaluate(x=>window.testPose.editAngle(...x),[label,axis,-180]);
 assert(Math.abs(actual+limit)<1e-5,label+' negative drag bound: '+actual);
 await page.evaluate(x=>window.testPose.editAngle(...x),[label,other,130]);
 const values=(await state()).values[label];
 const axisIndex=['tilt','turn','nod'].indexOf(axis);
 assert(Math.abs(values[axisIndex])<=limit+1e-5,label+' coupled angle bound');
 await page.getByRole('button',{name:'Reset part',exact:true}).click();
}
console.log('Ankle and shoulder turn and head limits verified');
for(const side of ['Left','Right']){
 const label=side+' shoulder';
 await page.getByRole('button',{name:side+' upper arm ('+label+')',exact:true}).click();
 for(const [i,axis] of ['straddle','turn','raise'].entries()){
  const limit=i===0?45:90,control=page.locator('#sliders input').nth(i);
  assert.deepStrictEqual(await control.evaluate(o=>[o.min,o.max]),[String(-limit),String(limit)]);
  for(const sign of [-1,1]){
   await page.locator('#reset-joint').click();
   for(const a of ['straddle','turn','raise'])await page.evaluate(x=>window.testPose.editAngle(...x),[label,a,0]);
   const actual=await page.evaluate(x=>window.testPose.editAngle(...x),[label,axis,sign*180]);
   assert(Math.abs(actual-sign*limit)<1e-5,label+' '+axis+' bound: '+actual);
  }
 }
 for(const [axis,angle] of [['turn',90],['straddle',150],['turn',-90],['straddle',-150],['raise',-90],['turn',180]]){
  await page.evaluate(x=>window.testPose.editAngle(...x),[label,axis,angle]);
  const [straddle,turn,raise]=(await state()).values[label];
  assert(Math.abs(straddle)<=45+1e-5&&Math.abs(turn)<=90+1e-5&&Math.abs(raise)<=90+1e-5,label+' coupled limits: '+[straddle,turn,raise]);
 }
 await page.getByRole('button',{name:'Reset part',exact:true}).click();
}
console.log('Both upper-arm limits verified on all three axes');
for(const side of ['Left','Right']){
 const label=side+' hip';
 await page.getByRole('button',{name:side+' upper leg ('+label+')',exact:true}).click();
 for(const [i,axis] of ['straddle','turn','raise'].entries()){
  const control=page.locator('#sliders input').nth(i);
  assert.deepStrictEqual(await control.evaluate(o=>[o.min,o.max]),['-90','90']);
  for(const sign of [-1,1]){
   await page.locator('#reset-joint').click();
   const actual=await page.evaluate(x=>window.testPose.editAngle(...x),[label,axis,sign*160]);
   assert(Math.abs(actual-sign*90)<1e-5,label+' '+axis+' bound');
  }
 }
 await page.locator('#reset-joint').click();
}
console.log('Both hip limits verified on all three axes');
// Positive raise limits must survive a saved project.
for(const label of ['Left shoulder','Right shoulder','Left hip','Right hip']){
 for(const axis of ['straddle','turn','raise'])await page.evaluate(x=>window.testPose.editAngle(...x),[label,axis,0]);
 await page.evaluate(x=>window.testPose.editAngle(...x),[label,'raise',180]);
}
let limitDownload=page.waitForEvent('download');await page.locator('#save').click();let limitFile=await limitDownload;
await limitFile.saveAs(output('poser-limit-project.json'));await page.locator('#project-file').setInputFiles(output('poser-limit-project.json'));await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
for(const label of ['Left hip','Right hip'])assert(Math.abs((await state()).values[label][2]-90)<1e-5,label+' survives reload');
for(const label of ['Left shoulder','Right shoulder'])assert(Math.abs((await state()).values[label][2]-90)<1e-5,label+' +90° survives project reload');
await page.getByRole('button',{name:'Reset',exact:true}).click();
console.log('Positive 90-degree raise survives save/reload');



// Regression: the lower leg must rotate about its own knee, even when
// a user enables IK and chooses an explicit axis. X/Y are locked hinges.
assert.equal(await page.locator('#ik').isChecked(),false);
await page.getByRole('button',{name:'Left lower leg (Left knee)',exact:true}).click();
assert.equal(await page.locator('#drag-axis option[value=x]').evaluate(o=>o.disabled),true);
assert.equal(await page.locator('#drag-axis option[value=y]').evaluate(o=>o.disabled),true);
assert.equal(await page.locator('#drag-axis option[value=z]').evaluate(o=>o.disabled),false);
await page.locator('#drag-axis').selectOption('auto');
let initial=await state(),p=await point('Left knee');
let direction=await page.evaluate(()=>window.testPose.bendDirection('Left knee'));
let r=await dragTo(p,...direction);
assert.equal(r.down.drag.label,'Left knee');assert.deepStrictEqual(r.down.drag.parents,['Left knee']);
assert(r.after.values['Left knee'][0]>initial.values['Left knee'][0]+1);
assert.deepStrictEqual(r.after.rot['Left hip'],initial.rot['Left hip']);
await page.locator('#ik').check();
await page.locator('#drag-axis').selectOption('z');
p=await point('Left knee');direction=await page.evaluate(()=>window.testPose.bendDirection('Left knee'));
r=await dragTo(p,...direction);
assert.deepStrictEqual(r.down.drag.parents,['Left knee']);
assert(r.after.values['Left knee'][0]>r.down.values['Left knee'][0]+1);
assert.deepStrictEqual(r.after.rot['Left hip'],r.down.rot['Left hip']);
await page.locator('#drag-axis').selectOption('auto');
p=await point('Left knee');await page.mouse.move(...p);await page.mouse.down({button:'right'});assert.equal((await state()).drag,null);await page.mouse.move(p[0]+30,p[1]-40);await page.mouse.up({button:'right'});assert.deepStrictEqual((await state()).rot['Left hip'],r.after.rot['Left hip']);
console.log('Knee bends at its own pivot, axis locks and hip isolation verified');
await page.getByRole('button',{name:'Reset',exact:true}).click();
await page.locator('#markers').uncheck();await page.locator('#drag-axis').selectOption('z');
p=await page.evaluate(()=>window.testPose.surface('Left knee'));direction=await page.evaluate(p=>window.testPose.bendDirection('Left knee',p),p);
r=await dragTo(p,...direction);assert.equal(r.down.drag.label,'Left knee');assert.deepStrictEqual(r.down.drag.parents,['Left knee']);
assert(r.after.values['Left knee'][0]>r.down.values['Left knee'][0]+1);assert.deepStrictEqual(r.after.rot['Left hip'],r.down.rot['Left hip']);
await page.locator('#markers').check();
console.log('Lower-leg mesh itself rotates about the knee');
await page.getByRole('button',{name:'Reset',exact:true}).click();await page.locator('#drag-axis').selectOption('auto');
initial=await state();p=await point('Left wrist');r=await dragTo(p,-60,-110);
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
for(const name of ['Hips','Left upper leg (Left hip)','Right upper leg (Right hip)']){
 await page.getByRole('button',{name,exact:true}).click();
 const limits=await page.locator('#sliders input').evaluateAll(inputs=>inputs.map(o=>[o.min,o.max]));
 assert.deepStrictEqual(limits,Array(3).fill(name==='Hips'?['-45','45']:['-90','90']));
}
await page.getByRole('button',{name:'Waist',exact:true}).click();
const waistLimits=await page.locator('#sliders input').evaluateAll(inputs=>inputs.map(o=>[Number(o.min),Number(o.max)]));
assert.deepStrictEqual(waistLimits,Array(3).fill([-45,45]));
for(const value of [-90,90,0]){
 for(const axis of 'XYZ')await page.evaluate(args=>window.testPose.editAngle(...args),['Waist',axis+' rotation',value]);
 assert.deepStrictEqual((await state()).values.Waist,Array(3).fill(value/2));
}
console.log('Waist limits verified on all three axes');
async function checkRigLimits(){
 const controls=[
  ['Hips','Hips',Array(3).fill([-45,45])],
  ['Left hip','Left upper leg (Left hip)',Array(3).fill([-90,90])],
  ['Right hip','Right upper leg (Right hip)',Array(3).fill([-90,90])],
  ['Chest','Chest',Array(3).fill([-45,45])],
  ['Head','Head',Array(3).fill([-45,45])],
  ['Neck','Neck',[[-70,70],[-90,90],[-90,90]]]
 ];
 for(const side of ['Left','Right']){
  controls.push(
   [side+' shoulder',side+' upper arm ('+side+' shoulder)',[[-45,45],[-90,90],[-90,90]]],
   [side+' knee',side+' lower leg ('+side+' knee)',[[-45,45],[-45,45],[-135,0]]],
   [side+' wrist',side+' hand ('+side+' wrist)',Array(3).fill([-90,90])],
   [side+' elbow',side+' forearm ('+side+' elbow)',[[-180,180],[-90,90],[-110,45]]]
  );
 }
 for(const [label,name,ranges] of controls){
  await page.getByRole('button',{name,exact:true}).click();
  const limits=await page.locator('#sliders input').evaluateAll(inputs=>inputs.map(o=>[Number(o.min),Number(o.max)]));
  assert.deepStrictEqual(limits,ranges,label);
  if(label==='Hips')assert.equal(await page.textContent('#axis-hint'),'All three axes ±45°');
  for(const [i,[min,max]] of limits.entries()){
   for(const [value,expected] of [[-180,min],[180,max],[0,0]]){
    await page.evaluate(args=>window.testPose.editAngle(...args),[label,'XYZ'[i]+' rotation',value]);
    assert.equal((await state()).values[label][i],expected);
   }
  }
 }
 console.log((await state()).kind,'hips, chest, head, neck, upper-arm, hand, forearm and lower-leg limits verified');
}
await checkRigLimits();
await page.locator('#ik').check();await page.locator('#drag-axis').selectOption('auto');await page.locator('#markers').check();
initial=await state();p=await point('Left wrist');r=await dragTo(p,80,-110);
assert(r.down.drag.parents.includes('Left elbow'));assert(r.active.drag.error<144);assert.notDeepStrictEqual(r.after.values['Left elbow'],initial.values['Left elbow']);console.log('weighted IK angles',r.after.values['Left elbow'],r.after.values['Left shoulder']);
await page.locator('#markers').uncheck();p=await page.evaluate(()=>window.testPose.surface('Right elbow'));r=await dragTo(p,-55,-55);assert.equal(r.down.drag.label,'Right elbow');assert.notDeepStrictEqual(r.after.values['Right shoulder'],r.down.values['Right shoulder']);
await page.screenshot({path:output('poser-drag-human.png')});
await page.locator('#repair').uncheck();download=page.waitForEvent('download');await page.locator('#export').click();file=await download;await file.saveAs(output('poser-drag.stl'));assert(fs.statSync(output('poser-drag.stl')).size>1000);
console.log('export',file.suggestedFilename(),fs.statSync(output('poser-drag.stl')).size);await openLegacy('cesium');
await checkRigLimits();
assert.equal(errors.length,0);await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
