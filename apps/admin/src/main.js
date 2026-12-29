import { api, setCsrf } from './api.js';
import { createAuthViews } from './auth.js';
import { showCatalog } from './catalog.js';
import { MESSAGES, el } from './ui.js';

const app = document.getElementById('app');
const auth = createAuthViews({ app, onStage: route });

// Link de e-mail (recuperação ou convite). O endereço é limpo na hora para o token não ficar no histórico.
function readEmailLink() {
  const p = new URLSearchParams(window.location.hash.slice(1));
  const failed = p.has('error') || p.has('error_code');
  const token = p.get('access_token');
  const type = p.get('type');
  if (!failed && !(token && (type === 'recovery' || type === 'invite'))) return null;
  window.history.replaceState(null, '', window.location.pathname);
  return failed ? { failed } : { token, invite: type === 'invite' };
}

function panel(...content) {
  document.body.classList.remove('auth-page');
  app.className = 'panel';
  app.replaceChildren(el('h1', { class: 'brand', text: 'RAMAZZONI ' }, el('span', { text: 'Administração' })), ...content);
}

function sessionLost(message) {
  setCsrf(null);
  auth.showLogin(typeof message === 'string' ? message : 'Sua sessão expirou. Entre novamente.');
}

async function logout() {
  await api('POST', '/api/auth/logout').catch(() => {});
  setCsrf(null);
  auth.showLogin();
}

async function showActive() {
  const res = await api('GET', '/api/admin/me').catch(() => null);
  if (!res) { panel(el('p', { class: 'error', text: MESSAGES.upstream_unavailable })); return; }
  if (!res.ok) { sessionLost(); return; }
  panel();
  showCatalog({ role: res.data.role, onLogout: logout, onSessionLost: sessionLost });
}

function route(stage) {
  if (stage === 'mfa_challenge') return auth.showChallenge();
  if (stage === 'mfa_enroll') return auth.showEnroll();
  if (stage === 'active') return showActive();
  return auth.showLogin();
}

(async () => {
  const link = readEmailLink();
  if (link?.token) { auth.showNewPassword(link.token, link.invite); return; }
  if (link?.failed) { auth.showLogin('O link expirou ou já foi usado. Peça um novo.'); return; }
  try {
    const res = await api('GET', '/api/auth/session');
    if (res.ok && res.data?.authenticated) {
      setCsrf(res.data.csrfToken);
      route(res.data.stage);
    } else {
      auth.showLogin();
    }
  } catch {
    auth.showLogin(MESSAGES.upstream_unavailable);
  }
})();
