import { api } from '../lib/api.js';
import { alertBanner, el } from '../lib/ui.js';

export function renderLoginView({ onSuccess, sessionExpired }) {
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
    autocomplete: 'username',
    placeholder: 'e.g. ravi.farmer@fasalproof.demo'
  });

  const passwordInput = el('input', {
    id: 'login-password',
    type: 'password',
    name: 'password',
    required: true,
    autocomplete: 'current-password',
    placeholder: 'Enter password'
  });

  const submitBtn = el('button', { type: 'submit', className: 'btn btn-primary' }, 'Sign in');

  const form = el(
    'form',
    {
      onSubmit: async (e) => {
        e.preventDefault();
        errorSlot.replaceChildren();
        submitBtn.disabled = true;
        submitBtn.textContent = 'Signing in...';
        try {
          const data = await api.login(emailInput.value.trim(), passwordInput.value);
          await onSuccess(data.user);
        } catch (err) {
          errorSlot.appendChild(
            alertBanner('error', 'Sign in failed', err.message || 'Check your credentials.')
          );
          submitBtn.disabled = false;
          submitBtn.textContent = 'Sign in';
        }
      }
    },
    el('div', { className: 'field' }, el('label', { for: 'login-email' }, 'Email address'), emailInput),
    el('div', { className: 'field' }, el('label', { for: 'login-password' }, 'Password'), passwordInput),
    el('div', { className: 'btn-row' }, submitBtn)
  );

  wrap.appendChild(
    el(
      'section',
      { className: 'card' },
      el('h1', {}, 'Sign in to FasalProof'),
      el(
        'p',
        { className: 'muted' },
        'Record four-direction field evidence and review crop damage claims. Your role is assigned securely on the server.'
      ),
      errorSlot,
      form,
      el(
        'p',
        { className: 'helper-note', style: 'margin-top: 16px; margin-bottom: 0;' },
        'Demo note: Farm registration creates a local record only and does not prove land ownership or issue insurance.'
      )
    )
  );

  return wrap;
}
