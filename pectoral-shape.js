// Rest-space pectoralis major bulk for HM08 Detailed. Coordinates are metres
// in the canonical body; the field is deliberately independent of gender,
// breast size, Build and the optional surface-definition layer.
function smooth(v,a,b){
 const t=Math.max(0,Math.min(1,(v-a)/(b-a)));
 return t*t*(3-2*t);
}
export function pectoralSample(x,y,z){
 const u=Math.abs(x);
 // Two overlapping heads: broad sternocostal belly and the upper clavicular
 // portion narrowing toward the humeral insertion. The lower edge sweeps
 // upward into the anterior axillary fold; leave the sternum and armpit clear.
 const lower=.325+.065*smooth(u,.075,.168);
 const gate=smooth(u,.012,.043)*(1-smooth(u,.137,.183))
  *smooth(y,lower,lower+.045)*(1-smooth(y,.505,.558))
  *smooth(z,.042,.093);
 const sternal=.015*Math.exp(-(((u-.084)/.064)**2+((y-.421)/.078)**2));
 const clavicular=.009*Math.exp(-(((u-.096)/.069)**2+((y-(.472+.18*(u-.08)))/.046)**2));
 // Forward support only: existing breast tissue remains in front of the
 // chest wall instead of being flattened, widened or moved downward.
 return gate*(sternal+clavicular);
}
export function pectoralStrength(muscle){
 const signed=2*muscle-1;
 // Keep neutral unchanged and avoid hollowing the chest at minimum muscle.
 return signed<0?.35*signed:signed;
}
export function addPectoralBulk(rig,details,muscle){
 const strength=pectoralStrength(muscle);
 if(!strength)return;
 const {base,count,nearest}=rig;
 // Fitted helpers follow the skin, but skeleton helper/pivot records do not.
 for(let i=0;i<count;i++){
  const j=3*(nearest?.[i]??i);
  details[3*i+2]+=strength*pectoralSample(base[j],base[j+1],base[j+2]);
 }
}
