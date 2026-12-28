import { api, setSessionExpiredHandler } from './lib/api.js';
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

function navigate(path) {
  if (window.location.pathname + window.location.search !== path) {
    window.history.pushState({}, '', path);
  }
  renderRoute();
}

window.addEventListener('popstate', () => renderRoute());

setSessionExpiredHandler(() => {
  currentUser = null;
  sessionExpiredFlag = true;
  navigate('/login');
});

async function handleLogout() {
  try {
    await api.logout();
  } catch {
    // Ignore logout transport errors
  }
  currentUser = null;
  sessionExpiredFlag = false;
  navigate('/login');
}

function renderShell(contentNode) {
  const path = window.location.pathname;
  const navButtons = [];

  if (currentUser?.role === 'farmer') {
    navButtons.push(
      navBtn('Dashboard', '/', path === '/'),
      navBtn('Register farm', '/farms/new', path === '/farms/new'),
      navBtn('Report damage', '/claims/new', path === '/claims/new')
    );
  } else if (currentUser?.role === 'officer') {
    navButtons.push(
      navBtn('Review queue', '/officer', path === '/officer' || path === '/')
    );
  }

  if (currentUser) {
    navButtons.push(
      el(
        'button',
        { type: 'button', className: 'nav-btn', onClick: handleLogout },
        'Sign out'
      )
    );
  }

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
            href: currentUser?.role === 'officer' ? '/officer' : '/',
            className: 'brand-title',
            onClick: (e) => {
              e.preventDefault();
              navigate(currentUser?.role === 'officer' ? '/officer' : '/');
            }
          },
          'FasalProof'
        ),
        currentUser ? el('span', { className: 'role-pill' }, currentUser.role) : null
      ),
      el('nav', { className: 'nav-bar', 'aria-label': 'Main navigation' }, navButtons)
    )
  );

  const main = el('main', { className: 'shell' }, contentNode);
  const footer = el(
    'footer',
    { className: 'boundary-footer' },
    'FasalProof MVP — Evidence-consistency and human-review demo. Does not prove legal land ownership, detect fraud with certainty, calculate crop-loss percentage, issue insurance, or approve payouts.'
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
    label
  );
}

function renderRoute() {
  const url = new URL(window.location.href);
  const path = url.pathname;

  if (!currentUser) {
    renderShell(
      renderLoginView({
        sessionExpired: sessionExpiredFlag,
        onSuccess: async (user) => {
          sessionExpiredFlag = false;
          currentUser = user;
          navigate(user.role === 'officer' ? '/officer' : '/');
        }
      })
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
  renderShell(el('section', { className: 'card' }, el('p', {}, 'Connecting to FasalProof...')));
  try {
    currentUser = await api.getMe();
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
  renderRoute();
}

bootstrap();
