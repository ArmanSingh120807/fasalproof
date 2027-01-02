import { api } from '../lib/api.js';
import { icon } from '../lib/symbols.js';
import { alertBanner, el } from '../lib/ui.js';

const LOGIN_PROFILES = {
  farmer: {
    title: 'Farmer',
    email: 'ravi.farmer@fasalproof.demo',
    description: 'Sign in to register your farm and submit a crop-damage claim.'
  },
  sahayak: {
    title: 'Sahayak',
    email: 'ravi.farmer@fasalproof.demo',
    description: 'Assisted filing mode for a local cyber cafe operator helping a farmer.'
  },
  officer: {
    title: 'Officer',
    email: 'anita.officer@fasalproof.demo',
    description: 'Sign in to review submitted claims.'
  }
};

export function renderLoginView({ onSuccess, sessionExpired, initialMode = 'farmer', switchingAccount = false, presentation = false }) {
  const mode = Object.hasOwn(LOGIN_PROFILES, initialMode) ? initialMode : 'farmer';
  const profile = LOGIN_PROFILES[mode];
  const officer = mode === 'officer';
  const local = ['localhost','127.0.0.1','[::1]'].includes(window.location.hostname);
  const environment = local ? 'Local demo' : 'Live demo';
  const wrap = el('div', { className: 'login-wrap' });
  const errorSlot = el('div');

  if (sessionExpired) {
    errorSlot.appendChild(
      alertBanner('warning', 'Session expired', 'Please sign in again to continue.')
    );
  }

  const emailInput = el('input', {
    id: 'login-email',
    type: 'email',
    name: 'email',
    required: true,
    autocomplete: officer ? 'section-officer username' : 'username',
    readOnly: presentation,
    value: profile.email
  });

  const passwordInput = el('input', {
    id: 'login-password',
    type: 'password',
    name: 'password',
    required: true,
    autocomplete: officer ? 'section-officer current-password' : 'current-password',
    placeholder: presentation ? 'Enter PIN' : 'Enter password',
    ...(presentation && { inputMode:'numeric',maxLength:1,pattern:'[0-9]',autocomplete:'one-time-code' })
  });

  const submitBtn = el('button', { type: 'submit', className: 'btn btn-primary' }, `Sign in as ${profile.title}`);

  function showActivation(message) {
    const picker=el('input',{type:'file',accept:'.html',hidden:true});
    const choose=el('button',{type:'button',className:'btn btn-secondary btn-sm',
      onClick:()=>picker.click()},'Choose presentation file');
    picker.addEventListener('change',async()=>{
      const file=picker.files?.[0];
      if (!file) return;
      choose.disabled=submitBtn.disabled=true;
      try {
        await api.activatePresentation(file);
        if (!await api.presentationActive()) {
          throw new Error('Allow cookies for this site, then choose the file again.');
        }
        if (!form.isConnected) return;
        submitBtn.disabled=false;
        form.requestSubmit();
      } catch (err) {
        submitBtn.disabled=false;
        showActivation(err.message);
      }
    });
    errorSlot.replaceChildren(alertBanner('info','Enable presentation PINs',message),
      ...(local ? [] : [picker,choose]));
  }

  const form = el(
    'form',
    {
      onSubmit: async (e) => {
        e.preventDefault();
        if (submitBtn.disabled) return;
        errorSlot.replaceChildren();
        submitBtn.disabled = true;
        submitBtn.textContent = 'Signing in...';
        const usePin = presentation || (/^\d$/.test(passwordInput.value) &&
          emailInput.value.trim().toLowerCase() === profile.email);
        try {
          const data = usePin
            ? await api.login(profile.email,passwordInput.value,mode,true)
            : await api.login(emailInput.value.trim(), passwordInput.value, officer ? 'officer' : undefined);
          await onSuccess(data.user, mode, usePin);
        } catch (err) {
          let message = err.message || 'Check your credentials.';
          if (usePin && err.code === 'INVALID_PRESENTATION') {
            if (!await api.presentationActive().catch(()=>false)) {
              showActivation(local
                ? 'Open FasalProof Presentation.html on your PC to use PINs on the live website.'
                : 'Choose FasalProof Presentation.html from your FasalProof folder once per browser session. We’ll retry your PIN automatically.');
              return;
            }
            message = 'Check the PIN for '+profile.title+' or use the corner menu to switch workspaces.';
            passwordInput.select();
          } else if (officer && err.code === 'INVALID_CREDENTIALS') {
            message = local
              ? 'Check the officer email and local password. The live site uses a separate password.'
              : 'Check the officer email and cloud password. Localhost uses a separate password.';
          }
          errorSlot.appendChild(alertBanner('error', 'Sign in failed', message));
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = `Sign in as ${profile.title}`;
        }
      }
    },
    el('div', { className: 'field' }, el('label', { for: 'login-email' }, 'Email address'), emailInput),
    el('div', { className: 'field' }, el('label', { for: 'login-password' }, presentation ? 'Presentation PIN' : 'Password'),
      el('div',{className:'password-wrap'}, passwordInput,
        el('button',{type:'button','aria-label':'Show password', onClick:e=>{
          const show = passwordInput.type === 'password';
          passwordInput.type = show ? 'text' : 'password';
          e.currentTarget.setAttribute('aria-label',show ? 'Hide password' : 'Show password');
          e.currentTarget.replaceChildren(icon(show ? 'EyeOff':'Eye'));
        }},icon('Eye')))),
    el('div', { className: 'btn-row' }, submitBtn)
  );

  wrap.appendChild(el('div',{className:'login-scene'},el('span',{className:'eyebrow'},'FasalProof'),
    el('strong',{},'Your fields, season by season.')));
  wrap.appendChild(
    el(
      'section',
      { className: 'card login-card' },
      el('span',{className:'eyebrow'},profile.title + ' portal' + (officer ? ' · ' + environment : '')),
      el('h1', {}, mode === 'farmer' ? 'Welcome back' : `${profile.title} sign in`),
      el('p', { className: 'muted' }, presentation
        ? 'Use your one-digit PIN. Switch workspaces from the corner menu.'
        : officer
        ? (local ? 'Use your local officer password.' : 'Use your cloud officer password.') +
          (switchingAccount ? ' Signing in will switch this browser to Officer.' : '')
        : profile.description),
      errorSlot,
      form,
      mode === 'sahayak'
        ? el('p', { className: 'helper-note', style: 'margin-top: 16px; margin-bottom: 0;' }, 'The farmer remains the record owner while you help complete the form.')
        : null
    )
  );

  return wrap;
}
