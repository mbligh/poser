// Independent HM08 deformation controls. Macro targets are handled by the
// existing seven sliders; these detail targets can be combined with them.
const sectionNames={
 armslegs:'Arms and legs',asym:'Asymmetry',bodyshapes:'Body silhouettes',breast:'Chest and breasts',
 buttocks:'Buttocks',cheek:'Cheeks',chin:'Chin and jaw',ears:'Ears',expression:'Facial expressions',
 eyebrows:'Eyebrows',eyes:'Eyes',forehead:'Forehead',genitals:'Genitals',head:'Head',
 hip:'Hips',measure:'Body measurements',mouth:'Mouth and lips',neck:'Neck',nose:'Nose',
 pelvis:'Pelvis',stomach:'Abdomen',torso:'Torso'
};
const order=['head','neck','torso','armslegs','hip','stomach','breast','buttocks','pelvis','genitals','measure','bodyshapes','forehead','eyebrows','eyes','nose','cheek','chin','mouth','ears','expression','asym'];
const opposites=[['decr','incr'],['down','up'],['backward','forward'],['in','out'],['concave','convex'],['compress','uncompress'],['l','r']];
const sides={decr:'Decrease',incr:'Increase',in:'In',out:'Out',l:'Left',r:'Right'};
function words(name){
 return name.replace(/^bodyshapes-elvs-/, '').replace(/^fem-/,'female-').replace(/^man-/,'male-')
  .replace(/^(l|r)-/,side=>side==='l-'?'left-':'right-')
  .replace(/scale-horiz/g,'width').replace(/scale-vert/g,'height').replace(/scale-depth/g,'depth').replace(/-scale$/,'-size')
  .replace(/-trans$/,'-position').replace(/-rot$/,'-rotation').replace(/lowerarm/g,'forearm')
  .replace(/upperarm/g,'upper-arm').replace(/lowerlegs?/g,'lower-leg').replace(/upperlegs?/g,'thigh')
  .replace(/lowerlip/g,'lower-lip').replace(/upperlip/g,'upper-lip').replace(/eyefold/g,'eyelid-fold')
  .replace(/cupidsbow/g,'cupid’s-bow').replace(/-circ$/,'-circumference').replace(/-dist$/,'-distance')
  .replace(/-/g,' ').replace(/^./,s=>s.toUpperCase());
}
function controls(group,entries,prefix=''){
 const result=[],used=new Set(),names=Object.keys(entries).sort();
 for(const name of names){
  if(used.has(name))continue;
  let low=[],high=entries[name],stem=name,axis='',ends=['Neutral','Full'];
  for(const pair of opposites){
   const suffix=pair.find(x=>name.endsWith('-'+x));
   if(!suffix)continue;
   const base=name.slice(0,-suffix.length-1);
   if(pair.every(x=>Object.hasOwn(entries,base+'-'+x))){
    low=entries[base+'-'+pair[0]];high=entries[base+'-'+pair[1]];stem=base;
    ends=pair.map(x=>sides[x]||words(x));if(pair[0]!=='decr')axis=pair.join('-');pair.forEach(x=>used.add(base+'-'+x));
   }
   break;
  }
  used.add(name);
  const label=words(stem.replace(/^measure-/,'').replace(/^asymm?-/,''));
  result.push({id:group+'/'+prefix+stem+(axis?'-'+axis:''),label:label+(axis?' ('+ends.join(' / ')+')':''),low,high,ends,min:low.length?-100:0});
 }
 return result;
}
export function detailControls(groups){
 const sections=[];
 for(const group of order){
  const raw=groups[group];if(!raw)continue;
  const entries=Object.fromEntries(Object.entries(raw).map(([k,v])=>[k,[v]])),individual={};
  // Offer mirrored adjustments first and side-specific corrections separately.
  for(const name of Object.keys(raw)){
   if(!name.startsWith('l-')||!Object.hasOwn(raw,'r-'+name.slice(2)))continue;
   const other='r-'+name.slice(2),stem=name.slice(2);
   individual[name]=entries[name];individual[other]=entries[other];
   delete entries[name];delete entries[other];
   // The main Ear shape slider already supplies the mirrored pointed target.
   if(stem!=='ear-shape-pointed')entries[stem]=[raw[name],raw[other]];
  }
  const primary=controls(group,entries);
  const separate=controls(group,individual,'side/');
  sections.push({name:sectionNames[group],primary,separate});
 }
 return sections;
}
export async function loadDetails(count,bones){
 const response=await fetch('vendor/bundled/detail-shapes-v1.bin');
 if(!response.ok)throw Error('MakeHuman detail shapes missing. Update the bundled files with git pull.');
 const stream=response.body.pipeThrough(new DecompressionStream('gzip'));
 const pack=await new Response(stream).json();
 if(pack.count!==count||pack.bones!==bones)throw Error('Detail shapes do not match MakeHuman rig.');
 const sections=detailControls(pack.groups);
 const fields=new Map(sections.flatMap(s=>[...s.primary,...s.separate]).map(f=>[f.id,f]));
 const data=Object.fromEntries(Object.entries(pack.data).map(([key,offsets])=>[key,Int32Array.from(offsets)]));
 return {sections,fields,data};
}
export function detailOffsets(details,values,length){
 const result=new Float32Array(length);
 for(const [id,value] of Object.entries(values)){
  const field=details.fields.get(id);if(!field||!value)continue;
  for(const key of value<0?field.low:field.high){
   const target=details.data[key],w=Math.abs(value)/10000000;
   for(let i=0;i<target.length;i+=4){
    const p=target[i]*3;
    for(let k=0;k<3;k++)result[p+k]+=target[i+k+1]*w;
   }
  }
 }
 return result;
}
