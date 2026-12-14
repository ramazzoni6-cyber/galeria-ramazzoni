// Pré-voo de produção (SOMENTE LEITURA; não faz deploy, não acessa produção).
// Uso: node scripts/preflight.mjs [--env-api <arquivo>] [--env-store <arquivo>] [--build] [--no-audit]
//   --env-api   arquivo com as variáveis do BFF que serão usadas em produção (ex.: um .env fora do git)
//   --env-store arquivo com as variáveis VITE_* da loja
//   --build     roda `npm run build` e confere que o bundle público não contém o painel nem segredos
// Saída: tabela OK/FALHA/PULADO. Código de saída 1 se houver FALHA. "PULADO" = precisa de ação humana.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const rows = [];
const add = (status, name, detail = '') => { rows.push({ status, name, detail }); };
// npm é um .cmd no Windows (precisa de shell); git é executável e recebe padrões com ( | ) sem interpretação do shell.
const run = (cmd, a) => execFileSync(cmd, a, { encoding: 'utf8', shell: cmd === 'npm' && process.platform === 'win32' });
const read = (p) => readFileSync(p, 'utf8');

function parseEnv(file) {
  const out = {};
  for (const line of read(file).split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith('#')) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

// 1. Git
try {
  const dirty = run('git', ['status', '--porcelain']).trim();
  add(dirty ? 'FALHA' : 'OK', 'Árvore git limpa (tudo commitado)', dirty.split('\n').slice(0, 3).join(' | '));
  const tracked = run('git', ['ls-files']).split('\n').filter((f) => /(^|\/)\.env($|\.local$|\.production)|\.pem$|\.key$/.test(f));
  add(tracked.length ? 'FALHA' : 'OK', 'Nenhum .env/chave rastreado pelo git', tracked.join(', '));
  const leaked = run('git', ['grep', '-nIE', '(sb_secret_[A-Za-z0-9_-]{10,}|eyJhbGciOi[A-Za-z0-9_-]{30,}\\.[A-Za-z0-9_-]{20,})', '--', ':!docs', ':!*.md', ':!package-lock.json', ':!*.test.js', ':!*.mjs']).trim();
  add(leaked ? 'FALHA' : 'OK', 'Nenhum segredo/JWT literal no código', leaked.split('\n')[0]);
} catch (e) {
  // git grep sai com 1 quando não acha: isso é o caso bom
  if (e.status === 1) add('OK', 'Nenhum segredo/JWT literal no código');
  else add('FALHA', 'Verificações git', String(e.message).slice(0, 100));
}

// 2. Supabase config (referência local; produção é configurada na plataforma e conferida à mão)
const toml = read('supabase/config.toml');
const val = (k) => new RegExp(`^${k}\\s*=\\s*(.+)$`, 'm').exec(toml)?.[1]?.trim();
// Desde a fase 11 o cliente cria conta na loja: o que protege o painel é user_roles + MFA, e o e-mail tem de ser confirmado.
add(val('enable_signup') !== 'true' || val('enable_confirmations') === 'true' ? 'OK' : 'FALHA', 'Auth: cadastro público só com e-mail confirmado');
add(val('enable_anonymous_sign_ins') === 'false' ? 'OK' : 'FALHA', 'Auth: login anônimo desabilitado');
add(Number(val('minimum_password_length')) >= 12 ? 'OK' : 'FALHA', 'Auth: senha mínima ≥ 12');
add(val('enable_refresh_token_rotation') === 'true' ? 'OK' : 'FALHA', 'Auth: rotação de refresh token');
add(Number(val('jwt_expiry')) <= 3600 ? 'OK' : 'FALHA', 'Auth: expiração do JWT ≤ 1 h');
add(/\[auth\.mfa\.totp\][^[]*enroll_enabled = true[^[]*verify_enabled = true/s.test(toml) ? 'OK' : 'FALHA', 'Auth: MFA TOTP habilitado');

// 3. Migrações contíguas e testes de banco presentes
const mig = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort();
const nums = mig.map((f) => Number(/_(\d{6})_|(\d{6})_/.exec(f.replace(/^\d{14}/, ''))?.[0]?.replace(/\D/g, '') ?? f.slice(14, 20)));
add(mig.every((f, i) => Number(f.slice(12, 14)) === i + 1) ? 'OK' : 'FALHA', `Migrações contíguas (${mig.length})`);
add(readdirSync('supabase/tests').length >= 5 ? 'OK' : 'FALHA', 'Testes pgTAP presentes');

// 4. Variáveis de produção
const apiEnv = opt('--env-api');
if (!apiEnv) add('PULADO', 'Variáveis do BFF em produção', 'informe --env-api <arquivo>');
else {
  try {
    const { loadConfig } = await import(pathToFileURL(join(process.cwd(), 'services/admin-api/src/config.js')).href);
    loadConfig({ ...parseEnv(apiEnv), ADMIN_ENV: 'production' });
    add('OK', 'Variáveis do BFF válidas para produção');
  } catch (e) { add('FALHA', 'Variáveis do BFF em produção', e.message); }
}
const storeEnv = opt('--env-store');
if (!storeEnv) add('PULADO', 'Variáveis da loja em produção', 'informe --env-store <arquivo>');
else {
  const v = parseEnv(storeEnv);
  const bad = [];
  if (!/^https:\/\/[^/\s]+$/.test(v.VITE_SUPABASE_URL ?? '')) bad.push('VITE_SUPABASE_URL deve ser https sem barra final');
  if (!v.VITE_SUPABASE_PUBLISHABLE_KEY || /secret|service/i.test(JSON.stringify(v))) bad.push('chave ausente ou parece secreta');
  add(bad.length ? 'FALHA' : 'OK', 'Variáveis da loja (VITE_*) válidas', bad.join('; '));
}

// 5. Build e bundle público
if (args.includes('--build')) {
  try {
    run('npm', ['run', 'build']);
    const dist = 'apps/storefront/dist';
    const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
    const hit = walk(dist).filter((f) => /\.(js|css|html|map)$/.test(f)).filter((f) => /service_role|sb_secret_|\/api\/admin|admin-api/.test(read(f)));
    add(hit.length ? 'FALHA' : 'OK', 'Build ok; bundle público sem painel nem segredos', hit.join(', '));
    add(walk(dist).some((f) => f.endsWith('.map')) ? 'FALHA' : 'OK', 'Sem source maps no bundle público');
  } catch (e) { add('FALHA', 'Build', String(e.message).slice(0, 120)); }
} else add('PULADO', 'Build e bundle público', 'use --build');

// 6. Dependências
if (args.includes('--no-audit')) add('PULADO', 'npm audit');
else {
  try { run('npm', ['audit', '--audit-level=moderate']); add('OK', 'npm audit sem vulnerabilidades moderadas ou maiores'); }
  catch (e) { add(/ENOTFOUND|network|EAI_AGAIN/i.test(String(e.stdout) + e.message) ? 'PULADO' : 'FALHA', 'npm audit', String(e.stdout ?? e.message).split('\n').slice(0, 2).join(' ')); }
}

// 7. Documentação obrigatória
for (const f of ['docs/HOMOLOGACAO.md', 'docs/PRODUCAO.md']) add(existsSync(f) ? 'OK' : 'FALHA', `Documento ${f}`);

// 8. Itens que só uma pessoa pode confirmar (nunca marcados como OK automaticamente)
for (const h of ['Projeto Supabase de PRODUÇÃO separado do de homologação criado', 'Backups gerenciados (PITR) ligados e restauração ensaiada', 'Primeiro administrador criado e MFA ativado', 'Decisão sobre preço nulo e dados comerciais aprovada pela Ramazzoni', 'Autorização expressa para publicar'])
  add('PULADO', `Humano: ${h}`, 'confirmar no checklist de docs/PRODUCAO.md');

const icon = { OK: 'OK   ', FALHA: 'FALHA', PULADO: 'PULOU' };
for (const r of rows) console.log(`${icon[r.status]} ${r.name}${r.detail ? `  — ${r.detail}` : ''}`);
const f = rows.filter((r) => r.status === 'FALHA').length;
const s = rows.filter((r) => r.status === 'PULADO').length;
console.log(`\n${rows.length - f - s} ok · ${f} falha(s) · ${s} pendente(s) de ação humana`);
console.log(f ? 'VEREDITO: NÃO PRONTO' : s ? 'VEREDITO: automático ok; faltam itens humanos' : 'VEREDITO: checklist automático completo');
process.exit(f ? 1 : 0);
