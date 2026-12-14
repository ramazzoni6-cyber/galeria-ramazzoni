// Telas de autenticação do painel. Só interface: quem decide o acesso é o servidor (sessão, MFA, perfil).
import { api, setCsrf } from './api.js';
import { MESSAGES, el, messageFor } from './ui.js';
import hero478 from './assets/auth/login-hero-478.webp';
import hero896 from './assets/auth/login-hero-896.webp';
import crest from './assets/auth/crest.svg';

const MIN_PASSWORD = 12;

export function createAuthViews({ app, onStage }) {
  // A fotografia é criada uma vez e reaproveitada: trocar de etapa não a baixa de novo.
  const media = el('div', { class: 'auth-media' },
    el('picture', {},
      el('source', { media: '(max-width: 899px)', srcset: hero478 }),
      el('img', { src: hero896, alt: '', width: '896', height: '1200', decoding: 'async' })),
    el('p', { class: 'auth-slogan', text: 'Muito mais que roupas.' }));
  media.querySelector('img').addEventListener('error', (ev) => ev.target.remove()); // fica o fundo neutro

  function shell(title, subtitle, ...content) {
    const heading = el('h1', { class: 'auth-title', tabindex: '-1', text: title });
    const box = el('div', { class: 'auth-box' },
      el('div', { class: 'auth-brand' },
        el('img', { src: crest, alt: '' }),
        el('p', {}, 'RAMAZZONI', el('span', { text: 'THE GALLERY / ADMIN' }))),
      heading,
      el('p', { class: 'auth-sub', text: subtitle }),
      ...content,
      el('p', { class: 'auth-foot', text: 'Acesso exclusivo à equipe Ramazzoni.' }));
    const col = el('div', { class: 'auth-col' }, box);
    document.body.classList.add('auth-page');
    app.className = 'auth';
    if (media.parentNode === app) app.firstElementChild.replaceWith(col);
    else app.replaceChildren(col, media);
    heading.focus();
  }

  function field(id, label, attrs) {
    return [el('label', { for: id, text: label }), el('input', { id, name: id, required: '', ...attrs })];
  }

  function passwordField(id, label, autocomplete) {
    const input = el('input', { id, name: id, type: 'password', autocomplete, required: '', maxlength: '256' });
    const eye = el('button', { type: 'button', class: 'auth-eye', 'aria-label': 'Mostrar senha', 'aria-pressed': 'false', 'aria-controls': id, text: 'Mostrar' });
    eye.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      eye.textContent = show ? 'Ocultar' : 'Mostrar';
      eye.setAttribute('aria-pressed', String(show));
    });
    return [el('label', { for: id, text: label }), el('div', { class: 'auth-pass' }, input, eye)];
  }

  function link(text, onClick) {
    const b = el('button', { type: 'button', class: 'auth-link', text });
    b.addEventListener('click', onClick);
    return b;
  }

  // Formulário com estado de envio, sem envio duplicado; falha de rede vira mensagem própria.
  function form(fields, label, busyLabel, action) {
    const error = el('p', { class: 'error', role: 'alert' });
    const button = el('button', { type: 'submit', class: 'auth-submit', text: label });
    const node = el('form', { novalidate: '' }, ...fields, error, button);
    node.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (button.disabled) return;
      error.textContent = '';
      const empty = [...node.querySelectorAll('input[required]')].find((i) => !i.value.trim());
      if (empty) { error.textContent = 'Preencha todos os campos.'; empty.focus(); return; }
      button.disabled = true;
      button.textContent = busyLabel;
      try {
        await action(node, (msg) => { error.textContent = msg; });
      } catch {
        error.textContent = MESSAGES.upstream_unavailable;
      } finally {
        button.disabled = false;
        button.textContent = label;
      }
    });
    return node;
  }

  function showLogin(notice = '') {
    const f = form([
      ...field('email', 'E-mail', { type: 'email', autocomplete: 'username', maxlength: '254' }),
      ...passwordField('password', 'Senha', 'current-password'),
      el('div', { class: 'auth-right' }, link('Esqueci minha senha', () => showForgot())),
    ], 'Entrar', 'Entrando…', async (node, fail) => {
      const res = await api('POST', '/api/auth/login', { email: node.email.value, password: node.password.value });
      node.password.value = '';
      if (!res.ok) { fail(messageFor(res)); return; }
      setCsrf(res.data.csrfToken);
      onStage(res.data.stage);
    });
    shell('Bem-vindo de volta.', 'Acesse seu painel administrativo.', el('p', { class: 'notice', role: 'status', text: notice }), f);
    f.email.focus();
  }

  function showForgot() {
    const notice = el('p', { class: 'notice', role: 'status' });
    const f = form(field('email', 'E-mail', { type: 'email', autocomplete: 'username', maxlength: '254' }),
      'Enviar link', 'Enviando…', async (node, fail) => {
        const res = await api('POST', '/api/auth/recover', { email: node.email.value });
        if (!res.ok) { fail(messageFor(res)); return; }
        notice.textContent = 'Se houver uma conta da equipe com esse e-mail, enviamos o link. Confira também o spam.';
      });
    shell('Esqueci minha senha', 'Enviaremos um link para criar uma nova senha.', notice, f, link('Voltar ao login', () => showLogin()));
    f.email.focus();
  }

  // Link de recuperação ou de convite: o token fica só na memória desta tela.
  function showNewPassword(token, isInvite) {
    const codeNodes = field('code', 'Código do aplicativo autenticador', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6' });
    codeNodes[1].removeAttribute('required');
    const codeBox = el('div', { hidden: '' }, ...codeNodes);
    const f = form([
      ...passwordField('password', `Nova senha (mínimo ${MIN_PASSWORD} caracteres)`, 'new-password'),
      ...passwordField('confirm', 'Repita a nova senha', 'new-password'),
      codeBox,
    ], 'Salvar senha', 'Salvando…', async (node, fail) => {
      if (node.password.value.length < MIN_PASSWORD) { fail(MESSAGES.weak_password); return; }
      if (node.password.value !== node.confirm.value) { fail('As senhas não são iguais.'); return; }
      const res = await api('POST', '/api/auth/reset', { token, password: node.password.value, code: node.code.value.trim() });
      if (res.data?.error === 'mfa_code_required') {
        codeBox.hidden = false;
        fail(MESSAGES.mfa_code_required);
        node.code.focus();
        return;
      }
      if (!res.ok) { fail(messageFor(res)); return; }
      showLogin('Senha definida. Entre com a nova senha.');
    });
    shell(isInvite ? 'Crie sua senha.' : 'Nova senha', isInvite ? 'Este é seu primeiro acesso ao painel.' : 'Escolha uma senha que você não use em outro lugar.', f, link('Cancelar', () => showLogin()));
    f.password.focus();
  }

  async function exit() {
    await api('POST', '/api/auth/logout').catch(() => {});
    setCsrf(null);
    showLogin();
  }

  function codeForm() {
    return form(field('code', 'Código de 6 dígitos', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6' }),
      'Verificar', 'Verificando…', async (node, fail) => {
        const res = await api('POST', '/api/auth/mfa/verify', { code: node.code.value.trim() });
        node.code.value = '';
        if (!res.ok) { fail(messageFor(res)); return; }
        setCsrf(res.data.csrfToken);
        onStage('active');
      });
  }

  const lostFactor = () => el('p', { class: 'auth-foot', text: 'Perdeu o autenticador? Fale com o responsável pelo sistema: a recuperação é feita de forma protegida.' });

  function showChallenge() {
    const f = codeForm();
    shell('Verificação em duas etapas', 'Informe o código do seu aplicativo autenticador.', f, link('Sair', exit), lostFactor());
    f.code.focus();
  }

  async function showEnroll() {
    const res = await api('POST', '/api/auth/mfa/enroll', {});
    if (!res.ok) { shell('Verificação em duas etapas', messageFor(res), link('Sair', exit)); return; }
    const f = codeForm();
    const nodes = [];
    // Só aceita imagem SVG em data: URI vinda do servidor.
    if (typeof res.data.qrCode === 'string' && res.data.qrCode.startsWith('data:image/svg+xml')) {
      nodes.push(el('img', { class: 'qr', alt: 'QR code para o aplicativo autenticador', src: res.data.qrCode }));
    }
    if (typeof res.data.secret === 'string') nodes.push(el('p', { class: 'muted', text: 'Chave manual:' }), el('code', { text: res.data.secret }));
    shell('Proteja sua conta.', 'Leia o QR code no aplicativo autenticador (ou digite a chave) e informe o código gerado.', ...nodes, f, link('Sair', exit));
  }

  return { showLogin, showNewPassword, showChallenge, showEnroll };
}
