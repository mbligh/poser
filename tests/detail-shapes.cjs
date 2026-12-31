const assert=require('node:assert/strict'),fs=require('node:fs'),zlib=require('node:zlib'),path=require('node:path');
(async()=>{
 const root=path.resolve(__dirname,'..');
 const mod=await import('data:text/javascript;base64,'+fs.readFileSync(path.join(root,'detail-shapes.js')).toString('base64'));
 const pack=JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(root,'vendor/bundled/detail-shapes-v1.bin'))));
 const sections=mod.detailControls(pack.groups),fields=sections.flatMap(s=>[...s.primary,...s.separate]);
 assert.equal(fields.length,new Set(fields.map(f=>f.id)).size,'duplicate control IDs');
 assert.equal(new Set(fields.flatMap(f=>[...f.low,...f.high])).size,Object.keys(pack.data).length,'unmapped targets');
 for(const [key,data] of Object.entries(pack.data)){
  assert(data.length>0&&data.length%4===0,key);
  for(let i=0;i<data.length;i+=4)assert(data[i]>=0&&data[i]<pack.count+pack.bones,key);
 }
 const details={fields:new Map(fields.map(f=>[f.id,f])),data:pack.data},length=(pack.count+pack.bones)*3;
 for(const f of fields){
  for(const value of f.min<0?[-100,100]:[100]){
   const delta=mod.detailOffsets(details,{[f.id]:value},length);
   assert(delta.some(v=>v!==0)&&delta.every(Number.isFinite),f.id);
  }
 }
 const id=mod.breastVolumeVerticalId,field=details.fields.get(id);
 assert.equal(field.min,-100);
 for(const value of [-100,-50,0,50,100]){
  const actual=mod.shapeDetailOffsets(details,{[id]:value},length);
  const expected=mod.detailOffsets(details,{[id]:(value+100)/2},length);
  assert.deepEqual(actual,expected,'Recalibrated breast volume target');
 }
 assert.deepEqual(mod.shapeDetailOffsets(details,{},length),mod.detailOffsets(details,{[id]:50},length),'Default and reset use old +50');
 const mixed={'breast/breast-size':70,[id]:-30};
 assert.deepEqual(mod.shapeDetailOffsets(details,mixed,length),mod.detailOffsets(details,{...mixed,[id]:35},length));
 console.log(fields.length+' independent controls, '+Object.keys(pack.data).length+' mapped targets and '+sections.length+' categories verified');
})().catch(e=>{console.error(e);process.exitCode=1});
