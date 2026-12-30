import { el, formatTimestamp } from '../lib/ui.js';
import { DIRECTIONS } from '../../../shared/constants.js';

const levels = {strong:'Strong',partial:'Partial',weak:'Weak',unclear:'Inconclusive'};

export function matchBadge(level, prefix='') {
  const text = levels[level] || 'Not assessed';
  return el('span',{className:'match-badge '+(level || 'pending')},prefix ? prefix+' · '+text : text);
}

export function reportSummary(claim,checks) {
  const ai = checks.ai?.state==='available' ? checks.ai.payload : null;
  const notes = ai?.notes_match;
  const cause = ai?.observations?.cause_match;
  const weather = checks.weather?.payload?.agreement;
  const card = (name,level,text,extra) => el('div',{className:'match-item'},
    el('strong',{},name),matchBadge(level),el('p',{},text),extra);
  return el('section',{className:'match-panel'},
    el('h3',{},'How well does the evidence match?'),
    el('p',{className:'farmer-note'},el('strong',{},'Farmer notes · '),claim.description || 'No notes provided.'),
    el('div',{className:'match-columns'},
      card('Photos & cause',cause?.level,cause?.reason || 'Run the AI comparison with consent to check for visible changes.'),
      card('Photos & notes',notes?.level,notes?.summary || 'Run the comparison to check for visible symptoms described in English.',
        notes?.items.length ? el('ul',{},notes.items.map(item=>el('li',{},
          item.sign, item.scope ? ' ('+item.scope+')' : '', ' · ',
          item.seen.join(', ') || (item.uncertain ? 'unclear view' : 'not observed')))) : null),
      card('Weather & cause',weather?.level,weather?.summary || 'Refresh the weather check for a comparison.',
        weather?.method && el('details',{},el('summary',{},'How this is rated'),el('p',{},weather.method)))),
    el('p',{className:'muted'},'These are supporting observations. Check the original photos and notes before taking action.'));
}

function manualLens(pairs) {
  const directions = DIRECTIONS.filter(d=>pairs?.[d]?.latest?.url);
  if (!directions.length) return null;
  return el('details',{className:'manual-lens'},
    el('summary',{},'Check one photo with Google Lens'),
    el('p',{},'Download a damage photo. Only upload it to Google if you have permission to share it.'),
    el('div',{className:'btn-row'},directions.map(d=>el('a',{
      href:pairs[d].latest.url,download:'damage-'+d+'.jpg',className:'btn btn-secondary btn-sm',
      'aria-label':'Download '+d+' damage photo'
    },d))),
    el('p',{},el('a',{href:'https://www.google.com/',target:'_blank',rel:'noopener noreferrer'},'Open Google'),
      ', select the camera icon, then upload the file. Compare the original scene with any results.'),
    el('small',{},'Manual results stay in Google. Record any relevant source in your review remarks.'));
}

export function webSearchPanel(duplicate,provider,onSearch,pairs) {
  const result = duplicate.payload?.web;
  const publicSamples = duplicate.payload?.publicSamples || [];
  const labels = {full:'Full image match',partial:'Partial image match',none_found:'No indexed match returned',unavailable:'Search unavailable'};
  const section = el('div',{className:'web-search'},
    el('strong',{},'Public image search'),
    publicSamples.length ? el('p',{className:'sample-match'},'Public FasalProof demo photo detected · '+publicSamples.join(', ')) : null,
    el('p',{className:'muted'},'SHA-256 checks files in FasalProof. Web search looks for copies on indexed sites. Review any matches manually.'),
    result ? el('div',{},
      el('strong',{},result.state==='flagged' ? 'Flagged for review' : result.incomplete ? 'Search incomplete' : 'No web matches returned'),
      el('ul',{},result.views.map(view=>el('li',{},el('strong',{},view.direction+' · '),labels[view.state],
        view.domains?.length ? ' · '+view.domains.join(', ') : ''))),
      el('small',{},result.provider+' · '+formatTimestamp(result.checked_at))) : null);
  const manual = manualLens(pairs);
  if (manual) section.append(manual);
  if (result && !result.incomplete && result.provider===provider) return section;
  if (!provider || !onSearch) {
    section.append(el('p',{className:'muted'},'Automatic web search is offline. You can still check individual photos manually.'));
    return section;
  }
  const consent = el('input',{type:'checkbox',id:'web-consent'});
  const run = el('button',{type:'button',disabled:true,className:'btn btn-secondary btn-sm',onClick:async()=>{
    if (!consent.checked || run.disabled) return;
    run.disabled = consent.disabled = true;
    run.textContent = 'Searching…';
    try { await onSearch(); }
    finally {
      consent.disabled = consent.checked = false;
      run.textContent = 'Search the web';
    }
  }},'Search the web');
  consent.addEventListener('change',()=>{run.disabled = !consent.checked;});
  const service = provider==='Scrappa' ? 'Scrappa and Google Lens. Each successful search uses one credit per photo.' :
    'Google Cloud Vision. Usage may incur charges.';
  section.append(el('label',{className:'checkbox-row'},consent,
    el('span',{},'I have permission to send up to four latest damage photos to '+service)),run);
  return section;
}
