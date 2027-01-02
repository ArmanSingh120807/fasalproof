// @vitest-environment jsdom
/* global document */
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../frontend/src/lib/api.js';
import { renderLoginView } from '../frontend/src/views/login.js';
import { renderFarmRegisterView } from '../frontend/src/views/farm-register.js';
import { renderOfficerQueueView } from '../frontend/src/views/officer-queue.js';
import { renderChecksPanel } from '../frontend/src/components/checks-panel.js';
import { reportSummary } from '../frontend/src/components/report-match.js';
import { renderClaimSubmitView } from '../frontend/src/views/claim-submit.js';
import { evidenceRating } from '../frontend/src/components/evidence-rating.js';
import { samplePin } from '../frontend/src/lib/presentation.js';
import { planReview } from '../worker/lib/review.js';
vi.mock('../frontend/src/lib/image.js',()=>({
  computeBlobSha256: async file=>file.name, resizeImageToJpeg:async file=>file
}));

vi.mock('../frontend/src/lib/policy.js', () => ({
  readPolicy: vi.fn(async () => ({
    name:'Sunrise Farm', plot:'42/B', village:'Kharifpur', crop:'Wheat', area:'3.20',
    policy:'DEMO-FP-2026-041', season:'Rabi 2026-27', lat:'18.492800', lng:'74.485200'
  }))
}));

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('separates public sample detection, manual Lens uploads and provider-specific officer consent',async()=>{
  const onSearchWeb=vi.fn();
  const evidencePairs={East:{latest:{url:'/api/evidence/test'}}};
  const props={allowActions:true,evidencePairs,onSearchWeb,checks:{duplicate:{
    state:'none_found',payload:{publicSamples:['East']}}}};
  const offline=renderChecksPanel(props);
  expect(offline.textContent).toContain('Automatic web search is offline');
  expect(offline.querySelector('[download]').getAttribute('href')).toBe('/api/evidence/test');
  expect(offline.querySelector('[target="_blank"]').href).toBe('https://www.google.com/');
  expect(offline.querySelector('#web-consent')).toBeNull();
  expect(renderChecksPanel({...props,allowActions:false}).querySelector('.web-search')).toBeNull();
  const panel=renderChecksPanel({...props,webProvider:'Scrappa'});
  document.body.append(panel);
  expect(panel.textContent).toContain('Scrappa and Google Lens');
  expect(panel.textContent).toContain('Public FasalProof demo photo detected · East');
  const button=panel.querySelector('.web-search button');
  expect(button.disabled).toBe(true);
  panel.querySelector('#web-consent').click();
  button.click();
  await vi.waitFor(()=>expect(onSearchWeb).toHaveBeenCalledTimes(1));
  expect(button.disabled).toBe(true);
});

it('distinguishes AI and weather ratings and ignores stale photo results',()=>{
  const ai={state:'available',payload:{observations:{cause_match:{level:'weak',reason:'Other damage'}},
    notes_match:{level:'strong',summary:'Flooding',items:[{sign:'standing water',seen:['East']}]}}};
  const checks={ai,weather:{payload:{agreement:{level:'unclear',summary:'Dry season'}}}};
  const summary=reportSummary({description:'Standing water'},checks);
  expect([...summary.querySelectorAll('.match-badge')].map(b=>b.textContent)).toEqual(['Weak','Strong','Inconclusive']);
  expect(summary.textContent).toContain('standing water · East');
  ai.state='stale';
  expect(reportSummary({},checks).textContent).not.toContain('Other damage');
});

it('attaches individual samples, fills empty slots and sends the sample pin as manual',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,blob:async()=>new Blob(['demo'],{type:'image/jpeg'})})));
  vi.stubGlobal('URL',class extends URL {
    static createObjectURL(file){return 'blob:'+file.name;}
    static revokeObjectURL(){}
  });
  const navigate=vi.fn();
  const form = renderFarmRegisterView({navigate});
  document.body.append(form);
  const click = (view,label) => [...view.querySelectorAll('button')].find(b=>b.textContent===label).click();
  form.querySelector('.sample-photo-btn').click();
  await vi.waitFor(()=>expect(form.querySelectorAll('.slot-preview')).toHaveLength(1));
  click(form,'Fill empty views');
  await vi.waitFor(()=>expect(form.querySelectorAll('.slot-preview')).toHaveLength(4));
  expect(fetch).toHaveBeenCalledTimes(4);
  click(form,'Use sample location');
  expect(Number(form.querySelector('#farm-lat').value)).toBe(samplePin.lat);
  click(form,'Remove');
  expect(form.querySelectorAll('.slot-preview')).toHaveLength(3);
  vi.spyOn(api,'listFarms').mockResolvedValue({farms:[{id:'demo',name:'Sunrise Farm'}]});
  vi.spyOn(api,'getFarm').mockResolvedValue({reference_photos:[]});
  const send=vi.spyOn(api,'createClaim').mockResolvedValue({claim:{id:'test'}});
  const claim = renderClaimSubmitView({user:{id:'demo'},navigate});
  document.body.append(claim);
  await vi.waitFor(()=>expect(claim.querySelector('.sample-strip')).toBeTruthy());
  click(claim,'Use sample location');
  click(claim,'Add all 4 samples');
  await vi.waitFor(()=>expect(claim.querySelectorAll('.slot-preview')).toHaveLength(4));
  click(claim,'Submit damage claim');
  await vi.waitFor(()=>expect(send).toHaveBeenCalledTimes(1));
  const body=send.mock.calls[0][0];
  expect(body.get('gps_source')).toBe('manual');
  expect(Number(body.get('lng'))).toBe(samplePin.lng);
  expect(body.get('photo_East').name).toBe('fasalproof-demo-damage-east.jpg');
});

it('shows the officer exactly what contributed to the evidence rating',()=>{
  const rating = evidenceRating(planReview({has_pdf:1,has_pin:1,demo_photos:1},{weather:'available'}));
  expect(rating.textContent).toContain('3 / 5');
  expect(rating.textContent).toContain('AI demo photos');
  expect(rating.querySelectorAll('.met')).toHaveLength(3);
});

it('presents a single numeric field for the selected workspace only in presentation mode',async()=>{
  const login=vi.spyOn(api,'login').mockResolvedValue({user:{role:'farmer'}});
  for(const initialMode of ['farmer','sahayak','officer']){
    const view=renderLoginView({onSuccess:vi.fn(),presentation:true,initialMode});
    document.body.replaceChildren(view);
    const field=view.querySelector('#login-password');
    expect(field.inputMode).toBe('numeric');
    expect(field.maxLength).toBe(1);
    expect(view.querySelector('#login-email').readOnly).toBe(true);
    field.value='6';
    view.querySelector('[type="submit"]').click();
    await vi.waitFor(()=>expect(login).toHaveBeenLastCalledWith(view.querySelector('#login-email').value,'6',initialMode,true));
  }
  const normal=renderLoginView({onSuccess:vi.fn()});
  expect(normal.textContent).not.toContain('Presentation PIN');
  expect(normal.querySelector('#login-password').maxLength).not.toBe(1);
});

it('defaults to farmer and only shows the selected sign-in form', () => {
  const view = renderLoginView({onSuccess:vi.fn()});
  expect(view.textContent).toContain('Sign in as Farmer');
  expect(view.textContent).not.toMatch(/Officer|Sahayak/);
  view.querySelector('[aria-label="Show password"]').click();
  expect(view.querySelector('#login-password').type).toBe('text');
  expect(renderLoginView({initialMode:'officer'}).textContent).toContain('Sign in as Officer');
});

it('imports nine fields, keeps changes on removal and asks for four photos', async () => {
  vi.stubGlobal('fetch',vi.fn(async () => ({ok:true,blob:async () => new Blob(['%PDF'])})));
  const form = renderFarmRegisterView({navigate:vi.fn()});
  document.body.append(form);
  const clickText = text => [...form.querySelectorAll('button')].find(b=>b.textContent === text).click();
  clickText('Try sample');
  await vi.waitFor(() => expect(form.textContent).toContain('9 fields filled'));
  expect(fetch).toHaveBeenCalledWith('/fasalproof-sample.pdf');
  expect(form.querySelector('#farm-plot').value).toBe('42/B');
  expect(form.querySelectorAll('input[accept="image/*"]')).toHaveLength(4);
  form.querySelector('#farm-crop').value = 'Rice';
  clickText('Remove');
  expect(form.querySelector('#farm-crop').value).toBe('Rice');
  expect(form.querySelector('#farm-plot').value).toBe('');
});

it('filters review priorities and opens the selected report', async () => {
  const navigate = vi.fn();
  vi.spyOn(api,'listClaims').mockResolvedValue({claims:[
    {id:'a', status:'Submitted',review:{rank:1,label:'Check evidence',action:'Check unclear views — East'}},
    {id:'b', status:'Under review',review:{rank:2,label:'Ready to review',action:'Compare views'}}
  ]});
  const view = renderOfficerQueueView({user:{name:'Test'}, navigate});
  await vi.waitFor(() => expect(view.querySelectorAll('.queue-entry')).toHaveLength(2));
  view.querySelector('.queue-tabs').children[2].click();
  expect(view.querySelectorAll('.queue-entry')).toHaveLength(1);
  expect(view.textContent).toContain('Check unclear views — East');
  view.querySelector('.queue-entry button').click();
  expect(navigate).toHaveBeenCalledWith('/officer/claims/a');
});

it('shows the selected recipient and hides the consent box when no key is configured', () => {
  const options = {provider:'Gemini',allowActions:true,onAnalyzeAi:vi.fn()};
  const view = renderChecksPanel(options);
  expect(view.querySelector('.checkbox-row').textContent).toContain('Gemini');
  expect(view.textContent).not.toContain('DeepSeek');
  const offline = renderChecksPanel({...options,configured:false});
  expect(offline.querySelector('#ai-consent-checkbox')).toBeNull();
  expect(offline.textContent).toContain('Comparison is offline');
});

it('requires consent for DeepSeek comparison', async () => {
  const onAnalyzeAi = vi.fn();
  const view = renderChecksPanel({allowActions:true,onAnalyzeAi});
  document.body.append(view);
  const button = view.querySelector('.check-ai button');
  expect(button.disabled).toBe(true);
  view.querySelector('#ai-consent-checkbox').click();
  button.click();
  expect(onAnalyzeAi).toHaveBeenCalledWith(true);
});
