// @vitest-environment jsdom
/* global document, window */
import { expect, it, vi } from 'vitest';

it.each([
  ['/officer',null], ['/login?mode=officer',{id:'farmer',role:'farmer'}]
])('opens the officer sign-in at %s and routes to the queue after login',async (path,user)=>{
  vi.resetModules();
  document.body.innerHTML = '<div id="app"></div>';
  window.history.replaceState({},'',path);
  vi.spyOn(window,'scrollTo').mockImplementation(()=>{});
  const {api}=await import('../frontend/src/lib/api.js');
  const me=vi.spyOn(api,'getMe');
  if (user) me.mockResolvedValue(user);
  else me.mockRejectedValue({status:401});
  const login=vi.spyOn(api,'login').mockRejectedValueOnce({code:'INVALID_CREDENTIALS'})
    .mockResolvedValue({user:{name:'Officer',role:'officer',id:'officer'}});
  const list=vi.spyOn(api,'listClaims').mockResolvedValue({claims:[]});
  await import('../frontend/src/main.js');
  await vi.waitFor(()=>expect(document.body.textContent).toContain('Officer sign in'));
  expect(list).not.toHaveBeenCalled();
  document.querySelector('#login-password').value='test-only';
  const submit = document.querySelector('button[type="submit"]');
  submit.click();
  await vi.waitFor(()=>expect(document.body.textContent).toContain('separate password'));
  submit.click();
  await vi.waitFor(()=>expect(document.body.textContent).toContain('Officer review queue'));
  expect(login.mock.calls[0][2]).toBe('officer');
  expect(window.location.pathname).toBe('/officer');
  expect(list).toHaveBeenCalledTimes(1);
  vi.restoreAllMocks();
});
