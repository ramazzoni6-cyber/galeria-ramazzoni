import { formatCentsToBRL } from '../utils/Formatters.js';
import { AccountError } from '../data/AccountService.js';

// Conta do cliente. Só createElement/textContent: nada vindo do servidor é interpretado como HTML.

const STATUS = { new: 'Recebido', paid: 'Pago', preparing: 'Em separação', shipped: 'Enviado', delivered: 'Entregue', cancelled: 'Cancelado' };
const MESSAGES = {
  invalid_credentials: 'E-mail ou senha inválidos.',
  email_not_confirmed: 'Confirme seu e-mail pelo link que enviamos antes de entrar.',
  weak_password: 'Senha fraca. Use pelo menos 12 caracteres.',
  same_password: 'A nova senha precisa ser diferente da anterior.',
  rate_limited: 'Muitas tentativas. Aguarde alguns minutos.',
  over_email_send_rate_limit: 'Muitos e-mails enviados. Aguarde alguns minutos.',
  network: 'Sem conexão. Tente novamente.',
  signed_out: 'Sua sessão terminou. Entre novamente.',
  consent_required: 'É preciso aceitar a política de privacidade.',
  address_limit: 'Limite de 5 endereços.',
  staff_account: 'Contas da equipe não podem ser excluídas por aqui.',
  open_orders: 'Você tem pedido em andamento. Exclua a conta depois que ele for entregue ou cancelado.',
  signup_disabled: 'O cadastro está temporariamente fechado.',
};
const MIN_PASSWORD = 12;
let seq = 0;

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

  showSignIn() {
    const email = field('E-mail', { type: 'email', autocomplete: 'email', required: '' });
    const password = field('Senha', { type: 'password', autocomplete: 'current-password', required: '' });
    this.show(
      this.form([email.node, password.node], 'Entrar', async () => {
        await this.service.signIn(email.input.value.trim(), password.input.value);
        await this.showHome();
      }),
      this.link('Criar uma conta', () => this.showSignUp()),
      this.link('Esqueci minha senha', () => this.showForgot()));
  }

  showSignUp() {
    const email = field('E-mail', { type: 'email', autocomplete: 'email', required: '' });
    const password = field(`Senha (mínimo ${MIN_PASSWORD} caracteres)`, { type: 'password', autocomplete: 'new-password', minlength: String(MIN_PASSWORD), required: '' });
    this.show(
      this.form([email.node, password.node], 'Criar conta', async () => {
        if (password.input.value.length < MIN_PASSWORD) throw new AccountError('weak_password');
        await this.service.signUp(email.input.value.trim(), password.input.value);
        this.showSignIn();
        // Mesma resposta para e-mail novo ou já cadastrado: não revela quem tem conta.
        this.say('Se o e-mail puder ser cadastrado, enviamos um link de confirmação. Confira também o spam.');
      }),
      this.link('Já tenho conta', () => this.showSignIn()));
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

    const orders = data.orders.length
      ? data.orders.map((o) => el('div', { class: 'account-card' },
        el('strong', { text: `Pedido #${o.number} · ${o.status === 'new' && o.paymentStatus === 'pending' ? 'Aguardando pagamento' : (STATUS[o.status] ?? o.status)}` }),
        el('span', { text: `${new Date(o.createdAt).toLocaleDateString('pt-BR')} · ${formatCentsToBRL(o.totalCents)}` }),
        ...o.items.map((i) => el('span', { text: `${i.quantity} × ${i.name} · ${i.color} · ${i.size}` })),
        ...(o.trackingCode ? [el('span', { text: `Rastreio: ${o.trackingCode}` }),
          el('a', { href: 'https://rastreamento.correios.com.br/app/index.php', target: '_blank', rel: 'noopener noreferrer', text: 'Rastrear nos Correios' })] : [])))
      : [el('p', { text: 'Você ainda não tem pedidos pela conta.' })];

    const addresses = data.addresses.map((a) => {
      const remove = this.link('Excluir', () => this.run(remove, async () => {
        await this.service.deleteAddress(a.id);
        await this.showHome();
      }));
      return el('div', { class: 'account-card' },
        el('strong', { text: a.recipient }),
        el('span', { text: `${a.street}, ${a.number}${a.complement ? ` · ${a.complement}` : ''} · ${a.district}` }),
        el('span', { text: `${a.city}/${a.state} · CEP ${a.cep.replace(/(\d{5})(\d{3})/, '$1-$2')}` }),
        this.link('Editar', () => this.showAddress(a)), remove);
    });

    this.show(
      el('p', { text: `${data.profile.name} · ${data.email}` }),
      this.link('Editar meus dados', () => this.showProfile(data)),
      el('h3', { text: 'Meus pedidos' }), ...orders,
      el('h3', { text: 'Endereços' }), ...addresses,
      this.link('Adicionar endereço', () => this.showAddress(null)),
      el('h3', { text: 'Privacidade' }),
      el('a', { href: this.privacyUrl, target: '_blank', rel: 'noopener', text: 'Política de privacidade' }),
      this.link('Baixar meus dados', () => this.exportData(data)),
      this.link('Excluir minha conta', () => this.showDelete(data.email)),
      this.link('Sair', () => this.signOut()));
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
    this.show(
      this.form(inputs.map(([, f]) => f.node), 'Salvar endereço', async () => {
        await this.service.saveAddress({ id: address?.id, ...Object.fromEntries(inputs.map(([k, f]) => [k, f.input.value.trim()])) });
        await this.showHome();
      }),
      this.link('Voltar', () => this.showHome()));
  }

  exportData(data) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    el('a', { href: url, download: 'meus-dados-ramazzoni.json' }).click();
    URL.revokeObjectURL(url);
  }

  showDelete(email) {
    const password = field('Digite sua senha para confirmar', { type: 'password', autocomplete: 'current-password', required: '' });
    this.show(
      el('p', { text: 'Isso apaga o seu login e os seus dados. Pedidos já feitos são guardados sem o seu nome, por obrigação fiscal. Não dá para desfazer.' }),
      this.form([password.node], 'Excluir definitivamente', async () => {
        await this.service.signIn(email, password.input.value);
        await this.service.deleteAccount();
        this.showSignIn();
        this.say('Conta excluída.');
      }),
      this.link('Cancelar', () => this.showHome()));
  }

  async signOut() {
    await this.service.signOut();
    this.showSignIn();
  }
}
