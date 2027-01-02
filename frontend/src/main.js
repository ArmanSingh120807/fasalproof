import { api, setSessionExpiredHandler } from './lib/api.js';
import '@fontsource-variable/manrope';
import { icon } from './lib/symbols.js';
import './styles/portal.css';
import { alertBanner, el } from './lib/ui.js';
import { renderClaimDetailView } from './views/claim-detail.js';
import { renderClaimSubmitView } from './views/claim-submit.js';
import { renderFarmDetailView } from './views/farm-detail.js';
import { renderFarmRegisterView } from './views/farm-register.js';
import { renderFarmerDashboard } from './views/farmer-dashboard.js';
import { renderLoginView } from './views/login.js';
import { renderOfficerQueueView } from './views/officer-queue.js';
import { renderOfficerReviewView } from './views/officer-review.js';

const appRoot = document.getElementById('app');

let currentUser = null;
let sessionExpiredFlag = false;
let workspaceMode = 'farmer';
let presentation = false;

function navigate(path) {
  if (window.location.pathname + window.location.search !== path) {
    window.history.pushState({}, '', path);
  }
  renderRoute();
  window.scrollTo(0, 0);
}

window.addEventListener('popstate', () => renderRoute());

setSessionExpiredHandler(() => {
  const officer = currentUser?.role === 'officer' || isOfficerLink(new URL(window.location.href));
  currentUser = null;
  sessionExpiredFlag = true;
  navigate(officer ? '/login?mode=officer' : '/login');
});

async function handleLogout(nextMode = 'farmer', endPresentation = false) {
  try {
    if (currentUser || endPresentation) await api.logout(endPresentation);
    if (endPresentation) {
      presentation = false;
    }
  } catch {
    appRoot.querySelector('main').prepend(alertBanner('error', 'Sign out failed', 'Check your connection and try again.'));
    return;
  }
  currentUser = null;
  sessionExpiredFlag = false;
  workspaceMode = nextMode;
  window.sessionStorage.removeItem('fp_assisted');
  navigate(nextMode === 'farmer' ? '/login' : `/login?mode=${encodeURIComponent(nextMode)}`);
}

function switchWorkspace(mode) {
  if (mode === workspaceMode && currentUser) {
    if (mode !== 'officer' && isOfficerLink(new URL(window.location.href))) navigate('/');
    return;
  }
  handleLogout(mode);
}

function renderShell(contentNode, viewer = currentUser) {
  const path = window.location.pathname;
  const navButtons = [];

  if (viewer?.role === 'farmer') {
    navButtons.push(
      navBtn('Dashboard', '/', path === '/'),
      navBtn('Register farm', '/farms/new', path === '/farms/new'),
      navBtn('Report damage', '/claims/new', path === '/claims/new')
    );
  } else if (viewer?.role === 'officer') {
    navButtons.push(
      navBtn('Review queue', '/officer', path === '/officer' || path === '/')
    );
  }

  if (viewer) {
    navButtons.push(
      el(
        'button',
        { type: 'button', className: 'nav-btn sign-out', onClick: () => handleLogout('farmer',presentation) },
        presentation ? 'End presentation' : 'Sign out'
      )
    );
  }

  const menu = el(
    'details',
    { className: 'workspace-menu' },
    el('summary', { className: 'workspace-menu-trigger', title: 'Switch workspace', 'aria-label':'Switch workspace' }, icon('Menu',22)),
    el(
      'div',
      { className: 'workspace-menu-panel' },
      el('div', { className: 'workspace-menu-label' }, 'Switch workspace'),
      el('button', { type: 'button', onClick: () => switchWorkspace('farmer') }, 'Farmer'),
      el('button', { type: 'button', onClick: () => switchWorkspace('sahayak') }, 'Sahayak assisted filing'),
      el('button', { type: 'button', onClick: () => switchWorkspace('officer') }, 'Officer review'),
      presentation && el('button',{type:'button',onClick:()=>handleLogout('farmer',true)},'End presentation')
    )
  );

  const header = el(
    'header',
    { className: 'app-header' },
    el(
      'div',
      { className: 'header-inner' },
      el(
        'div',
        { className: 'brand-group' },
        el(
          'a',
          {
            href: viewer?.role === 'officer' ? '/officer' : '/',
            className: 'brand-title',
            onClick: (e) => {
              e.preventDefault();
              navigate(viewer?.role === 'officer' ? '/officer' : '/');
            }
          },
          el('span',{className:'brand-mark'}, icon('Sprout',24)), 'FasalProof'
        ),
        viewer
          ? el(
              'span',
              { className: 'role-pill' },
              workspaceMode === 'sahayak' ? 'Sahayak • assisted' : viewer.role
            )
          : null
      ),
      el('nav', { className: 'nav-bar', 'aria-label': 'Main navigation' }, navButtons),
      menu
    )
  );

  const modeNotice = viewer && workspaceMode === 'sahayak'
    ? el(
        'div',
        { className: 'mode-notice' },
        el('strong', {}, 'Sahayak assisted filing'),
        ' You are helping a farmer complete the form. This local demo keeps the signed-in farmer as the record owner.'
      )
    : null;
  const main = el('main', { className: 'shell' }, modeNotice, contentNode);
  const footer = el(
    'footer',
    { className: 'boundary-footer' },
    icon('ShieldCheck',16), 'Demo only. FasalProof records evidence for human review. It cannot establish ownership, issue insurance, file with an insurer or approve payments.'
  );

  appRoot.replaceChildren(header, main, footer);
}

function navBtn(label, targetPath, isActive) {
  return el(
    'button',
    {
      type: 'button',
      className: `nav-btn${isActive ? ' active' : ''}`,
      onClick: () => navigate(targetPath)
    },
    icon(({ '/':'LayoutDashboard','/farms/new':'MapPinned','/claims/new':'CloudRain','/officer':'ListChecks' })[targetPath],17), label
  );
}

function isOfficerLink(url) {
  return url.pathname === '/officer' || url.pathname.startsWith('/officer/') ||
    (url.pathname === '/login' && url.searchParams.get('mode') === 'officer');
}

function renderRoute() {
  const url = new URL(window.location.href);
  const path = url.pathname;

  const officer = isOfficerLink(url);
  if (!currentUser || (officer && currentUser.role !== 'officer')) {
    renderShell(
      renderLoginView({
        presentation,
        sessionExpired: sessionExpiredFlag,
        switchingAccount: Boolean(currentUser),
        initialMode: officer ? 'officer' : path === '/login' ? url.searchParams.get('mode') : 'farmer',
        onSuccess: async (user, mode, usedPin) => {
          presentation = Boolean(usedPin);
          sessionExpiredFlag = false;
          currentUser = user;
          workspaceMode = user.role === 'farmer' && mode === 'sahayak' ? 'sahayak' : user.role;
          window.sessionStorage.setItem('fp_assisted', workspaceMode === 'sahayak' ? user.id : '');
          const target = /^\/officer\/claims\/[^/]+$/.test(path) ? path : '/officer';
          navigate(user.role === 'officer' ? target : '/');
        }
      }), null
    );
    return;
  }

  if (path === '/login') {
    navigate(currentUser.role === 'officer' ? '/officer' : '/');
    return;
  }

  if (currentUser.role === 'officer') {
    const officerClaimMatch = path.match(/^\/officer\/claims\/([^/]+)$/);
    if (officerClaimMatch) {
      renderShell(renderOfficerReviewView({ claimId: officerClaimMatch[1], navigate }));
      return;
    }
    if (path === '/officer' || path === '/') {
      renderShell(renderOfficerQueueView({ user: currentUser, navigate }));
      return;
    }
    renderShell(
      alertBanner(
        'warning',
        'Officer view',
        'Farmers-only routes are not part of the officer workspace.',
        el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => navigate('/officer') }, 'Go to queue')
      )
    );
    return;
  }

  // Farmer routes (server still enforces all permissions)
  if (path.startsWith('/officer')) {
    renderShell(
      alertBanner(
        'error',
        'Access restricted',
        'Officer review tools require an officer account assigned on the server.',
        el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => navigate('/') }, 'Go to dashboard')
      )
    );
    return;
  }

  if (path === '/farms/new') {
    renderShell(renderFarmRegisterView({ user: currentUser, navigate }));
    return;
  }

  const farmDetailMatch = path.match(/^\/farms\/([^/]+)$/);
  if (farmDetailMatch) {
    renderShell(renderFarmDetailView({ farmId: farmDetailMatch[1], navigate }));
    return;
  }

  if (path === '/claims/new') {
    renderShell(
      renderClaimSubmitView({
        user: currentUser,
        preselectedFarmId: url.searchParams.get('farm_id'),
        resumeDraft: url.searchParams.get('resume') === '1',
        navigate
      })
    );
    return;
  }

  const claimDetailMatch = path.match(/^\/claims\/([^/]+)$/);
  if (claimDetailMatch) {
    renderShell(
      renderClaimDetailView({
        claimId: claimDetailMatch[1],
        justSubmitted: url.searchParams.get('receipt') === '1',
        navigate
      })
    );
    return;
  }

  renderShell(renderFarmerDashboard({ user: currentUser, navigate }));
}

async function bootstrap() {
  const launched = window.location.pathname === '/login' && window.location.hash === '#presentation';
  if (launched) window.history.replaceState({}, '', '/login');
  renderShell(el('section', { className: 'card' }, el('p', {}, 'Connecting to FasalProof...')));
  const active = api.presentationActive().catch(()=>false);
  if (launched) {
    presentation = await active;
    renderRoute();
    return;
  }
  try {
    currentUser = await api.getMe();
    workspaceMode = currentUser.role === 'farmer' && window.sessionStorage.getItem('fp_assisted') === currentUser.id
      ? 'sahayak' : currentUser.role;
  } catch (err) {
    if (err.status !== 401) {
      renderShell(
        alertBanner(
          'error',
          'API unavailable',
          err.message || 'Unable to reach FasalProof API.',
          el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: bootstrap }, 'Retry')
        )
      );
      return;
    }
    currentUser = null;
  }
  presentation = await active;
  renderRoute();
}

bootstrap();
