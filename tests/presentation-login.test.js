// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://fasalproof.fasalproof-demo.workers.dev/login"}
/* global document, window */
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../frontend/src/lib/api.js';
import { renderLoginView } from '../frontend/src/views/login.js';

afterEach(()=>{
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('offers activation from the password page and retries the chosen PIN after the server recognizes the browser',async()=>{
  const user={role:'officer'};
  const onSuccess=vi.fn();
  const login=vi.spyOn(api,'login').mockRejectedValueOnce({code:'INVALID_PRESENTATION'}).mockResolvedValue({user});
  vi.spyOn(api,'presentationActive').mockResolvedValueOnce(false).mockResolvedValue(true);
  const fetchMock=vi.fn().mockResolvedValue(Response.json({active:true}));
  vi.stubGlobal('fetch',fetchMock);
  const view=renderLoginView({initialMode:'officer',onSuccess});
  document.body.append(view);
  const pin=view.querySelector('#login-password');
  pin.value='7';
  view.querySelector('[type=submit]').click();
  await vi.waitFor(()=>expect(view.textContent).toContain('Choose presentation file'));
  const picker=view.querySelector('[type=file]');
  const key='a'.repeat(64);
  const html='<form action="'+window.location.origin+'/api/auth/presentation"><input type="hidden" name="key" value="'+key+'"></form>';
  Object.defineProperty(picker,'files',{value:[{size:html.length,text:async()=>html}]});
  picker.dispatchEvent(new window.Event('change'));
  await vi.waitFor(()=>expect(onSuccess).toHaveBeenCalledWith(user,'officer',true));
  expect(login).toHaveBeenCalledTimes(2);
  expect(login).toHaveBeenLastCalledWith(view.querySelector('#login-email').value,'7','officer',true);
  expect(fetchMock.mock.calls[0][1].body.toString()).toBe('key='+key);
  expect(view.textContent).not.toContain(key);
});

it('rejects unrelated files locally',async()=>{
  const request=vi.fn();
  vi.stubGlobal('fetch',request);
  await expect(api.activatePresentation({size:10,text:async()=>'<html></html>'})).rejects.toThrow('original');
  expect(request).not.toHaveBeenCalled();
});

it('detects PIN mode in a new tab and keeps it while switching portals',async()=>{
  document.body.innerHTML='<div id="app"></div>';
  vi.spyOn(window,'scrollTo').mockImplementation(()=>{});
  vi.spyOn(api,'presentationActive').mockResolvedValue(true);
  vi.spyOn(api,'getMe').mockRejectedValue({status:401});
  await import('../frontend/src/main.js');
  await vi.waitFor(()=>expect(document.body.textContent).toContain('Presentation PIN'));
  const select=label=>[...document.querySelectorAll('.workspace-menu button')].find(b=>b.textContent===label).click();
  select('Sahayak assisted filing');
  expect(document.body.textContent).toContain('Sahayak sign in');
  select('Officer review');
  expect(document.body.textContent).toContain('Officer sign in');
  expect(document.querySelector('#login-password').maxLength).toBe(1);
});
