import { api } from './api.js';
import { el, messageFor } from './ui.js';

// Minha conta → aplicativo autenticador. Serve para trocar de celular ou de aplicativo:
// 1) adiciona o novo (lê o QR no aparelho novo e confirma com um código dele); 2) remove o antigo.
// O servidor nunca deixa remover o último e, ao remover, encerra todas as sessões. Só createElement/textContent.

export const dateText = (iso) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('pt-BR') : null;
};

function button(text, onClick, cls) {
  const b = el('button', { type: 'button', text, ...(cls ? { class: cls } : {}) });
  b.addEventListener('click', async () => {
    b.disabled = true;
    try { await onClick(); } finally { b.disabled = false; }
  });
  return b;
}

function codeInput(id) {
  return el('input', { id, name: id, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', pattern: '[0-9]{6}', placeholder: '000000', class: 'code-input' });
}

export function accountView({ error, guard, onSignedOut }) {
  const box = el('div', { class: 'account' }, el('p', { class: 'muted', text: 'Carregando…' }));
  const notice = el('p', { class: 'success', role: 'status' });
  const call = async (method, path, body) => {
    error.textContent = '';
    const res = await api(method, path, body);
    // 401 de código errado é só aviso; os demais 401/403 de sessão vão para o login.
    if (res.data?.error !== 'invalid_code' && guard(res)) return null;
    if (!res.ok) { error.textContent = messageFor(res); return null; }
    return res.data;
  };

  async function load() {
    const data = await call('GET', '/api/auth/mfa/factors');
    if (!data) { box.replaceChildren(); return; }
    render(data);
  }

  function addFlow(panel) {
    return async () => {
      notice.textContent = '';
      const data = await call('POST', '/api/auth/mfa/factors', {});
      if (!data) return;
      const code = codeInput('new-factor-code');
      const nodes = [
        el('h3', { text: 'Adicionar autenticador' }),
        el('p', { class: 'muted', text: 'No celular NOVO, abra o aplicativo autenticador (Google Authenticator, Microsoft Authenticator, Authy…), toque em adicionar e leia o QR code abaixo.' }),
      ];
      if (typeof data.qrCode === 'string' && data.qrCode.startsWith('data:image/svg+xml')) {
        nodes.push(el('img', { class: 'qr', alt: 'QR code para o aplicativo autenticador', src: data.qrCode }));
      }
      if (typeof data.secret === 'string') nodes.push(el('p', { class: 'muted', text: 'Não consegue ler o QR? Digite esta chave no aplicativo:' }), el('code', { class: 'secret', text: data.secret }));
      const confirm = button('Confirmar', async () => {
        const value = code.value.trim();
        if (!/^\d{6}$/.test(value)) { error.textContent = 'Digite o código de 6 números que aparece no aplicativo novo.'; return; }
        const ok = await call('POST', '/api/auth/mfa/factors/confirm', { code: value });
        code.value = '';
        if (!ok) return;
        notice.textContent = 'Novo autenticador adicionado. Se for trocar de celular, agora remova o antigo abaixo.';
        await load();
      });
      const cancel = button('Cancelar', async () => {
        await call('POST', '/api/auth/mfa/factors/cancel', {});
        panel.replaceChildren();
      }, 'secondary');
      nodes.push(el('label', { for: 'new-factor-code', text: 'Código de 6 números do aplicativo novo' }), code, el('div', { class: 'row' }, confirm, cancel));
      panel.replaceChildren(el('div', { class: 'card' }, ...nodes));
      code.focus();
    };
  }

  function removeFlow(factor, others, panel) {
    return () => {
      notice.textContent = '';
      const code = codeInput(`remove-code-${factor.id}`);
      let pick = null;
      const nodes = [
        el('h3', { text: `Remover ${factor.label}` }),
        el('p', { class: 'muted', text: 'Para confirmar, digite o código de um autenticador que vai CONTINUAR (por exemplo, o do celular novo). Depois de remover, todas as sessões do painel são encerradas e você entra de novo.' }),
      ];
      if (others.length > 1) {
        pick = el('select', { id: `remove-with-${factor.id}` }, ...others.map((o) => el('option', { value: o.id, text: o.label })));
        nodes.push(el('label', { for: pick.id, text: 'Código de qual autenticador?' }), pick);
      }
      const go = button('Remover e sair', async () => {
        const value = code.value.trim();
        if (!/^\d{6}$/.test(value)) { error.textContent = 'Digite o código de 6 números do autenticador que vai continuar.'; return; }
        const body = { code: value, ...(pick ? { withFactorId: pick.value } : {}) };
        const res = await call('POST', `/api/auth/mfa/factors/${encodeURIComponent(factor.id)}/remove`, body);
        code.value = '';
        if (res?.loggedOut) onSignedOut('Autenticador removido. Entre de novo usando o autenticador que ficou.');
      }, 'danger');
      nodes.push(el('label', { for: code.id, text: 'Código de 6 números' }), code,
        el('div', { class: 'row' }, go, button('Cancelar', () => panel.replaceChildren(), 'secondary')));
      panel.replaceChildren(el('div', { class: 'card' }, ...nodes));
      code.focus();
    };
  }

  function render({ factors, max }) {
    const panel = el('div');
    const rows = factors.map((f) => {
      const since = dateText(f.createdAt);
      const others = factors.filter((o) => o.id !== f.id);
      const remove = button('Remover', removeFlow(f, others, panel), 'secondary');
      if (!others.length) {
        remove.disabled = true;
        remove.title = 'Adicione outro autenticador antes de remover este.';
      }
      return el('div', { class: 'method-row' },
        el('div', { class: 'method-info' },
          el('strong', { text: f.label }),
          el('span', { class: 'muted', text: [since ? `Cadastrado em ${since}` : null, f.current ? 'usado para entrar agora' : null].filter(Boolean).join(' · ') || ' ' })),
        el('div', { class: 'row' }, remove));
    });
    const add = button('Adicionar autenticador', addFlow(panel));
    const atMax = factors.length >= max;
    if (atMax) add.disabled = true;
    box.replaceChildren(
      el('div', { class: 'card' },
        el('h3', { text: 'Aplicativo autenticador' }),
        el('p', { class: 'muted', text: 'É o código de 6 números pedido ao entrar no painel. Vai trocar de celular ou de aplicativo? Faça nesta ordem:' }),
        el('ol', { class: 'steps' },
          el('li', { text: 'Toque em "Adicionar autenticador" e leia o QR code com o celular novo.' }),
          el('li', { text: 'Depois remova o autenticador antigo.' })),
        el('p', { class: 'muted', text: 'Sempre fica pelo menos um autenticador: o painel não funciona sem a verificação em duas etapas.' }),
        ...rows,
        el('div', { class: 'row' }, add),
        ...(atMax ? [el('p', { class: 'muted', text: `Limite de ${max} autenticadores. Remova um para adicionar outro.` })] : [])),
      notice,
      panel);
  }

  load();
  return [box];
}
