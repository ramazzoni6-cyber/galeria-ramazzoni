import { formatCentsToBRL } from '../utils/Formatters.js';
import { AccountError, deleteOptions } from '../data/AccountService.js';
import { formatCep, lookupCep } from '../data/CepService.js';

// Conta do cliente. Só createElement/textContent: nada vindo do servidor é interpretado como HTML.

const STATUS = { new: 'Recebido', paid: 'Pago', preparing: 'Em separação', shipped: 'Enviado', delivered: 'Entregue', cancelled: 'Cancelado' };
const MESSAGES = {
  invalid_credentials: 'E-mail ou senha inválidos.',
  email_not_confirmed: 'Confirme seu e-mail pelo link que enviamos antes de entrar.',
  weak_password: 'Senha fraca. Use pelo menos 6 caracteres.',
  same_password: 'A nova senha precisa ser diferente da anterior.',
  rate_limited: 'Muitas tentativas. Aguarde alguns minutos.',
  over_email_send_rate_limit: 'Muitos e-mails enviados. Aguarde alguns minutos.',
  network: 'Sem conexão. Tente novamente.',
  signed_out: 'Sua sessão terminou. Entre novamente.',
  consent_required: 'É preciso aceitar a política de privacidade.',
  address_limit: 'Limite de 5 endereços.',
  staff_account: 'Contas da equipe não podem ser excluídas por aqui.',
  open_orders: 'Você tem pedido ou devolução em andamento. Exclua a conta depois que terminar.',
  return_exists: 'Você já fez uma solicitação para este pedido.',
  return_not_allowed: 'O prazo para pedir a devolução deste pedido terminou.',
  signup_disabled: 'O cadastro está temporariamente fechado.',
  oauth_expired: 'O login com o Google demorou demais. Tente de novo.',
};
const MIN_PASSWORD = 6;
const TRACK = ['Recebido', 'Pago', 'Em separação', 'Enviado', 'Entregue'];
const REACH = { new: 1, paid: 2, preparing: 3, shipped: 4, delivered: 5 };
const TABS = ['Meus pedidos', 'Endereços', 'Meus dados', 'Privacidade'];

// Textos da solicitação do cliente, por tipo e situação.
const RETURN_TEXT = {
  cancel: {
    requested: ['Cancelamento solicitado', 'Estamos analisando. O reembolso é feito assim que aprovarmos.'],
    rejected: ['Cancelamento não aprovado', ''],
  },
  return: {
    requested: ['Devolução solicitada', 'Vamos mostrar aqui como enviar a peça de volta. O custo da devolução é por nossa conta.'],
    received: ['Peça recebida', 'Estamos conferindo a peça para liberar o reembolso.'],
    rejected: ['Devolução não aprovada', ''],
  },
};
const dateBR = (v) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T12:00:00` : v).toLocaleDateString('pt-BR');

export function orderLabel(o) {
  if (o.paymentStatus === 'refunded') return 'Reembolsado';
  return o.status === 'new' && o.paymentStatus === 'pending' ? 'Aguardando pagamento' : (STATUS[o.status] ?? o.status);
}
let seq = 0;
const GOOGLE_FAILED = 'O login com o Google não foi concluído. Tente de novo.';

// Logotipo do Google (as quatro cores oficiais), montado sem innerHTML.
function googleIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('aria-hidden', 'true');
  for (const [fill, d] of [
    ['#EA4335', 'M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z'],
    ['#4285F4', 'M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z'],
    ['#FBBC05', 'M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z'],
    ['#34A853', 'M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z'],
  ]) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('fill', fill);
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  node.append(...children);
  return node;
}

function field(label, attrs = {}) {
  const id = `acc-${++seq}`;
  const input = el('input', { id, ...attrs });
  return { input, node: el('div', { class: 'account-field' }, el('label', { for: id, text: label }), input) };
}

export class AccountPanel {
  constructor({ container, service, privacyUrl, onOpenStateChange }) {
    this.container = container;
    this.service = service;
    this.privacyUrl = privacyUrl;
    this.onOpenStateChange = onOpenStateChange;
    this.opened = false;
    this.returnFocusEl = null;
    this.body = null;

    window.addEventListener('keydown', (event) => {
      if (!this.opened) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        this.close();
      } else if (event.key === 'Tab') {
        // Mantém o foco dentro da janela.
        const items = [...this.container.querySelectorAll('button, input, a[href]')].filter((n) => !n.disabled);
        if (!items.length) return;
        const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); items[0].focus(); }
      }
    });
  }

  isOpen() {
    return this.opened;
  }

  open(view) {
    if (!this.opened) this.returnFocusEl = document.activeElement;
    this.opened = true;
    this.onOpenStateChange?.(true);
    this.renderShell();
    if (view) view();
    else if (this.service.hasSession()) this.showHome();
    else this.showSignIn();
  }

  close() {
    if (!this.opened) return;
    this.opened = false;
    this.container.replaceChildren();
    this.onOpenStateChange?.(false);
    this.returnFocusEl?.focus?.();
  }

  renderShell() {
    const closeBtn = el('button', { type: 'button', class: 'modal-close-btn', 'aria-label': 'Fechar conta', text: '✕' });
    closeBtn.addEventListener('click', () => this.close());
    this.body = el('div', { class: 'modal-body account-body' });
    this.message = el('p', { class: 'account-message', role: 'status' });
    const panel = el('div', { class: 'modal-panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'account-title' },
      el('div', { class: 'modal-header' }, el('h2', { id: 'account-title', class: 'modal-title', text: 'Minha conta' }), closeBtn),
      this.body);
    const backdrop = el('div', { class: 'modal-backdrop' }, panel);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) this.close(); });
    this.container.replaceChildren(backdrop);
    closeBtn.focus();
  }

  show(...nodes) {
    if (!this.opened) return;
    this.message.textContent = '';
    this.body.replaceChildren(this.message, ...nodes);
    this.body.querySelector('input')?.focus();
  }

  say(text, isError = false) {
    this.message.textContent = text;
    this.message.classList.toggle('is-error', isError);
  }

  async run(button, task) {
    if (button) button.disabled = true;
    this.say('');
    try {
      await task();
    } catch (e) {
      const code = e instanceof AccountError ? e.code : '';
      if (code === 'signed_out') this.showSignIn();
      this.say(MESSAGES[code] ?? 'Não foi possível concluir. Confira os campos e tente novamente.', true);
    } finally {
      if (button) button.disabled = false;
    }
  }

  form(fields, submitText, onSubmit) {
    const submit = el('button', { type: 'submit', class: 'btn btn-gold', text: submitText });
    const form = el('form', { class: 'account-form' }, ...fields, submit);
    form.addEventListener('submit', (e) => { e.preventDefault(); this.run(submit, onSubmit); });
    return form;
  }

  link(text, onClick) {
    const b = el('button', { type: 'button', class: 'account-link', text });
    b.addEventListener('click', onClick);
    return b;
  }

  authTabs(active) {
    const bar = el('div', { class: 'account-tabs', role: 'tablist' });
    for (const [label, go] of [['Entrar', () => this.showSignIn()], ['Criar conta', () => this.showSignUp()]]) {
      const b = el('button', { type: 'button', role: 'tab', class: 'account-tab', 'aria-selected': String(label === active), text: label });
      b.addEventListener('click', go);
      bar.append(b);
    }
    return bar;
  }

  // Botão "Continuar com Google": aparece só quando o Google está ligado no Supabase.
  googleBlock() {
    const box = el('div', { class: 'account-google-box' });
    this.service.googleEnabled?.().then((on) => {
      if (!on || !box.isConnected) return;
      const b = el('button', { type: 'button', class: 'btn account-google' }, googleIcon(), el('span', { text: 'Continuar com Google' }));
      b.addEventListener('click', () => this.run(b, () => this.service.startGoogle()));
      box.append(b, el('p', { class: 'account-or', text: 'ou com e-mail' }));
    });
    return box;
  }

  async finishGoogle(ret) {
    this.show(el('p', { text: 'Entrando com o Google…' }));
    if (ret.error) {
      this.service.cancelGoogle();
      this.showSignIn();
      this.say(GOOGLE_FAILED, true);
      return;
    }
    try {
      const after = await this.service.finishGoogle(ret.code);
      if (after === 'delete') {
        const data = await this.service.load();
        await this.showDelete(data?.email ?? '');
        return;
      }
      await this.showHome();
    } catch (e) {
      this.showSignIn();
      this.say(MESSAGES[e?.code] ?? GOOGLE_FAILED, true);
    }
  }

  showSignIn() {
    const email = field('E-mail', { type: 'email', autocomplete: 'email', required: '' });
    const password = field('Senha', { type: 'password', autocomplete: 'current-password', required: '' });
    this.show(
      this.authTabs('Entrar'),
      el('p', { class: 'account-lead', text: 'Entre para acompanhar seus pedidos e finalizar a compra.' }),
      this.googleBlock(),
      this.form([email.node, password.node], 'Entrar', async () => {
        await this.service.signIn(email.input.value.trim(), password.input.value);
        await this.showHome();
      }),
      this.link('Esqueci minha senha', () => this.showForgot()));
  }

  showSignUp() {
    const email = field('E-mail', { type: 'email', autocomplete: 'email', required: '' });
    const password = field(`Senha (mínimo ${MIN_PASSWORD} caracteres)`, { type: 'password', autocomplete: 'new-password', minlength: String(MIN_PASSWORD), required: '' });
    this.show(
      this.authTabs('Criar conta'),
      el('ul', { class: 'account-benefits' },
        el('li', { text: 'Acompanhe seus pedidos do pagamento à entrega' }),
        el('li', { text: 'Endereços salvos para comprar mais rápido' })),
      this.googleBlock(),
      this.form([email.node, password.node], 'Criar conta', async () => {
        if (password.input.value.length < MIN_PASSWORD) throw new AccountError('weak_password');
        await this.service.signUp(email.input.value.trim(), password.input.value);
        this.showSignIn();
        // Mesma resposta para e-mail novo ou já cadastrado: não revela quem tem conta.
        this.say('Se o e-mail puder ser cadastrado, enviamos um link de confirmação. Confira também o spam.');
      }));
  }

  showForgot() {
    const email = field('E-mail da conta', { type: 'email', autocomplete: 'email', required: '' });
    this.show(
      this.form([email.node], 'Enviar link', async () => {
        await this.service.requestPasswordReset(email.input.value.trim());
        this.say('Se existir uma conta com esse e-mail, enviamos o link para criar outra senha.');
      }),
      this.link('Voltar', () => this.showSignIn()));
  }

  showNewPassword(recoveryToken) {
    const password = field(`Nova senha (mínimo ${MIN_PASSWORD} caracteres)`, { type: 'password', autocomplete: 'new-password', minlength: String(MIN_PASSWORD), required: '' });
    this.show(this.form([password.node], 'Salvar nova senha', async () => {
      if (password.input.value.length < MIN_PASSWORD) throw new AccountError('weak_password');
      await this.service.setPasswordFromRecovery(recoveryToken, password.input.value);
      this.showSignIn();
      this.say('Senha alterada. Entre com a nova senha.');
    }));
  }

  async showHome() {
    this.show(el('p', { text: 'Carregando…' }));
    let data;
    try {
      data = await this.service.load();
    } catch (e) {
      if (e.code === 'signed_out') { this.showSignIn(); return; }
      this.show(this.link('Sair', () => this.signOut()));
      this.say(MESSAGES[e.code] ?? 'Não foi possível carregar sua conta.', true);
      return;
    }
    if (!data.profile) { this.showProfile(data); return; }
    this.data = data;
    this.showTab(this.tab ?? 0);
  }

  orderCard(o) {
    const reach = REACH[o.status] ?? 0;
    const label = orderLabel(o);
    const chip = o.status === 'cancelled' ? 'is-cancelled' : o.status === 'delivered' ? 'is-done' : reach >= 2 ? 'is-active' : 'is-waiting';
    const card = el('div', { class: 'account-card order-card' },
      el('div', { class: 'order-head' },
        el('div', {}, el('strong', { text: `Pedido #${o.number}` }),
          el('span', { class: 'order-sub', text: `${new Date(o.createdAt).toLocaleDateString('pt-BR')} · ${o.items.reduce((n, i) => n + i.quantity, 0)} peça(s)` })),
        el('div', { class: 'order-head-right' }, el('span', { class: `order-chip ${chip}`, text: label }), el('span', { class: 'order-total', text: formatCentsToBRL(o.totalCents) }))));
    if (o.status !== 'cancelled') {
      card.append(el('ol', { class: 'order-track', 'aria-label': `Andamento: ${label}` },
        ...TRACK.map((t, i) => el('li', { class: i < reach ? 'is-reached' : '' }, el('span', { class: 'order-track-bar', 'aria-hidden': 'true' }), el('span', { text: t })))));
    }
    card.append(...o.items.map((i) => el('span', { class: 'order-item', text: `${i.quantity} × ${i.name} · ${i.color} · ${i.size}` })));
    if (o.trackingCode) {
      card.append(el('div', { class: 'order-actions' },
        el('span', { text: `Rastreio: ${o.trackingCode}` }),
        el('a', { class: 'btn btn-gold', href: 'https://rastreamento.correios.com.br/app/index.php', target: '_blank', rel: 'noopener noreferrer', text: 'Rastrear nos Correios' })));
    }
    card.append(...this.returnNodes(o));
    return card;
  }

  // Andamento da solicitação, aviso de reembolso ou o botão para pedir.
  returnNodes(o) {
    if (o.paymentStatus === 'refunded') {
      return [el('div', { class: 'order-return' }, el('strong', { text: 'Pagamento devolvido' }),
        el('span', { text: `${formatCentsToBRL(o.totalCents)} devolvidos pelo Mercado Pago${o.refundedAt ? ` em ${dateBR(o.refundedAt)}` : ''}. No cartão, o valor pode aparecer só na próxima fatura.` }))];
    }
    if (o.return) {
      const [title, text] = RETURN_TEXT[o.return.kind]?.[o.return.status] ?? ['Solicitação enviada', ''];
      return [el('div', { class: 'order-return', role: 'status' }, el('strong', { text: title }), ...(text ? [el('span', { text })] : []),
        ...(o.return.message ? [el('span', { class: 'order-return-message', text: `Mensagem da loja: ${o.return.message}` })] : []))];
    }
    if (!o.canReturn) return [];
    const row = el('div', { class: 'account-row' }, this.link(o.canReturn === 'cancel' ? 'Cancelar pedido' : 'Solicitar devolução', () => this.showReturn(o)));
    if (o.returnUntil) row.append(el('span', { class: 'order-sub', text: `Você pode pedir até ${dateBR(o.returnUntil)}.` }));
    return [row];
  }

  showReturn(o) {
    const cancel = o.canReturn === 'cancel';
    const reason = field('Motivo (opcional)', { maxlength: '300', autocomplete: 'off' });
    this.show(
      el('h3', { class: 'checkout-heading', text: `${cancel ? 'Cancelar' : 'Devolver'} o pedido #${o.number}` }),
      el('p', { class: 'account-lead', text: cancel
        ? `Seu pedido ainda não foi enviado. Depois que aprovarmos, você recebe ${formatCentsToBRL(o.totalCents)} de volta pelo Mercado Pago.`
        : `Você pode desistir da compra em até 7 dias depois de receber, sem precisar explicar o motivo. Quando a peça chegar à loja e for conferida, devolvemos ${formatCentsToBRL(o.totalCents)}, com o frete incluído.` }),
      ...(cancel ? [] : [el('p', { class: 'account-lead', text: 'Guarde a peça sem uso e com a etiqueta. As instruções de envio aparecem em Meus pedidos.' })]),
      this.form([reason.node], cancel ? 'Pedir cancelamento' : 'Pedir devolução', async () => {
        await this.service.requestReturn(o.number, reason.input.value.trim());
        this.tab = 0;
        await this.showHome();
        this.say(cancel ? 'Pedido de cancelamento enviado.' : 'Pedido de devolução enviado.');
      }),
      this.link('Voltar', () => this.showTab(0)));
  }

  showTab(index) {
    this.tab = index;
    const data = this.data;
    const nav = el('div', { class: 'account-tabs account-tabs-wide', role: 'tablist', 'aria-label': 'Seções da conta' });
    TABS.forEach((label, i) => {
      const b = el('button', { type: 'button', role: 'tab', class: 'account-tab', 'aria-selected': String(i === index), text: label });
      b.addEventListener('click', () => this.showTab(i));
      nav.append(b);
    });
    const hello = el('div', { class: 'account-hello' },
      el('span', { class: 'account-avatar', 'aria-hidden': 'true', text: (data.profile.name || '?').trim().charAt(0).toUpperCase() }),
      el('span', {}, el('span', { class: 'order-sub', text: 'Olá,' }), el('strong', { text: data.profile.name })));
    let content;
    if (index === 0) {
      content = data.orders.length ? data.orders.map((o) => this.orderCard(o)) : [el('p', { text: 'Você ainda não tem pedidos pela conta.' })];
    } else if (index === 1) {
      content = [...data.addresses.map((a) => {
        const remove = this.link('Excluir', () => this.run(remove, async () => {
          await this.service.deleteAddress(a.id);
          await this.showHome();
        }));
        return el('div', { class: 'account-card' },
          el('strong', { text: a.recipient }),
          el('span', { text: `${a.street}, ${a.number}${a.complement ? ` · ${a.complement}` : ''} · ${a.district}` }),
          el('span', { text: `${a.city}/${a.state} · CEP ${a.cep.replace(/(\d{5})(\d{3})/, '$1-$2')}` }),
          el('div', { class: 'account-row' }, this.link('Editar', () => this.showAddress(a)), remove));
      }), this.link('+ Adicionar endereço', () => this.showAddress(null))];
    } else if (index === 2) {
      content = [el('div', { class: 'account-card' }, el('strong', { text: data.profile.name }), el('span', { text: data.email }),
        ...(data.profile.phone ? [el('span', { text: data.profile.phone })] : [])),
      this.link('Editar meus dados', () => this.showProfile(data)),
      this.link('Sair da conta', () => this.signOut())];
    } else {
      content = [
        el('a', { href: this.privacyUrl, target: '_blank', rel: 'noopener', text: 'Política de privacidade' }),
        el('div', { class: 'account-card' }, el('strong', { text: 'Baixar meus dados' }), el('span', { text: 'Um arquivo com sua conta, endereços e pedidos.' }), this.link('Baixar', () => this.exportData(data))),
        el('div', { class: 'account-card' }, el('strong', { text: 'Excluir minha conta' }), el('span', { text: 'Pedidos são guardados sem o seu nome, por obrigação fiscal.' }), this.link('Excluir minha conta', () => this.showDelete(data.email)))];
    }
    this.show(hello, nav, ...content);
  }

  // Volta do Mercado Pago: tela de confirmação com o andamento do pedido.
  async showPaymentResult(number, state) {
    await this.showHome();
    if (!this.data) return;
    const order = this.data.orders.find((o) => String(o.number) === String(number));
    const ok = state !== 'falhou';
    const title = state === 'ok' ? 'Obrigado! Recebemos seu pagamento.' : state === 'pendente' ? 'Pedido recebido. Aguardando o pagamento.' : 'O pagamento não foi concluído.';
    const text = state === 'ok' ? 'A confirmação pode levar alguns instantes. Você acompanha cada etapa aqui em Minha conta.'
      : state === 'pendente' ? 'Assim que o Mercado Pago confirmar, o pedido segue para separação.'
      : 'Nenhum valor foi cobrado. Você pode tentar de novo pela sacola.';
    const follow = el('button', { type: 'button', class: 'btn btn-gold', text: 'Acompanhar meus pedidos' });
    follow.addEventListener('click', () => this.showTab(0));
    const shop = el('button', { type: 'button', class: 'btn btn-ghost', text: 'Continuar comprando' });
    shop.addEventListener('click', () => this.close());
    this.show(el('div', { class: `pay-result ${ok ? '' : 'is-failed'}` },
      el('span', { class: 'pay-result-mark', 'aria-hidden': 'true', text: ok ? '✓' : '!' }),
      el('span', { class: 'pay-result-kicker', text: `PEDIDO Nº ${number}` }),
      el('h3', { class: 'pay-result-title', text: title }),
      el('p', { text }),
      ...(order ? [this.orderCard(order)] : []),
      el('div', { class: 'account-row' }, follow, shop)));
  }

  showProfile(data) {
    const name = field('Nome completo', { autocomplete: 'name', maxlength: '120', required: '' });
    const phone = field('Telefone (opcional)', { type: 'tel', autocomplete: 'tel', maxlength: '20' });
    name.input.value = data.profile?.name ?? '';
    phone.input.value = data.profile?.phone ?? '';
    const fields = [name.node, phone.node];
    let accept = null;
    if (!data.profile) {
      accept = el('input', { type: 'checkbox', id: 'acc-consent', required: '' });
      fields.push(el('div', { class: 'account-check' }, accept,
        el('label', { for: 'acc-consent', text: 'Li e aceito a política de privacidade.' }),
        el('a', { href: this.privacyUrl, target: '_blank', rel: 'noopener', text: 'Ler' })));
    }
    this.show(
      this.form(fields, 'Salvar', async () => {
        await this.service.saveProfile({ name: name.input.value, phone: phone.input.value.trim(), acceptPrivacy: accept ? accept.checked : true });
        await this.showHome();
      }),
      data.profile ? this.link('Voltar', () => this.showHome()) : this.link('Sair', () => this.signOut()));
  }

  showAddress(address) {
    const spec = [
      ['recipient', 'Quem recebe', { autocomplete: 'name', maxlength: '120' }],
      ['cep', 'CEP', { autocomplete: 'postal-code', inputmode: 'numeric', pattern: '\\d{5}-?\\d{3}', maxlength: '9' }],
      ['street', 'Rua', { autocomplete: 'address-line1', maxlength: '120' }],
      ['number', 'Número', { maxlength: '20' }],
      ['complement', 'Complemento (opcional)', { autocomplete: 'address-line2', maxlength: '60' }],
      ['district', 'Bairro', { maxlength: '80' }],
      ['city', 'Cidade', { autocomplete: 'address-level2', maxlength: '80' }],
      ['state', 'UF', { autocomplete: 'address-level1', maxlength: '2', pattern: '[A-Za-z]{2}' }],
    ];
    const inputs = spec.map(([key, label, attrs]) => {
      const f = field(label, key === 'complement' ? attrs : { ...attrs, required: '' });
      f.input.value = address?.[key] ?? '';
      return [key, f];
    });
    this.cepAutofill(Object.fromEntries(inputs));
    this.show(
      this.form(inputs.map(([, f]) => f.node), 'Salvar endereço', async () => {
        await this.service.saveAddress({ id: address?.id, ...Object.fromEntries(inputs.map(([k, f]) => [k, f.input.value.trim()])) });
        await this.showHome();
      }),
      this.link('Voltar', () => this.showHome()));
  }

  // Digitou os 8 números do CEP: busca e preenche rua, bairro, cidade e UF. Não apaga o que a pessoa escreveu.
  cepAutofill(f, lookup = lookupCep) {
    const cep = f.cep.input;
    const hint = el('p', { class: 'account-hint', role: 'status', 'aria-live': 'polite' });
    const help = el('a', { class: 'account-hint-link', href: 'https://buscacepinter.correios.com.br/app/endereco/index.php', target: '_blank', rel: 'noopener noreferrer', text: 'Não sei meu CEP' });
    f.cep.node.append(hint, help);
    const keys = ['street', 'district', 'city', 'state'];
    const filled = new Map(); // valores que o próprio CEP preencheu (podem ser trocados por outra busca)
    let last = '';
    let seqNo = 0;
    const run = async () => {
      cep.value = formatCep(cep.value);
      const digits = cep.value.replace(/\D/g, '');
      if (digits.length !== 8) { last = ''; hint.textContent = ''; return; }
      if (digits === last) return;
      last = digits;
      const mine = ++seqNo;
      hint.textContent = 'Buscando endereço…';
      let found = null;
      try {
        found = await lookup(digits);
      } catch {
        if (mine === seqNo) hint.textContent = 'Não foi possível buscar o CEP agora. Preencha o endereço.';
        last = '';
        return;
      }
      if (mine !== seqNo || !this.opened) return;
      if (!found) { hint.textContent = 'CEP não encontrado. Confira os números ou preencha o endereço.'; return; }
      for (const k of keys) {
        const input = f[k].input;
        if (!found[k]) continue;
        if (input.value.trim() === '' || input.value === filled.get(k)) { input.value = found[k]; filled.set(k, found[k]); }
      }
      hint.textContent = found.street ? 'Endereço encontrado. Confira e preencha o número.' : 'Cidade encontrada. Preencha a rua e o bairro.';
      (found.street ? f.number : f.street).input.focus();
    };
    cep.addEventListener('input', run);
    cep.addEventListener('change', run);
  }

  exportData(data) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    el('a', { href: url, download: 'meus-dados-ramazzoni.json' }).click();
    URL.revokeObjectURL(url);
  }

  async showDelete(email) {
    const warning = el('p', { text: 'Isso apaga o seu login e os seus dados. Pedidos já feitos são guardados sem o seu nome, por obrigação fiscal. Não dá para desfazer.' });
    const cancel = this.link('Cancelar', () => this.showHome());
    this.show(el('p', { text: 'Carregando…' }));
    let opts;
    try {
      opts = deleteOptions(await this.service.getUser());
    } catch (e) {
      this.show(warning, cancel);
      this.say(MESSAGES[e?.code] ?? 'Não foi possível carregar sua conta.', true);
      return;
    }
    const done = () => { this.showSignIn(); this.say('Conta excluída.'); };
    const parts = [];
    if (opts.googleFresh) {
      // Acabou de confirmar no Google: falta só o "sim" final.
      const ok = el('input', { type: 'checkbox', id: 'acc-delete-ok', required: '' });
      parts.push(el('p', { class: 'account-lead', text: 'Você confirmou pelo Google.' }),
        this.form([el('div', { class: 'account-check' }, ok, el('label', { for: 'acc-delete-ok', text: 'Entendo que a exclusão não pode ser desfeita.' }))], 'Excluir definitivamente', async () => {
          if (!ok.checked) return;
          await this.service.deleteAccount();
          done();
        }));
    } else if (opts.google) {
      const b = el('button', { type: 'button', class: 'btn account-google' }, googleIcon(), el('span', { text: 'Confirmar com o Google' }));
      b.addEventListener('click', () => this.run(b, () => this.service.startGoogle(undefined, 'delete')));
      parts.push(el('p', { class: 'account-lead', text: 'Para sua segurança, confirme que é você entrando de novo com o Google.' }), b);
    }
    if (opts.password && !opts.googleFresh) {
      const password = field('Digite sua senha para confirmar', { type: 'password', autocomplete: 'current-password', required: '' });
      if (parts.length) parts.push(el('p', { class: 'account-or', text: 'ou com a senha' }));
      parts.push(this.form([password.node], 'Excluir definitivamente', async () => {
        await this.service.signIn(email, password.input.value);
        await this.service.deleteAccount();
        done();
      }));
    }
    this.show(warning, ...parts, cancel);
  }


  async signOut() {
    await this.service.signOut();
    this.showSignIn();
  }
}
