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
export const breastVolumeVerticalId='breast/breast-volume-vert-down-up';
// Keep the conventional centred UI while using only the stock Up target.
// An absent setting (including reset) is the midpoint of the new range.
const facialCenters={
 'mouth/mouth-lowerlip-height':-30,
 'mouth/mouth-lowerlip-volume':-20,
 'mouth/mouth-scale-horiz':-20,
 'mouth/mouth-scale-vert':-20,
 'mouth/mouth-upperlip-height':-10,
 'mouth/mouth-upperlip-volume':-20,
 'nose/nose-scale-horiz':-40,
 'nose/nose-flaring':10,
 'nose/nose-compression-compress-uncompress':-10
};
export function shapeDetailOffsets(details,values,length,exclude){
 const vertical=values[breastVolumeVerticalId]||0;
 const mapped={...values,[breastVolumeVerticalId]:(vertical+100)/2};
 // Retain the original endpoints and both signed targets. Recenter each
 // slider by piecewise interpolation so zero (including an absent saved
 // value or Reset) is the requested old shape, without changing its range.
 for(const [id,center] of Object.entries(facialCenters)){
  const value=values[id]||0;
  mapped[id]=center+value*(value<0?(100+center)/100:(100-center)/100);
 }
 return detailOffsets(details,mapped,length,exclude);
}
const breastGrowthTurn=33*Math.PI/180;
export function detailOffsets(details,values,length,exclude){
 const result=new Float32Array(length);
 for(const [id,value] of Object.entries(values)){
  const field=details.fields.get(id);if(id===exclude||!field||!value)continue;
  for(const key of value<0?field.low:field.high){
   const target=details.data[key],w=Math.abs(value)/10000000;
   // Rotate only positive breast-size displacement in the sagittal
   // plane: the stock mound's mean growth is about 48 degrees down,
   // so 33 degrees of forward rotation targets about 15. The vector
   // lengths and lateral expansion are retained; shrinking is unchanged.
   const grow=key==='breast/breast-size-incr',c=Math.cos(breastGrowthTurn),s=Math.sin(breastGrowthTurn);
   for(let i=0;i<target.length;i+=4){
    const p=target[i]*3,dx=target[i+1],dy=target[i+2],dz=target[i+3];
    result[p]+=dx*w;
    result[p+1]+=(grow?dy*c+dz*s:dy)*w;
    result[p+2]+=(grow?dz*c-dy*s:dz)*w;
   }
  }
 }
 return result;
}
// Move the existing shaped breast surface around the rib cage, rather than
// applying independent displacement morphs to its outer skin. A constant
// angle is a rigid transform of each mound; only the attachment region blends.
export const breastDistanceId='breast/breast-dist';
function smooth(x,a,b){
 const t=Math.max(0,Math.min(1,(x-a)/(b-a)));
 return t*t*(3-2*t);
}
function breastDistanceAngle(value,gender,native,size){
 // The displayed -100…100 now spans the previous -150…+75,
 // so zero is the midpoint (-37.5 on the previous scale).
 // Registered shapes keep their imported zero unchanged.
 const femininity=1-gender,neutral=native?-.058*femininity:0;
 const strength=.35+.65*femininity;
 // Very large breasts have less room toward the sternum. Reduce the
 // inward end of the travel smoothly as the size control increases.
 const inward=.112*(1-.60*smooth(size,0,100));
 const previous=1.125*value-37.5;
 const travel=previous/100*(previous<0?inward:.150);
 return neutral+strength*(travel+(native?0:.375*inward));

}
// Cancel the stock size target's sideways translation at each breast peak,
// including the lateral drift induced by projecting farther from the curved
// chest wall. Blend the correction over the mound; do not remove its width.
export function stabilizeBreastGrowth(rig,layers,details,value,gender,native=true,size=0){
 if(size<=0)return;
 const target=rig.details?.data['breast/breast-size-incr'];
 if(!target)return;
 const angle=breastDistanceAngle(value,gender,native,size);
 const zeroAngle=breastDistanceAngle(value,gender,native,0);
 // At the narrow extreme retain the existing size-dependent clearance.
 const centerAngle=breastDistanceAngle(0,gender,native,0);
 const closeAngle=breastDistanceAngle(-100,gender,native,size);
 const referenceAngle=value<0?centerAngle+(closeAngle-centerAngle)*(-value/100):zeroAngle;
 const c=Math.cos(angle),s=Math.sin(angle),c0=Math.cos(referenceAngle),s0=Math.sin(referenceAngle);
 const growthC=Math.cos(breastGrowthTurn),growthS=Math.sin(breastGrowthTurn),shift={};
 const {base,count}=rig;
 for(let i=0;i<target.length;i+=4){
  const id=target[i];if(id!==8454&&id!==1782)continue;
  const j=id*3,side=Math.sign(base[j]),w=size/10000000;
  let x=base[j]+details[j],z=base[j+2]+details[j+2]-.023;
  for(const [d,k] of layers){x+=d[j]*k;z+=d[j+2]*k;}
  const oldX=x-target[i+1]*w,oldZ=z-(target[i+3]*growthC-target[i+2]*growthS)*w;
  const desired=oldX*c0+side*oldZ*s0;
  shift[side]=(desired-side*z*s)/c-x;
 }
 for(let i=0;i<target.length;i+=4){
  const id=target[i];if(id>=count)continue;
  const j=3*id,x=Math.abs(base[j]),y=base[j+1],z=base[j+2],side=Math.sign(base[j]);
  const weight=smooth(x,.005,.035)*(1-smooth(x,.119,.165))
   *smooth(y,.265,.335)*(1-smooth(y,.421,.490))*smooth(z,.025,.090)
   *smooth(Math.hypot(target[i+1],target[i+2],target[i+3]),0,3000);
  details[j]+=(shift[side]||0)*weight;
 }
}
export function moveBreastMass(rig,layers,details,value,gender,native=true,size=0){
 const angle=breastDistanceAngle(value,gender,native,size); if(!angle)return;
 const {base,count}=rig;
 for(let i=0;i<count;i++){
  const j=3*i,y=base[j+1],z=base[j+2],x=Math.abs(base[j]);
  // These are material coordinates: a size/firmness change carries the
  // breast patch along with the shaped tissue instead of losing its mask.
  const mask=smooth(y,.275,.337)*(1-smooth(y,.421,.490))
   *smooth(z,.008,.062)*(1-smooth(x,.147,.174));
  if(!mask)continue;
  let X=base[j]+details[j],Z=z+details[j+2];
  for(const [d,w] of layers){X+=d[j]*w;Z+=d[j+2]*w;}
  // The thorax is curved. Sliding around its vertical axis retains the
  // mound's radial depth and rotates its orientation with the chest wall.
  const center=.023, depth=Z-center, side=Math.sign(X);
  if(!side||depth<=0)continue;
  const theta=Math.atan2(Math.abs(X),depth);
  const blend=smooth(theta,.025,.38)*(1-smooth(theta,.83,1.48));
  const turn=side*angle*mask*blend;
  const c=Math.cos(turn),s=Math.sin(turn);
  details[j]+=X*c+depth*s-X;
  details[j+2]+=depth*c-X*s-depth;
 }
}
