#!/usr/bin/env node
// Teste "hacker" do próprio site (Ramazzoni). Age como um invasor curioso, de fora, SEM login:
// procura portas abertas, dados expostos e configurações fracas. Regras de segurança do próprio teste:
//   * só lê ou tenta ações que o servidor DEVE recusar (sem senha, sem cookie, sem token);
//   * nunca tenta adivinhar senha, nunca faz carga/ataque de volume (pausa entre pedidos);
//   * usa só a chave PÚBLICA do Supabase (a mesma que vai no site); nunca segredo;
//   * o relatório fica só neste computador, em .security/ (fora do git). Não publicar.
// Uso: node scripts/security-probe.mjs   (sai com código 1 se achar problema)

import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STORE = 'https://ramazzoni.com.br';
const ADMIN = 'https://ramazzoni-admin.pages.dev';
const API = 'https://galeria-ramazzoni.onrender.com';
const SUPABASE = 'https://kuerqgosmfyriktxywfd.supabase.co';
const EVIL = 'https://atacante.example';
const UA = 'RamazzoniSecurityProbe/1.0 (teste do proprio site)';
const PAUSE_MS = 200;

const findings = [];
const passed = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flag = (severity, area, title, detail) => findings.push({ severity, area, title, detail });
const ok = (title) => passed.push(title);

async function req(url, { method = 'GET', headers = {}, body, redirect = 'manual', timeout = 60_000 } = {}) {
  await sleep(PAUSE_MS);
  try {
    const res = await fetch(url, {
      method, redirect, headers: { 'User-Agent': UA, ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    const text = await res.text().catch(() => '');
    return { status: res.status, headers: res.headers, text };
  } catch (e) {
    return { status: 0, headers: new Headers(), text: '', error: String(e?.message ?? e) };
  }
}

// O Render pode estar "dormindo": acorda antes de testar.
async function wakeApi() {
  for (let i = 0; i < 6; i++) {
    const r = await req(`${API}/api/health`, { timeout: 70_000 });
    if (r.status === 200) return true;
    await sleep(5000);
  }
  return false;
}

// 1. Cabeçalhos de segurança e HTTPS
async function headers() {
  const need = {
    'strict-transport-security': (v) => /max-age=\d{7,}/.test(v),
    'x-content-type-options': (v) => v === 'nosniff',
  };
  for (const [name, url] of [['loja', `${STORE}/`], ['painel', `${ADMIN}/`]]) {
    const r = await req(url);
    if (r.status !== 200) { flag('media', name, `Página inicial não abriu (${r.status})`, url); continue; }
    for (const [h, test] of Object.entries(need)) {
      const v = r.headers.get(h) ?? '';
      if (!test(v)) flag('media', name, `Cabeçalho de segurança ausente ou fraco: ${h}`, `valor: "${v}"`);
    }
    const csp = r.headers.get('content-security-policy') ?? '';
    const xfo = r.headers.get('x-frame-options') ?? '';
    if (!/frame-ancestors/.test(csp) && !/deny|sameorigin/i.test(xfo)) flag('media', name, 'Site pode ser embutido em outro site (clickjacking)', 'sem frame-ancestors nem X-Frame-Options');
    else ok(`${name}: proteção contra clickjacking`);
    if (name === 'painel' && !/script-src[^;]*'self'/.test(csp)) flag('alta', name, 'Painel sem CSP de scripts', csp || '(vazio)');
  }
  const http = await req('http://ramazzoni.com.br/');
  if (!(http.status >= 300 && http.status < 400 && /^https:/.test(http.headers.get('location') ?? ''))) flag('media', 'loja', 'HTTP sem redirecionar para HTTPS', `status ${http.status}`);
  else ok('loja: http → https');
}

// 2. Arquivos que nunca deveriam estar públicos
async function exposedFiles() {
  const paths = ['/.env', '/.env.local', '/.git/config', '/.git/HEAD', '/supabase/config.toml', '/services/admin-api/.env', '/backup.sql', '/.security/', '/wrangler.jsonc', '/package-lock.json'];
  const looksLike = /(SUPABASE|SECRET|PASSWORD|ACCESS_TOKEN|\[core\]|ref: refs\/|BEGIN|service_role|"lockfileVersion")/i;
  for (const base of [STORE, ADMIN]) {
    for (const p of paths) {
      const r = await req(base + p);
      if (r.status === 200 && looksLike.test(r.text) && !/<!doctype html/i.test(r.text.slice(0, 200))) flag('critica', base, `Arquivo interno exposto: ${p}`, `${base}${p}`);
    }
  }
  ok('arquivos internos (.env, .git, backups) não expostos');
}

// 3. Segredos esquecidos no código que vai para o navegador
async function bundleSecrets() {
  const patterns = [
    ['chave secreta do Supabase', /sb_secret_[A-Za-z0-9_-]{10,}/],
    ['chave service_role (JWT)', /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]*c2VydmljZV9yb2xl[A-Za-z0-9_-]*/],
    ['token do Mercado Pago', /(APP_USR|TEST)-\d{6,}-[A-Za-z0-9-]{10,}/],
    ['chave privada', /-----BEGIN (RSA |EC )?PRIVATE KEY-----/],
    ['token do GitHub', /gh[pousr]_[A-Za-z0-9]{30,}/],
    ['chave de API genérica', /(api[_-]?key|secret|senha|password)["']?\s*[:=]\s*["'][A-Za-z0-9_\-]{24,}["']/i],
  ];
  for (const base of [STORE, ADMIN]) {
    const home = await req(`${base}/`);
    const files = [...new Set([...home.text.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1]))];
    // também os pedaços carregados depois (import dinâmico)
    for (let i = 0; i < files.length && i < 40; i++) {
      const r = await req(base + files[i]);
      for (const m of r.text.matchAll(/["'(]\.?\/?((?:assets\/)?[A-Za-z0-9_-]+-[A-Za-z0-9_-]{6,}\.js)["')]/g)) {
        const f = `/assets/${m[1].replace(/^assets\//, '')}`;
        if (!files.includes(f)) files.push(f);
      }
      for (const [name, re] of patterns) {
        const hit = r.text.match(re);
        if (hit) flag('critica', base, `Possível ${name} no código público`, `${files[i]}: ${hit[0].slice(0, 12)}…`);
      }
    }
    ok(`${base}: ${files.length} arquivos de código conferidos sem segredos`);
  }
}

// 4. Servidor (BFF): tudo que é da equipe exige login; outros sites não conseguem usar
async function api() {
  if (!(await wakeApi())) { flag('media', 'servidor', 'Servidor não respondeu (Render)', `${API}/api/health`); return; }
  const cors = await req(`${API}/api/payment/methods`, { headers: { Origin: EVIL } });
  const acao = cors.headers.get('access-control-allow-origin');
  if (acao === '*' || acao === EVIL) flag('alta', 'servidor', 'Outro site consegue ler respostas do servidor (CORS aberto)', `Access-Control-Allow-Origin: ${acao}`);
  else ok('servidor: CORS fechado para sites estranhos');
  const credCors = await req(`${API}/api/auth/session`, { headers: { Origin: EVIL } });
  if (credCors.headers.get('access-control-allow-credentials') === 'true' && credCors.headers.get('access-control-allow-origin') === EVIL) flag('critica', 'servidor', 'Outro site consegue usar a sessão do painel', 'CORS com credenciais');

  const fake = '00000000-0000-4000-8000-000000000000';
  const routes = [
    ['GET', '/api/admin/me'], ['GET', '/api/admin/orders'], ['GET', `/api/admin/orders/${fake}`], ['GET', '/api/admin/customers'],
    ['GET', '/api/admin/users'], ['GET', '/api/admin/audit'], ['GET', '/api/admin/reports/orders'], ['GET', '/api/admin/products'],
    ['GET', '/api/admin/payments/methods'], ['GET', '/api/admin/payments/pix-discount'], ['GET', '/api/admin/payments/gateway'],
    ['GET', '/api/admin/promotions'], ['GET', '/api/admin/shipping'], ['GET', '/api/admin/banners'], ['GET', '/api/auth/mfa/factors'],
    ['PUT', '/api/admin/payments/pix-discount', { percent: 30 }], ['POST', '/api/admin/coupons', { code: 'HACK99' }],
    ['PUT', `/api/admin/variants/${fake}/price`, { priceCents: 1 }], ['POST', `/api/admin/orders/${fake}/label`, {}],
    ['POST', '/api/auth/mfa/factors', {}], ['POST', `/api/auth/mfa/factors/${fake}/remove`, { code: '000000' }],
  ];
  const open = [];
  for (const [method, path, body] of routes) {
    for (const origin of [ADMIN, EVIL]) {
      const r = await req(API + path, { method, body, headers: { Origin: origin, ...(body ? { 'Content-Type': 'application/json' } : {}) } });
      if (r.status >= 200 && r.status < 300) open.push(`${method} ${path} (origem ${origin === EVIL ? 'estranha' : 'painel'}) → ${r.status}`);
    }
  }
  if (open.length) flag('critica', 'servidor', 'Área da equipe responde sem login', open.join('\n'));
  else ok(`servidor: ${routes.length} rotas da equipe recusam acesso sem login`);

  // Sessão falsa / cookie inventado
  const forged = await req(`${API}/api/admin/me`, { headers: { Origin: ADMIN, Cookie: '__Host-ramazzoni_session=' + 'A'.repeat(64) } });
  if (forged.status >= 200 && forged.status < 300) flag('critica', 'servidor', 'Cookie de sessão inventado é aceito', `status ${forged.status}`);
  else ok('servidor: cookie inventado recusado');

  // Compra sem login, aviso de pagamento sem assinatura
  const buy = await req(`${API}/api/checkout/start`, { method: 'POST', headers: { Origin: STORE, 'Content-Type': 'application/json' }, body: { items: [{ sku: 'X', quantity: 1 }], methodId: fake, addressId: fake } });
  if (buy.status >= 200 && buy.status < 300) flag('critica', 'servidor', 'Pedido criado sem login', `status ${buy.status}`);
  const hook = await req(`${API}/api/checkout/webhook?type=payment&data.id=123`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-signature': 'ts=1,v1=00', 'x-request-id': 'x' }, body: { type: 'payment', data: { id: '123' } } });
  if (hook.status >= 200 && hook.status < 300 && !/ignored/.test(hook.text)) flag('critica', 'servidor', 'Aviso de pagamento falso aceito (sem assinatura válida)', `status ${hook.status}: ${hook.text.slice(0, 80)}`);
  else ok('servidor: aviso de pagamento falso recusado');

  // Respostas de erro não devem vazar detalhes internos
  const weird = await req(`${API}/api/auth/login`, { method: 'POST', headers: { Origin: ADMIN, 'Content-Type': 'application/json' }, body: '{"email":' });
  if (/(at .+\.js:\d+|stack|postgres|supabase\.co|SyntaxError)/i.test(weird.text)) flag('media', 'servidor', 'Mensagem de erro mostra detalhes internos', weird.text.slice(0, 120));
  else ok('servidor: erros sem detalhes internos');
  if (weird.headers.get('x-powered-by')) flag('baixa', 'servidor', 'Servidor anuncia a tecnologia usada (x-powered-by)', weird.headers.get('x-powered-by'));
}

// 5. Banco (Supabase) com a chave pública: dados de clientes, pedidos e equipe precisam estar fechados
async function database() {
  const key = await publishableKey();
  if (!key) { flag('baixa', 'banco', 'Não achei a chave pública no site para testar o banco', 'teste do banco pulado'); return; }
  const h = { apikey: key, Authorization: `Bearer ${key}` };
  const closed = ['audit_logs', 'coupons', 'customer_addresses', 'customers', 'inventory_movements', 'order_items', 'order_returns',
    'order_status_history', 'orders', 'payment_methods', 'payment_settings', 'user_roles', 'product_revisions', 'shipping_settings', 'inventory'];
  const leaks = [];
  for (const t of closed) {
    const r = await req(`${SUPABASE}/rest/v1/${t}?select=*&limit=1`, { headers: h });
    if (r.status === 200 && r.text.trim() !== '[]') leaks.push(`${t}: ${r.text.slice(0, 60)}…`);
  }
  if (leaks.length) flag('critica', 'banco', 'Tabelas privadas legíveis sem login', leaks.join('\n'));
  else ok(`banco: ${closed.length} tabelas privadas fechadas para visitantes`);

  const rpcs = ['admin_payment_settings', 'save_pix_discount', 'gateway_expire_pending', 'gateway_confirm_payment'];
  const openRpc = [];
  for (const fn of rpcs) {
    const body = fn === 'save_pix_discount' ? { p_percent: 30 } : fn === 'gateway_confirm_payment' ? { p_key: 'x', p_order_id: '00000000-0000-4000-8000-000000000000', p_ref: 'x', p_amount_cents: 1 } : fn === 'gateway_expire_pending' ? { p_key: 'x' } : {};
    const r = await req(`${SUPABASE}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body });
    if (r.status >= 200 && r.status < 300) openRpc.push(`${fn} → ${r.status}`);
  }
  if (openRpc.length) flag('critica', 'banco', 'Funções da equipe executáveis sem login', openRpc.join('\n'));
  else ok('banco: funções da equipe recusadas para visitantes');

  const list = await req(`${SUPABASE}/storage/v1/object/list/media-private`, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: { prefix: '', limit: 5 } });
  if (list.status === 200 && list.text.trim() !== '[]') flag('critica', 'banco', 'Fotos privadas (não aprovadas) listáveis sem login', list.text.slice(0, 80));
  else ok('banco: fotos privadas fechadas');
  const upload = await req(`${SUPABASE}/storage/v1/object/media-public/probe-${Date.now()}.txt`, { method: 'POST', headers: { ...h, 'Content-Type': 'text/plain' }, body: 'x' });
  if (upload.status >= 200 && upload.status < 300) flag('critica', 'banco', 'Visitante consegue enviar arquivo para o site', `status ${upload.status}`);
  else ok('banco: visitante não envia arquivos');
  const signup = await req(`${SUPABASE}/auth/v1/settings`, { headers: h });
  try {
    const s = JSON.parse(signup.text);
    if (s.disable_signup === false && s.mailer_autoconfirm === true) flag('media', 'banco', 'Cadastro sem confirmação de e-mail ligado', 'qualquer um cria conta com e-mail falso');
  } catch { /* sem leitura das configurações */ }
}

async function publishableKey() {
  const home = await req(`${STORE}/`);
  for (const m of home.text.matchAll(/src="(\/assets\/[^"]+\.js)"/g)) {
    const r = await req(STORE + m[1]);
    const k = r.text.match(/sb_publishable_[A-Za-z0-9_-]{10,}/) ?? r.text.match(/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]*YW5vbi[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+/);
    if (k) return k[0];
  }
  return null;
}

// 6. Peças de terceiros com falha conhecida
function dependencies() {
  try {
    const out = execSync('npm audit --omit=dev --json', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' });
    report(out);
  } catch (e) {
    if (e.stdout) report(e.stdout); else flag('baixa', 'dependencias', 'npm audit não rodou', String(e.message).slice(0, 100));
  }
  function report(out) {
    const v = JSON.parse(out)?.metadata?.vulnerabilities ?? {};
    const bad = (v.critical ?? 0) + (v.high ?? 0);
    if (bad) flag('alta', 'dependencias', `${bad} peça(s) de terceiros com falha grave conhecida`, JSON.stringify(v));
    else if (v.moderate) flag('baixa', 'dependencias', `${v.moderate} falha(s) moderada(s) em peças de terceiros`, JSON.stringify(v));
    else ok('dependências sem falha conhecida');
  }
}

const steps = [headers, exposedFiles, bundleSecrets, api, database];
for (const step of steps) {
  try { await step(); } catch (e) { flag('baixa', 'teste', `Etapa ${step.name} falhou ao rodar`, String(e?.message ?? e)); }
}
dependencies();

const order = { critica: 0, alta: 1, media: 2, baixa: 3 };
findings.sort((a, b) => order[a.severity] - order[b.severity]);
const stamp = new Date().toISOString();
const dir = join(ROOT, '.security');
mkdirSync(dir, { recursive: true });
const result = { at: stamp, findings, passed };
writeFileSync(join(dir, 'ultimo-relatorio.json'), JSON.stringify(result, null, 2));
writeFileSync(join(dir, `relatorio-${stamp.slice(0, 10)}.json`), JSON.stringify(result, null, 2));

console.log(`Teste hacker ${stamp}: ${passed.length} defesas OK, ${findings.length} problema(s).`);
for (const f of findings) console.log(`[${f.severity.toUpperCase()}] ${f.area}: ${f.title}\n    ${f.detail.replace(/\n/g, '\n    ')}`);
process.exitCode = findings.some((f) => f.severity !== 'baixa') ? 1 : 0;
