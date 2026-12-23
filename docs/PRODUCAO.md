# Preparação de produção e operação assistida — Fase 9

**Estado:** PREPARADO, NÃO PUBLICADO. Nada neste documento foi executado em produção. Cada passo marcado com 🔒 exige **autorização expressa** da pessoa responsável antes de ser feito. Este é um guia e um checklist; as decisões de hospedagem ainda não foram tomadas.

Verificação automática do que dá para checar sem acessar produção: `npm run preflight -- --env-api <arquivo> --env-store <arquivo> --build` (somente leitura; "PULOU" = precisa de uma pessoa).

## 1. Arquitetura de produção

| Peça | O que é | Observações |
|---|---|---|
| Loja | arquivos estáticos (`apps/storefront/dist`) | Lê o catálogo publicado do Supabase com a chave **publicável** (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, definidas no build). Sem elas, mostra o catálogo demonstrativo. |
| Painel | arquivos estáticos (`apps/admin/dist`) em domínio próprio | Ex.: `admin.<domínio>`. Fala só com o BFF no mesmo domínio (`/api`). |
| BFF | `services/admin-api` (Node ≥ 20.12, testado em Node 26; sem framework) | **UMA instância**: sessões e limite de taxa ficam em memória. Atrás de proxy HTTPS. |
| Dados | Supabase de **produção**, projeto separado de dev/homologação | Banco, Auth (MFA), Storage (`media-private`, `media-public`). |

Painel e BFF devem ser servidos sob a **mesma origem** (proxy reverso encaminhando `/api` ao BFF): o cookie é `__Host-`, `SameSite=Strict`, e a checagem anti-CSRF compara a origem.

## 2. Variáveis (nunca no git)

**BFF** (`ADMIN_ENV=production` liga travas; o serviço **não sobe** com configuração de desenvolvimento):
```
ADMIN_ENV=production
SUPABASE_URL=https://<projeto>.supabase.co
SUPABASE_PUBLISHABLE_KEY=<chave publicável>   # NUNCA secret/service_role: o BFF recusa
ADMIN_ORIGIN=https://admin.<dominio>
ADMIN_TRUST_PROXY=true|false                  # true só atrás de proxy confiável (usa X-Forwarded-For)
ADMIN_API_HOST=127.0.0.1                      # exposto só pelo proxy
```
**Loja** (build): `VITE_SUPABASE_URL=https://<projeto>.supabase.co` · `VITE_SUPABASE_PUBLISHABLE_KEY=<publicável>`.

## 3. Cabeçalhos HTTP (configurar no host/proxy; hoje só a pré-visualização local os define)

| Onde | Cabeçalhos |
|---|---|
| Loja e painel | `Strict-Transport-Security: max-age=31536000; includeSubDomains` · `X-Content-Type-Options: nosniff` · `X-Frame-Options: DENY` · `Referrer-Policy: strict-origin-when-cross-origin` · `Permissions-Policy: camera=(), microphone=(), geolocation=()` |
| Loja — CSP | `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob: https://<projeto>.supabase.co; connect-src 'self' https://<projeto>.supabase.co; font-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'` — começar em `Content-Security-Policy-Report-Only`, conferir o console e só então impor. |
| Painel — CSP | mesma base, sem a origem do Supabase em `img-src`/`connect-src` (o painel só usa `'self'`). |
| BFF | já envia `no-store`, `nosniff`, `DENY`, CSP `default-src 'none'`. Não habilitar CORS. |

## 4. Supabase de produção (🔒 criação e alterações)

Configurar **na plataforma** (o `supabase/config.toml` é só a referência local; o preflight confere o arquivo, não o projeto remoto):
- Cadastro público desligado até ativar a conta do cliente (§13); login anônimo desligado; senha mínima 12; confirmação de e-mail; rotação de refresh token; JWT ≤ 1 h; MFA TOTP habilitado.
- URL do site e URLs de retorno **exatas** (`https://admin.<dominio>`); SMTP próprio autorizado.
- Aplicar as migrações `supabase/migrations/*` em ordem (`supabase db push` contra o projeto de produção 🔒) e rodar os testes pgTAP **antes**, em homologação.
- Buckets `media-private` (privado) e `media-public` conferidos após a migração; limites e tipos de arquivo como no local.
- **Backups gerenciados (PITR) ligados** e cópia periódica do Storage. O `scripts/backup.mjs` é só local/homologação.
- Logs de Auth e de API habilitados; alertas de erro e de picos de login falho.

## 5. Primeiro administrador (🔒)
1. No painel do Supabase (Auth → Users) criar o usuário com senha forte, **sem** cadastro público.
2. Inserir o perfil: `insert into public.user_roles (user_id, role) values ('<uuid>', 'admin');` (SQL Editor, uma única vez; é o único passo fora do painel).
3. Entrar no painel e ativar o MFA TOTP imediatamente. Guardar códigos de recuperação do app autenticador.
4. Criar um **segundo administrador** (evita ficar trancado: o painel não deixa um admin se rebaixar, e não há recuperação de MFA automática).

## 6. Sequência de publicação (🔒 cada etapa)
1. Congelar: tudo commitado; tag de versão; `npm run preflight` sem FALHA.
2. Homologação completa no **projeto de homologação**: `npm run test:all`, `npm run test:db`, e2e, e `docs/HOMOLOGACAO.md` revisado.
3. Backup do estado atual de produção (se já houver dados) e anotar a versão em uso (para rollback).
4. Aplicar migrações → subir o BFF → publicar painel → publicar loja (nessa ordem; a loja nova funciona com o banco novo e, sem as variáveis `VITE_*`, cai no demonstrativo).
5. Criar o primeiro administrador (seção 5) e conferir login + MFA.
6. Fumaça (seção 7). Só então cadastrar produtos reais.

## 7. Teste de fumaça pós-publicação
- `GET https://admin.<dominio>/api/health` → `{"ok":true}`; resposta traz `Cache-Control: no-store`.
- Login sem MFA **não** abre o painel; com MFA abre. Usuário editor **não** vê preço/publicar/usuários.
- Criar produto de teste → foto → aprovar → publicar → aparece na loja **sem rebuild** → arquivar → some. Remover o produto de teste depois.
- Console do navegador sem erro de CSP; fotos publicadas carregam do Storage; originais (`media-private`) retornam 4xx para anônimo.

## 8. Rollback
| Situação | Ação |
|---|---|
| Loja/painel com defeito | Republicar o build anterior (manter as duas últimas versões). Dados não são afetados. |
| BFF com defeito | Voltar a versão anterior; sessões em memória caem e todos precisam entrar de novo (esperado). |
| Produto errado na vitrine | Painel → **Arquivar** (tira da loja na hora) ou publicar a revisão anterior. |
| Migração ruim | Migrações **não** têm "down": corrigir com nova migração compatível; em desastre, restaurar o backup (PITR) escolhido 🔒 — decisão humana, não automática. |
| Credencial suspeita | Bloquear o usuário no painel (Usuários), revogar sessões reiniciando o BFF, trocar a senha/MFA na plataforma. |

## 9. Operação assistida (primeiras semanas)
- Responsável nomeado por turno; janela combinada para publicar (não em horário de pico).
- Todo preço, estoque e publicação por **administrador**; editor só prepara.
- Revisar a **Auditoria** diariamente (ações inesperadas, tentativas negadas) e os logs do BFF (login falho, 429, 5xx).
- Preço/estoque/disponibilidade só chegam à loja ao **republicar** o produto: incluir no procedimento.
- Medir: tempo de carregamento da loja em celular real, erros de CSP, falhas de upload, tamanho do Storage.

## 10. Limites conhecidos (aceitar ou resolver antes)
Uma instância do BFF; sem recuperação de senha/MFA (apoio manual pela plataforma); sem criação de contas no painel; sem exclusão/substituição de foto (envia nova e despublica a antiga); original da foto guarda EXIF (só privado); pagamento/frete/trocas não vêm da vitrine pública; sem revisão de segurança independente; restauração de produção **não** ensaiada; FPS da galeria 3D em celular não medido.

## 11. Checklist de aprovação (preencher por pessoa)
- [ ] Hospedagem escolhida (loja, painel, BFF) e domínio/HTTPS prontos
- [ ] Projeto Supabase de produção criado e configurado (seção 4)
- [ ] Backups gerenciados ligados e **restauração ensaiada**
- [ ] Cabeçalhos da seção 3 aplicados; CSP em Report-Only sem violações
- [ ] Primeiro e segundo administradores criados com MFA
- [ ] Dados comerciais aprovados pela Ramazzoni (preços reais; decisão sobre preço nulo; pagamento/frete/trocas)
- [ ] `npm run preflight` sem FALHA; `docs/HOMOLOGACAO.md` revisado
- [ ] Plano de rollback lido pelo responsável; responsável de plantão definido
- [ ] **Autorização expressa para publicar** — nome, data: __________

## 12. Hospedagem sem domínio próprio (Cloudflare Pages + servidor no Render/Railway)
- **Painel:** build `npm run build:admin`; publicar `apps/admin/dist` no Cloudflare Pages (upload direto da pasta). O arquivo `_worker.js` (de `apps/admin/public`) repassa `/api/*` ao servidor, então o navegador vê uma origem só e o cookie `__Host-` funciona.
- **Pages → Settings → Variables:** `BFF_URL=https://<servico>.onrender.com` (sem barra final).
- **Servidor (Render/Railway):** Node, raiz do repositório, `npm install`, start `node services/admin-api/src/server.js`, **uma instância**. Variáveis: `ADMIN_ENV=production`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `ADMIN_ORIGIN=https://<painel>.pages.dev`, `ADMIN_TRUST_PROXY=true`, `ADMIN_API_HOST=0.0.0.0`.
- **Limite conhecido:** o IP por visitante vem do cabeçalho repassado pelo Pages; quem acessar o servidor direto pode forjá-lo e escapar do limite por IP (o limite por conta continua valendo).

## 13. Ativar a conta do cliente (🔒 feito por uma pessoa)
O código já está publicado, mas o botão "Conta" só aparece depois destes passos, nesta ordem:
1. **E-mail próprio (SMTP):** Supabase → Authentication → Emails → SMTP Settings. O envio padrão do Supabase só entrega para membros da organização e serve apenas para teste.
2. **Política de privacidade:** revisar `docs/PRIVACIDADE-RASCUNHO.html` (com apoio jurídico), preencher os campos entre colchetes e salvar como `apps/storefront/public/privacidade.html`.
3. **Authentication → URL Configuration:** *Site URL* = endereço da loja; em *Redirect URLs*, o mesmo endereço terminado em `/`.
4. **Authentication → Sign In / Providers:** *Confirm email* **ligado**, senha mínima **12**, login anônimo desligado; só então ligar *Allow new users to sign up*. Recomendado: CAPTCHA em Attack Protection (exige ajuste no código antes; não ligar sem isso).
5. **Variáveis de build da loja** (Cloudflare → projeto da loja → Settings → Build → Variables): `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (chave **publishable**, nunca a secret) e `VITE_PRIVACY_URL=/privacidade.html`. Fazer uma nova publicação.
6. Testar com um e-mail seu: criar, confirmar, entrar, recuperar a senha e excluir.

Com essas variáveis a loja também passa a ler o catálogo publicado no Supabase; o que não houver publicado continua como o catálogo de demonstração.

## 14. Ativar "Esqueci minha senha" no painel (🔒 feito por uma pessoa)
1. Supabase → Authentication → URL Configuration → *Redirect URLs*: adicionar `https://ramazzoni-admin.pages.dev/`.
2. Configurar SMTP próprio (§13, passo 1): sem ele o e-mail só chega para membros da organização no Supabase.

## 15. Ativar o envio (🔒 feito por uma pessoa)
1. No painel → **Envio**: CEP de origem e métodos (PAC `03298`, SEDEX `03220`; conferir os códigos no contrato). Em cada produto, peso e medidas da peça embalada. Valor fixo e retirada já funcionam só com isso.
2. **Correios:** o contrato precisa das APIs de Preço e Prazo liberadas. No portal Correios Web Services, gerar o *código de acesso* (Gestão de acesso a APIs).
3. No **Render** → serviço do BFF → Environment: `CORREIOS_USER` (usuário do Meu Correios), `CORREIOS_ACCESS_CODE`, `CORREIOS_POSTCARD` (cartão de postagem). Digitar direto no Render; nunca no git nem em conversa.
4. **Frete na loja:** já ligado. O build de produção aponta para o servidor do Render e o servidor aceita a loja `fancy-sound-d983`. A loja fica em `ramazzoni.com.br` (o endereço `workers.dev` antigo leva o cliente para lá). Outro endereço de loja: `STORE_ORIGIN` no Render (lista separada por vírgula; a primeira é a volta do Mercado Pago).
5. Conferir um frete no painel contra o valor do site dos Correios antes de oferecer aos clientes. Se os Correios não aparecerem, olhar `correios_quote_failed` nos logs do Render.

Limites: a cotação na loja só reconhece produtos publicados com medidas; várias peças viram uma caixa (maior comprimento e largura, alturas somadas); no plano gratuito do Render a primeira cotação após inatividade demora.

## 16. Ativar "Gerar etiqueta" (MeusCorreios) (🔒 feito por uma pessoa)
1. No MeusCorreios → Configurações → Tokens: gerar um token para o site (apagar o que tiver sido exposto).
2. Render → Environment: `MEUSCORREIOS_TOKEN`, `MEUSCORREIOS_CARD` (cartão de postagem, só números) e, se houver mais de um remetente, `MEUSCORREIOS_SENDER`.
3. No MeusCorreios → Configurações → Cadastro → Dicionário de Serviços: `PAC` e `SEDEX` apontando para os serviços do contrato.
4. A primeira etiqueta é real: gerar uma, conferir no MeusCorreios e cancelar lá se for só teste.

Se der "sem confirmação", conferir no MeusCorreios antes de tentar de novo. A API usada não calcula preço de frete.

## 17. Manter o login depois de atualizações (🔒 feito por uma pessoa)
Render → Environment → Add: `ADMIN_SESSION_SECRET` usando o botão **Generate** (32+ caracteres) → Save. Não anotar nem enviar o valor.
Trocar ou apagar a chave desconecta todos. Sem ela, cada reinício do servidor pede login de novo.

## 18. Ativar o pagamento pelo site (Mercado Pago) (🔒 feito por uma pessoa)
Pré-requisitos: variáveis de build da loja no Cloudflare (seção 12, item 5: sem elas a conta do cliente e o pagamento não aparecem); produtos **publicados** no painel com preço e estoque; em **Envio**, pelo menos um método de frete fixo ou retirada; conta de cliente funcionando na loja.
1. Mercado Pago → Seu negócio → Configurações → Credenciais (ou developers: Suas integrações → Criar aplicação → Checkout Pro). Para ensaio, use as credenciais de **teste** e um usuário comprador de teste.
2. Render → Environment: `MP_ACCESS_TOKEN` = Access Token da aplicação (teste: começa com `TEST-`; produção: `APP_USR-`).
3. Na aplicação → Webhooks: URL `https://galeria-ramazzoni.onrender.com/api/checkout/webhook`, evento **Pagamentos**. Copie a **assinatura secreta** para `MP_WEBHOOK_SECRET` no Render.
4. `PAYMENT_DB_KEY` no Render com **Generate** (32+ caracteres). Depois, no SQL Editor do Supabase, rode (com o MESMO valor, entre `$$`): `select private.set_gateway_key($$VALOR$$);`
5. Salvar no Render (ele reinicia). Conferir: `/api/checkout/config` deve responder `{"enabled":true}`.
6. Ensaio completo com comprador de teste: sacola → pagar → voltar à loja → pedido "Pago" no painel. Só então trocar para as credenciais de produção.

Pedidos da loja sem pagamento em 7 h são cancelados sozinhos (o estoque volta). Se um pagamento chegar depois do cancelamento, o histórico do pedido avisa para conferir e devolver o valor no Mercado Pago. Reembolsos e estornos são feitos no Mercado Pago.
