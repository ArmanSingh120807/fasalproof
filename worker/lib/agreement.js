import { DIRECTIONS } from '../../shared/constants.js';

// Only compare image-observable field conditions. Raw notes stay in the Worker.
const symptoms = {
  'standing water': /\b(?:standing water|water\s*log(?:ging|ged)?|flood(?:ed|ing)?|submerg\w*|puddles?|pooled water|water (?:in|on|across) the field|inundat\w*)\b/i,
  'flattened plants': /\b(?:flatten\w*|lodg(?:ed|ing)|bent|fallen|knocked down|lying flat)\b/i,
  'wilting': /\b(?:wilt\w*|droop\w*|shrivel\w*)\b/i,
  'dry soil': /\b(?:dry (?:land|soil|ground|field)|(?:soil|ground) (?:is )?(?:dry|cracked)|cracks?|cracked soil)\b/i,
  'dried plants': /\b(?:dried (?:out|up)|drying|scorched|wither\w*|(?:plants?|crop|leaves|wheat) (?:are |is )?dry|dry (?:plants?|crop|leaves|wheat))\b/i,
  'discoloration': /\b(?:yellow\w*|browning|brown leaves|discolou?r\w*)\b/i,
  'broken stems': /\b(?:broken|snapped|split) (?:stalks?|stems?|plants?|branches?)\b/i,
  'torn leaves': /\b(?:torn|shredded|punctured) leaves\b/i,
  'uprooted plants': /\buproot\w*\b/i
};

export const signNames = Object.keys(symptoms);

export function compareNotes(description, observations) {
  if (!description?.trim()) return {level:'unclear', summary:'No farmer notes supplied. Only the selected cause can be compared.', items:[]};
  const items = [];
  const clauses = description.slice(0,4000).split(/[.,;!?\n]|\b(?:but|however)\b/i);
  for (const clause of clauses) {
    // Leave uncertain or negated descriptions for the officer, rather than reversing their meaning.
    if (/\b(no|none|not|without|never|lack|absent|maybe|possibly|unsure)\b|n['’]t\b/i.test(clause)) continue;
    const named = DIRECTIONS.filter(d=>new RegExp('\\b'+d+'\\b','i').test(clause));
    const dirs = named.length ? named : DIRECTIONS;
    for (const [sign,pattern] of Object.entries(symptoms)) {
      if (!pattern.test(clause) || items.some(item=>item.sign===sign && item.scope===named.join(', '))) continue;
      const clear = dirs.filter(d=>!observations.unclear_views.includes(d));
      const seen = clear.filter(d=>observations.signs_by_direction[d].includes(sign));
      const met = named.length ? seen.length===named.length : seen.length>0;
      items.push({sign,scope:named.join(', '),seen,met,uncertain:!met && clear.length<dirs.length});
    }
  }
  if (!items.length) return {level:'unclear', summary:'No supported visual symptom could be extracted. Read the notes alongside the photos.',items};
  const count = items.filter(item=>item.met).length;
  const level = count===items.length ? 'strong' : items.some(item=>item.seen.length) ? 'partial'
    : items.some(item=>item.uncertain) ? 'unclear' : 'weak';
  return {level, items, summary:count+' of '+items.length+' recognized descriptions matched the AI observations. Unseen signs may be outside the frame.'};
}
