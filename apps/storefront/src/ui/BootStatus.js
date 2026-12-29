// Tela de abertura enquanto a coleção carrega do servidor. Só aparece se demorar (internet lenta),
// e em caso de falha mostra o aviso com "Tentar de novo" — nunca peças de exemplo no lugar da coleção.
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

export class BootStatus {
  constructor({ delayMs = 600 } = {}) {
    this.root = el('div', 'boot-status');
    this.root.setAttribute('role', 'status');
    this.root.setAttribute('aria-live', 'polite');
    this.root.hidden = true;
    const box = el('div', 'boot-status-box');
    const crest = document.createElement('img');
    Object.assign(crest, { src: '/brand/ramazzoni-crest.svg', alt: '', width: 96, height: 72 });
    crest.className = 'boot-status-crest';
    this.title = el('p', 'boot-status-title', 'RAMAZZONI');
    this.message = el('p', 'boot-status-message', 'Carregando a coleção…');
    this.spinner = el('span', 'boot-status-spinner');
    this.spinner.setAttribute('aria-hidden', 'true');
    this.retryBtn = el('button', 'boot-status-retry', 'Tentar de novo');
    this.retryBtn.type = 'button';
    this.retryBtn.hidden = true;
    box.append(crest, this.title, this.spinner, this.message, this.retryBtn);
    this.root.append(box);
    document.body.append(this.root);
    this.timer = setTimeout(() => { this.root.hidden = false; }, delayMs);
  }

  slow(attempt) {
    this.root.hidden = false;
    this.message.textContent = attempt > 1 ? 'A conexão está lenta. Ainda tentando…' : 'A conexão está lenta. Tentando de novo…';
  }

  failed(onRetry) {
    clearTimeout(this.timer);
    this.root.hidden = false;
    this.spinner.hidden = true;
    this.message.textContent = 'Não conseguimos carregar as peças agora. Verifique sua internet e tente de novo.';
    this.retryBtn.hidden = false;
    const retry = () => {
      window.removeEventListener('online', retry);
      this.retryBtn.hidden = true;
      this.spinner.hidden = false;
      this.message.textContent = 'Carregando a coleção…';
      onRetry();
    };
    this.retryBtn.onclick = retry;
    window.addEventListener('online', retry); // voltou a internet: tenta sozinho
    this.retryBtn.focus();
  }

  done() {
    clearTimeout(this.timer);
    this.root.remove();
  }
}
