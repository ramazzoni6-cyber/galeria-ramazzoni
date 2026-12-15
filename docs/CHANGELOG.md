# Changelog — RAMAZZONI — THE GALLERY

Todas as mudanças relevantes deste projeto são documentadas neste arquivo.

## [1.8.0] - 2026-12-15

### Compra na loja com Mercado Pago (Fases 13 e 14)
- Cliente logado escolhe endereço e envio (frete fixo ou retirada) e paga na página do Mercado Pago; preço, estoque e frete são conferidos no banco.
- Pedido nasce "aguardando pagamento" e vira "pago" quando o Mercado Pago avisa e a API confirma valor e pedido. Pagamento não concluído em 7 h cancela o pedido e devolve o estoque.
- Desligado até as credenciais existirem no servidor. Frete PAC/SEDEX ainda não entra no pagamento pelo site.

## [1.7.0] - 2026-12-14

### Etiqueta e frete
- Pedido no painel: "Gerar etiqueta" (pré-postagem no MeusCorreios, PDF e rastreio). Ainda não testado na API real.
- Loja publicada: cálculo de frete por CEP ligado na sacola.

### Login
- Com `ADMIN_SESSION_SECRET` no servidor, o login continua depois de atualizações e reinícios (cookie cifrado; prazos de 30 min parado e 8 h seguem valendo).

## [1.6.0] - 2026-12-14

### Formas de pagamento
- Painel: tela "Pagamento" (Pix, cartão, dinheiro, transferência, link, outro; parcelas; instruções só para a equipe).
- Pedidos registram a forma escolhida; relatório CSV inclui a coluna.
- Loja: a sacola lista as formas aceitas (só com o servidor ligado ao build, PRODUCAO §15).
- Nenhuma cobrança pelo site: gateway ainda não definido.

## [1.5.0] - 2026-12-14

### Painel
- Menu lateral por seção.
- Cadastro de produtos em um cartão (foto, nome, descrição, cor, tamanhos, preço, estoque), com catálogo ao lado mostrando foto, preço e estoque. O produto nasce como rascunho.

## [1.4.0] - 2026-12-14

### Fase 12 — envio e Correios (cotação na loja desligada até a ativação: docs/PRODUCAO.md §15)
- Painel: tela "Envio" (CEP de origem; métodos Correios, valor fixo e retirada), peso e medidas por produto, cálculo de frete no novo pedido e link de rastreamento.
- Loja: cálculo de frete por CEP na sacola; link de rastreamento em "Meus pedidos".
- Servidor: preço e prazo pela API dos Correios com as credenciais do contrato; cotação pública limitada, só para as origens da loja.
- Ainda NÃO testado contra a API real dos Correios. O rastreio é por link para o site oficial (sem consulta automática).
- Testes: pgTAP 246, servidor 94, loja 22.

## [1.3.0] - 2026-12-14

### Nova tela de entrada do painel (docs/ADMIN_LOGIN_UI.md)
- Layout em duas colunas com fotografia do Moletom Gola; mostrar/ocultar senha; telas de MFA no mesmo padrão.
- Novo: "Esqueci minha senha" e definição de senha por convite, com o segundo fator exigido quando já ativo (só contas da equipe).
- Corrigido: o QR code do autenticador não aparecia (só a chave manual).
- Painel publicado com proteção contra incorporação em outras páginas e indexação.
- Testes: servidor 90.

## [1.2.0] - 2026-12-14

### Fase 11 — conta do cliente na loja (desligada até a ativação: docs/PRODUCAO.md §13)
- Loja: botão "Conta" com cadastro, confirmação por e-mail, login, recuperação de senha, perfil, até 5 endereços, "Meus pedidos", baixar os dados e excluir a conta.
- Banco: endereços e RPCs `account_*` (o cliente só alcança os próprios dados e nenhuma tabela interna); exclusão bloqueada com pedido em andamento; pedidos antigos são mantidos anonimizados.
- Cadastro criado pela equipe NÃO é vinculado automaticamente a uma conta com o mesmo e-mail.
- Testes: pgTAP 232, loja 20, servidor 86; e2e passando.

## [1.1.0] - 2026-12-14

### Fase 10 — pedidos, clientes e relatórios (somente administrador)
- Banco: clientes, pedidos, itens (fotografia do produto) e histórico; RLS só para administrador com MFA; escrita apenas por RPC auditada; estoque baixado no pedido e devolvido no cancelamento antes do envio.
- Servidor: rotas de clientes, pedidos, situação, rastreio e relatório por período (horário de São Paulo).
- Painel: telas Pedidos, Clientes e Relatórios, com exportação CSV protegida contra fórmulas.
- Testes: pgTAP 205, servidor 86, loja 16; e2e-orders 16/16.

## [1.0.0-rc.1] - 2026-12-08

### Fase 9 — preparação de produção (NADA foi publicado)
- BFF: `ADMIN_ENV=production` liga travas — recusa subir sem https, com localhost, com chave de exemplo ou sem `ADMIN_TRUST_PROXY` explícito; chave secreta/`service_role` é recusada em **qualquer** ambiente; encerramento limpo em SIGTERM/SIGINT.
- `scripts/preflight.mjs` (`npm run preflight`): verificação somente leitura (git limpo, sem segredos, Auth, migrações, variáveis de produção, build e bundle público, `npm audit`, documentos) e lista dos itens que só uma pessoa confirma.
- `docs/PRODUCAO.md`: arquitetura, variáveis, cabeçalhos/CSP, configuração do Supabase de produção, primeiro administrador, sequência de publicação, fumaça, rollback, operação assistida, limites e checklist de aprovação com autorização expressa.
- Testes: `production.test.js` (4). Totais: BFF 81, loja 16, pgTAP 187.

## [0.10.0] - 2026-12-08

### Fase 8 — testes, segurança, mobile, desempenho e backup
- **Corrigido (segurança):** `parseBody` tratava `__proto__`/`constructor` como campos válidos; agora só aceita chaves próprias.
- **Corrigido (interface):** lista de Usuários estourava a largura em 375 px; navegação ausente no detalhe do produto.
- Adicionado: `hardening.test.js` (6 testes de entradas hostis), `scripts/backup.mjs` + `npm run backup` (backup/verify/restore com hash e transação única), `e2e-backup.mjs`, `perf-local.mjs`, scripts `test:api`, `test:db`, `test:all`, `docs/HOMOLOGACAO.md`.
- Totais: loja 16, BFF 77, pgTAP 187, e2e 21+37+34+49+27+13.

## [0.9.0] - 2026-12-08

### Adicionado (Fase 7 — estações, usuários e auditoria)
- Migração `20261208000010_staff_listing.sql`: RPC `list_staff()` (somente administrador com MFA) devolve id, e-mail, perfil, ativo e último acesso; o e-mail não é exposto de outra forma.
- `services/admin-api/src/operations.js`: `GET /api/admin/stations` (equipe), `PUT /api/admin/stations/:n` (administrador; exige cor ativa existente no produto; informa se a loja realmente exibe a estação), `GET /api/admin/users`, `PUT /api/admin/users/:id/role` (não permite alterar o próprio perfil), `GET /api/admin/audit` (somente leitura, cursor, filtro por ação, sem o campo `changes`).
- `apps/admin`: navegação Produtos/Estações/Usuários/Auditoria; editor só vê as estações (leitura). Usuário bloqueado perde acesso na próxima requisição (releitura de perfil já existente).
- Testes: 4 unitários (total 71), pgTAP 187 (+13), `tests/e2e-operations.mjs` com 27 verificações (inclui ataques diretos de editor: auditoria, estações, auto-promoção, RPCs).
- Não coberto: criar contas pelo painel (exige chave de serviço, que o BFF não usa).
## [0.8.0] - 2026-12-08

### Adicionado (Fase 6 — publicação, arquivamento, projeções públicas e integração do catálogo)
- Migração `20261208000009_publication_projection.sql`: `public_catalog` passa a incluir `derivatives` (largura, altura, formato, caminho) em cada foto aprovada; `publish_image`/`unpublish_image` reconstroem a vitrine de produto já publicado na mesma transação (a loja nunca aponta para arquivo removido); recusa despublicar a última foto aprovada de uma cor ativa de produto publicado (`color_would_lose_photo`).
- `services/admin-api/src/publication.js`: `POST /api/admin/revisions/:id/submit` (equipe), `.../return`, `.../publish` e `POST /api/admin/products/:id/archive` (somente administrador). Falha de validação devolve só códigos conhecidos (`publish_validation_failed` + lista de pendências); estados inválidos viram 409; nada do banco vaza. Limite `ADMIN_RL_PUBLISH_USER`.
- `apps/admin`: seção "Publicação" (estado, enviar para revisão, devolver, publicar/republicar, arquivar com segunda confirmação, lista de pendências em português).
- `apps/storefront/src/data/CatalogService.js`: lê `public_gallery` e `public_catalog` com a chave publicável (somente leitura, `credentials: omit`, timeout 2,5 s) e troca, por estação, o produto demonstrativo pelo publicado. Valida e descarta dado inválido (preço nulo, cor sem foto, caminho fora do padrão, foto sem texto alternativo). Sem as variáveis `VITE_SUPABASE_URL`/`VITE_SUPABASE_PUBLISHABLE_KEY` ou com qualquer falha, a loja segue com o catálogo embutido. Tabela de medidas genérica em `SizeGuide`; texturas com `crossOrigin='anonymous'`; CSP da pré-visualização libera só a origem do Supabase configurada.
- Testes: 7 unitários do BFF (total 67), 6 da loja (total 16), pgTAP 174 (+18), `tests/e2e-publication.mjs` com 49 verificações no Supabase local (rascunho não vaza, publicar → loja lê sem rebuild, republicar, arquivar, RPCs negadas a anônimo e editor).

### Notas
- Alterações de preço, disponibilidade e estoque chegam à vitrine ao **republicar**. Foto aprovada/despublicada atualiza a vitrine sozinha.
- A associação produto ↔ estação da galeria (`set_exhibition`) ainda é feita por RPC; a tela de configuração das estações é a Fase 7.

## [0.7.0] - 2026-12-08

### Adicionado (Fase 5 — upload, processamento, ordenação e publicação de mídias)
- Migração `20261208000008_media_pipeline.sql`: coluna `product_images.derivatives`, RPCs `publish_image` e `unpublish_image` (somente administrador + MFA; gravam `approved`, `public_path` e `derivatives` numa transação) e políticas de Storage para o administrador gravar/remover derivados no bucket público (sem UPDATE; cada publicação usa pasta nova). Nenhuma chave de serviço no BFF: tudo usa o token do próprio usuário.
- `services/admin-api/src/image.js` e `media.js`: upload binário (até 15 MB) com checagem de assinatura **e decodificação completa**, limite de pixels, mínimo 480 px no menor lado, orientação EXIF aplicada, rejeição de SVG/HTML/GIF/animados/truncados; original + miniatura 240 + prévia 768 no bucket **privado**; aprovação gera WebP 240/480/768/1200/1800 (sem ampliar, sem corte, sRGB, sem EXIF/GPS/ICC) + JPEG 768 de contingência; despublicar e republicar removem os arquivos antigos; compensação se a RPC falhar. Visualização protegida pelo BFF (`/api/admin/images/:id/file`), sem URL de Storage no navegador.
- Rotas: `GET/POST /api/admin/products/:id/images`, `PUT .../images/order`, `PATCH /api/admin/images/:id`, `GET .../file`, e (administrador) `POST .../approve` e `.../unapprove`.
- `apps/admin`: seção "Fotos" com envio, miniaturas, texto alternativo, ordem e aprovar/despublicar (só administrador).
- Dependência nova: `sharp` 0.35.6 (fixada; só no `services/admin-api`; 0 vulnerabilidades no `npm audit`).
- Testes: 18 unitários novos (total 60), 26 asserções pgTAP novas (total 156) e `tests/e2e-media.mjs` com 34 verificações no Supabase local, incluindo ataques diretos ao Storage com token de editor.
- (Resolvido na 0.8.0: a projeção pública passou a incluir `derivatives`.)

## [0.6.0] - 2026-12-08

### Adicionado (Fase 4 — catálogo: rascunhos, variantes, preço, estoque e medidas)
- `services/admin-api/src/catalog.js` e `validate.js`: rotas `/api/admin/products` (lista, criar, detalhe, editar), `.../revision` (texto editorial), `.../revisions` (nova revisão a partir da última), `.../size-guide` (medidas), `.../variants` e `/api/admin/variants/:id` (editar), e — somente administrador — `.../price`, `.../availability` e `.../stock`.
- Editor e administrador usam a Data API com o token do próprio usuário (RLS + GRANT de coluna); preço, disponibilidade e estoque passam por RPC (`require_admin` no banco). O BFF valida por lista branca (campo desconhecido é recusado), formato, tamanho e caracteres de controle, e traduz erros do banco em respostas genéricas.
- `apps/admin`: lista de produtos, criação, edição do rascunho, variantes e, só para administrador, preço (R$ → centavos sem ponto flutuante), disponibilidade e ajuste de estoque.
- Testes: 16 novos unitários (total 42) e `tests/e2e-catalog.mjs` com 37 verificações contra o Supabase local, incluindo ataques diretos ao banco com token de editor aal2, aal1 e anônimo.
- Achado: o embed `product_revisions(...)` no PostgREST é ambíguo (duas chaves estrangeiras entre `products` e `product_revisions`); a lista usa a dica `!product_revisions_product_id_fkey`. O Supabase simulado não revelava isso.

## [0.5.0] - 2026-12-08

### Adicionado (Fase 3 — BFF de autenticação)
- `services/admin-api`: login por senha via Supabase Auth, MFA TOTP obrigatório (enrolamento e desafio), sessão opaca em cookie HttpOnly/SameSite=Strict (`__Host-` + Secure em produção), tokens Supabase só no servidor, rotação do id de sessão após login/MFA, CSRF (Origin + Sec-Fetch-Site + JSON + token por sessão), limites de tentativas (IP, conta, sessão), expiração por inatividade (30 min) e absoluta (8 h), revogação imediata (perfil reconferido a cada requisição), respostas genéricas e log de segurança sem dados pessoais.
- `apps/admin`: telas de login, ativação/verificação de MFA e sessão ativa (DOM sem innerHTML, CSP restritiva).
- Testes: 26 unitários com Supabase simulado (`npm.cmd test -w services/admin-api`) e 21 verificações ponta a ponta contra o Supabase local com TOTP real (`tests/e2e-local.mjs`, manual).
- Achado: com `[auth.email] enabled = false` o GoTrue recusa login por senha; corrigido em `config.toml` (cadastro público segue barrado por `enable_signup = false`).

## [0.4.0] - 2026-12-08

### Adicionado (Fase 2 — Admin & Security)
- `supabase/`: `config.toml`, 5 migrações (schema, helpers de acesso, RLS/grants, RPCs, Storage), `seed.sql` fictício e testes pgTAP.
- Validado localmente (Supabase CLI 3.5.0): migrações aplicam e 49/49 testes pgTAP passam. Três bugs achados na execução e corrigidos (migrações 0006 e 0007, `[local_smtp]` no config). Ver `supabase/README.md`.
- Testes ampliados para 129 asserções (fluxo de revisão, republicação, galeria, usuários, configurações, Storage, auditoria).
- `supabase` 3.5.0 adicionado como devDependency fixada na raiz.

## [0.3.0] - 2026-12-08

### Alterado (Fase 1 — Admin & Security)
- Projeto reorganizado em monorepo com npm workspaces: loja movida para `apps/storefront/` (sem alteração de código; build com hashes idênticos e 10/10 testes unitários).
- Adicionados esqueletos `apps/admin/` (Vite, porta 5174) e `services/admin-api/` (Node, porta 3001, somente `/api/health`), sem autenticação, dados ou segredos.
- Scripts raiz: `dev`, `dev:storefront`, `dev:admin`, `dev:api`, `build`, `build:storefront`, `build:admin`, `test`.
- Verificado: o build da loja não contém referências ao admin.

## [0.2.1] - 2026-12-08

### Melhorado
- Transição editorial suave entre fotografias em `ProductMedia.js`, `ProductLightbox.js`, `ProductDetails.js` e `product-experience.css`: atualização in-place sem recriar o DOM do painel, pré-decodificação GPU (`img.decode()`), pré-aquecimento das fotos adjacentes e crossfade direcional suave (`420 ms` com `cubic-bezier(0.22, 1, 0.36, 1)`), respeitando `prefers-reduced-motion`.

## [0.2.0] - 2026-12-08

### Adicionado
- Documentos oficiais complementares `docs/GUIA_FOTOGRAFICO.md` e `docs/PRODUCT_EXPERIENCE.md`, além de atualização das diretrizes permanentes em `AGENTS.md` e `README.md`.
- Pipeline fotográfico local para a **Estação Piloto 01 — Moletom Gola** com 8 fotografias reais (`exposicao`, `modelo-frente`, `lifestyle`, `costas`, `angulo-45`, `macro-tecido`, `detalhe-gola` e `detalhe-aberto`), gerando derivados responsivos sRGB em `WebP` + fallback `JPEG` sem metadados EXIF em `public/products/moletom-gola/preto/` e estrutura privada `references/fotografia/`.
- Módulo editorial integrado **RAMAZZONI — PRODUCT EXPERIENCE** (`src/ui/ProductDetails.js`, `src/ui/product/{ProductMedia,ProductLightbox,VariantSelector,ProductInformation,SizeGuide}.js`, `src/state/ProductSelection.js` e `src/styles/product-experience.css`):
  - Paleta editorial `#F1EDE5` / `#191817` / `#B58A3A`, layout desktop ~65/35 e Mobile First tela inteira com carrossel touch, `<picture>`/`srcset`, Lightbox sob demanda, tabela de medidas e accordions acessíveis.
  - Transição cinematográfica de câmera, suspensão total do render loop WebGL com painel aberto, fundo inerte (`inert`), focus trap, hierarquia da tecla `Escape` (fecha Lightbox antes do painel) e restauração exata de pose e foco ao fechar.
- Padronização dos quadros 3D em proporção `3:4` com fundo `#F1EDE5`, resolução adaptativa desacoplada do painel HTML e troca dinâmica de textura por variante de cor (`Exhibitions.js` e `AssetLoader.js`).
- Suíte de testes unitários expandida em `tests/unit/product-experience.test.js`.

## [0.1.1] - 2026-12-07

### Adicionado
- Botão **"Finalizar compra"** na Sacola (`src/ui/ShoppingBag.js`) com redirecionamento seguro (`https://wa.me/5516994299448`, validado por `validateExternalUrl` e `rel="noopener noreferrer"`) preenchendo automaticamente a mensagem padronizada com `[Produto]`, `[Tamanho]` e `[Cor]`.
- Teste unitário dedicado em `tests/unit/commercial-and-quality.test.js` validando o texto exato da mensagem e a codificação da URL do WhatsApp (`7/7` testes aprovados).

## [0.1.0] - 2026-12-07 (MVP Local — Não Publicado)

### Adicionado
- Governança e especificação oficial em `AGENTS.md` e `docs/ESPECIFICACAO.md`.
- Fundação Vite (`8.4.1`), Three.js (`0.187.0`) e GSAP (`3.15.1`) com versões exatas fixadas e `0` vulnerabilidades no `npm audit`.
- Ambiente arquitetônico 3D em tempo real (`src/core/`, `src/gallery/`): corredor contemporâneo de 8 arcos sequenciais com iluminação indireta quente, paredes texturizadas, piso escuro com reflexos discretos, bancos em madeira escura e couro, spotlights e 7 estações (`00` a `06`).
- Fidelidade cromática comercial para fotografias de produto no espaço 3D (`SRGBColorSpace` + `toneMapped: false` + ajuste automático de proporção natural sem distorção), integrando as fotos reais disponibilizadas (*Moletom Gola* e *Moletom 3 Zíper*) e sinalizando explicitamente os assets/valores provisórios pendentes.
- Experiência Mobile First dedicada (`MobileCamera` vertical centralizada, `BottomSheet` recolhível, controles rápidos táteis `>= 44x44 px`, `StationRail`, `svh`/`dvh`, `safe-area-inset`) e perfil Desktop (`DesktopCamera` panorâmica + `ProductCard` lateral oposto à peça).
- Motor de qualidade adaptativa (`FPSMonitor`, `QualityManager` com histerese nos 4 perfis `Econômica`, `Equilibrada`, `Alta` e `Ultra`, `AdaptiveResolution`, `AssetLoader` progressivo e suspensão automática de renderização em cena estática ou aba oculta).
- Camada comercial segura e desacoplada (`BagStore` em centavos BRL com recuperação de `localStorage` corrompido, `ProductDetails`, `ShoppingBag`, `FallbackCatalog` acessível sem WebGL, suporte a teclado/`Escape`/`aria-live` e renderização DOM sem `innerHTML`).
- Suíte de testes unitários (`tests/unit/commercial-and-quality.test.js`) e documentação técnica (`README.md`, `docs/SECURITY.md`, `docs/DEPLOY.md`, `docs/TESTES.md`).
