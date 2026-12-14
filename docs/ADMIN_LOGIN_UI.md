# RAMAZZONI — THE GALLERY
## ADMIN LOGIN UI — Direção visual e implementação da autenticação administrativa

**Versão:** 1.0 | **Data:** 14/12/2026  
**Destinatário:** agente de desenvolvimento Google Antigravity  
**Status:** especificação para implementação e homologação; não representa uma tela já implementada nem autenticação testada.

## 1. Objetivo e relação com os documentos existentes

Criar uma tela de login administrativa premium, minimalista, responsiva e integrada à autenticação real da Ramazzoni. Utilizar a composição de duas áreas da referência EditorM, substituindo a fotografia de planta por uma imagem editorial de moda própria da Ramazzoni. A mudança é de interface, não de mecanismo de segurança.

Ler antes de implementar:

- `RAMAZZONI_THE_GALLERY_ESPECIFICACAO.md`
- `RAMAZZONI_THE_GALLERY_GUIA_FOTOGRAFICO.md`
- `RAMAZZONI_THE_GALLERY_PRODUCT_EXPERIENCE.md`
- `RAMAZZONI_THE_GALLERY_ADMIN_SECURITY.md`

Este quinto documento complementa os anteriores. Preservar a separação entre storefront e admin, a stack, o BFF, Supabase Auth, RLS, MFA e as regras de publicação. Considerar também a proposta posterior de perfis OWNER, ADMIN e EDITOR, a confirmar na matriz de autorização antes de implementá-la. Não criar login de consumidores, cadastro público, checkout ou novas integrações nesta etapa.

## 2. Referência visual e limites de inspeção

- Referência original: [Desktop sign up and login pages by EditorM — Figma Community](https://www.figma.com/community/file/1243245722750540384/desktop-sign-up-and-login-pages-by-editorm).
- Prévia consultada: [EditorM — imagem de referência publicada no WPDean](https://wpdean.com/wp-content/uploads/2025/06/desktop-sign-up-and-login-pages-by-editorm.jpg), vinculada ao mesmo arquivo na [página de referências](https://wpdean.com/figma-login-page-template/).
- A prévia mostra um formulário simples sobre fundo branco à esquerda, bastante espaço negativo e uma fotografia vertical de folhas à direita, ocupando aproximadamente metade da largura, com cantos arredondados à esquerda da imagem. A prévia examinada é da versão de cadastro.
- O arquivo editável original não pôde ser aberto nesta consulta; não foram verificadas as medidas exatas, fontes, outros frames ou licença específica. Antes de executar uma reprodução mais fiel, abrir o original no Figma, selecionar o frame de login e obter seu link de Design com `node-id` ou exportar uma captura para `references/`. Conferir a licença e atribuição aplicáveis antes de reutilizar qualquer recurso. Usar a composição como inspiração e criar componentes próprios, sem copiar a fotografia ou marcas de terceiros.
- As dimensões, cores, textos, fotografia substituta e comportamentos abaixo são especificações propostas para a adaptação Ramazzoni, não valores extraídos do Figma.

## 3. Conceito visual

**RAMAZZONI — THE GALLERY / ADMIN**. A tela deve transmitir a mesma qualidade editorial da galeria, mas a prioridade é o acesso claro, rápido e seguro. Não usar Three.js, WebGL, vídeo de fundo ou efeitos que atrasem o login. Não adicionar molduras de museu, banners comerciais ou menus públicos.

### 3.1 Layout desktop (a partir de 900 px como breakpoint inicial)

```text
┌──────────────────────────────────┬──────────────────────────────────┐
│                                  │╭─────────────────────────────────│
│ RAMAZZONI                        ││                                 │
│ THE GALLERY / ADMIN              ││                                 │
│                                  ││   FOTOGRAFIA EDITORIAL          │
│ Bem-vindo de volta.              ││   RAMAZZONI                     │
│ Acesse seu painel administrativo.││                                 │
│                                  ││   Moletom Gola preto            │
│ E-mail                           ││   Arquitetura em travertino     │
│ [ Seu e-mail                   ] ││   Luz natural, tons neutros     │
│ Senha                            ││                                 │
│ [ Sua senha                ◉   ] ││                                 │
│                 Esqueci a senha  ││                                 │
│ [        Entrar                ] ││                                 │
│                                  ││                                 │
│ Acesso exclusivo à equipe        ││   Muito mais que roupas.        │
│ Ramazzoni.                       │╰─────────────────────────────────│
└──────────────────────────────────┴──────────────────────────────────┘
```

- Duas colunas de aproximadamente 50% cada. Formulário à esquerda, fotografia à direita, como na prévia; CSS Grid, não posicionamento absoluto de todo o conteúdo.
- Área de formulário branca/off-white, largura máxima de 400–420 px, alinhamento à esquerda, centralizada dentro da coluna, com respiro vertical e horizontal. Usar padding fluido de 24–80 px conforme largura disponível.
- Imagem ampla ocupando a altura útil, com `object-fit: cover`, ponto focal ajustável e cantos internos arredondados de 24–32 px. Não distorcer a peça. Usar margem externa discreta apenas se melhorar a composição em relação ao frame de referência; não criar card pequeno flutuante.
- Altura mínima de viewport, sem altura rígida que corte o formulário; permitir rolagem quando necessário. Em telas muito baixas, reduzir espaçamentos antes de esconder conteúdo.
- Logo oficial no topo do bloco de formulário; se ausente, usar texto RAMAZZONI como placeholder sem redesenhar a marca.
- Título de 30–36 px, corpo de 14–16 px, campos de 48–52 px, botão principal de 48–52 px, espaçamento de 16–24 px entre grupos.
- Slogan opcional sobre a imagem, em HTML, somente com contraste garantido por degradê discreto. Não gravar textos na fotografia. Caso comprometa a foto, omitir o slogan sobreposto.

### 3.2 Identidade visual proposta

| Elemento | Diretriz |
|---|---|
| Fundo do formulário | `#F1EDE5` ou branco quente `#FAF8F4` |
| Texto principal | `#191817` |
| Texto secundário | `#625B51` |
| Botão principal | Fundo `#191817`, texto branco |
| Dourado Ramazzoni | `#B58A3A`, apenas detalhe decorativo; para texto/links usar tonalidade escura com contraste validado |
| Bordas dos campos | Neutro com contraste suficiente para identificar os controles |
| Estados | Foco visível, erro com texto e ícone quando adequado, carregamento discreto |
| Tipografia | Reutilizar serifada editorial dos títulos e sans-serif legível do projeto para formulário; não introduzir fontes externas sem necessidade |
| Animação | Fade curto opcional, respeitando prefers-reduced-motion; nenhuma espera obrigatória |

Os elementos interativos devem atender ao objetivo WCAG 2.2 AA: contraste de texto normal de pelo menos 4,5:1, controles/foco identificáveis, navegação por teclado e áreas de toque de pelo menos 44 × 44 px como meta de projeto.

## 4. Substituição da fotografia da planta

**Direção proposta para aprovação:** fotografia humanizada de campanha do Moletom Gola preto, em arquitetura minimalista de travertino bege. Escolhida por sua relação direta com o produto piloto e a identidade quiet luxury da galeria. Alternativa: fotografia real da entrada do showroom virtual, sem pessoas, caso se prefira uma imagem institucional. Não usar plantas como elemento principal.

Reaproveitar uma fotografia humanizada já aprovada pelo guia fotográfico, se houver. Caso seja necessário criar uma nova fotografia, produzir em proporção 3:4 vertical, com o modelo centralizado e espaço de segurança para recortes. Usar como referência obrigatória a foto real da peça e, se disponível, o modelo editorial já aprovado. Confirmar os direitos de uso da fotografia e do modelo. Não utilizar fotos de produtos em rascunho ou conteúdo interno, porque a tela de login é visível antes da autenticação.

### 4.1 Prompt para Google Flow (somente criação da fotografia, sem interface)

> Use a fotografia original do Moletom Gola preto Ramazzoni como referência obrigatória do produto. Crie uma fotografia vertical editorial de moda masculina premium, quiet luxury, em um espaço de arquitetura contemporânea com paredes de travertino bege-claro e luz natural lateral suave. Um modelo masculino adulto, elegante e natural, veste exatamente o moletom da referência, combinado com camiseta off-white e calça de alfaiataria bege. Preserve a gola alta sem capuz, o zíper frontal preto de abertura inteira, o único bolso horizontal com zíper no peito esquerdo de quem veste, os dois bolsos inferiores embutidos, os punhos e a barra em ribana preta e a etiqueta Ramazzoni original quando visível. Não alterar a modelagem, a cor ou a textura do tecido. Pose de pé em três quartos, relaxada, com o produto visível e sem mãos cobrindo seus detalhes. Enquadramento da cabeça até os joelhos, composição limpa, contraste natural, espaço negativo nas bordas para recortes responsivos, ponto focal no centro. Estética de campanha de moda internacional, lente de 85 mm, textura realista da pele e do tecido, sem filtros exagerados. Não adicionar plantas, objetos decorativos chamativos, marcas extras, textos, molduras ou interface de login. Proporção 3:4 vertical; master desejado de 2400 × 3200 px, conforme a capacidade do gerador.

### 4.2 Entrega e otimização da imagem

- Master fora do build público, em pasta de produção apropriada; conservar original e aprovação. Exportar variantes AVIF/WebP, por exemplo 600 × 800, 900 × 1200 e 1500 × 2000 px; conferir qualidade, peso e recortes reais.
- Usar `<picture>`, `srcset` e `sizes` no painel; definir dimensões intrínsecas/aspect ratio e `object-position` por breakpoint. Imagem decorativa com `alt=""`, pois não é necessária para autenticar; logo com nome acessível.
- Sugestão de orçamento: versão desktop principal até 350 KB e versão mobile até 100 KB, ajustáveis após comparação visual. Não atrasar o formulário esperando a imagem. Não baixar a versão desktop grande em celular.
- Guardar somente arquivos aprovados dentro do build administrativo, por exemplo `apps/admin/src/assets/auth/login-hero-*.webp`. Não utilizar hotlinks, URLs temporárias do Figma ou imagens remotas de terceiros. Fallback local de cor neutra caso a fotografia falhe.
- A fotografia final ainda não foi gerada nem aprovada neste documento. O prompt é uma proposta de direção artística.

## 5. Responsividade

| Largura | Comportamento sugerido |
|---|---|
| 1200 px ou mais | Duas colunas equilibradas e fotografia ampla |
| 900–1199 px | Duas colunas; reduzir padding e ajustar largura do formulário |
| 600–899 px | Uma coluna, fotografia curta opcional acima do formulário |
| 320–599 px | Uma coluna, logo e formulário prioritários; imagem compacta no topo (120–180 px) se houver espaço ou omitida sem perda funcional |

No celular, manter a sofisticação sem obrigar o usuário a rolar uma foto em tela inteira para acessar os campos. Usar `min-height: 100svh` com fallback para `100vh`, safe areas do iOS, inputs com fonte de pelo menos 16 px e rolagem natural. Testar teclado virtual aberto, zoom de página em 200%, orientação horizontal e telas pequenas. Não bloquear pinch-to-zoom. O botão Entrar deve continuar alcançável. Ajustar `object-position` para não cortar cabeça ou região principal do produto; se necessário aprovar recorte específico.

## 6. Componentes e conteúdo em português

- Logo, assinatura THE GALLERY / ADMIN, título “Bem-vindo de volta.” e subtítulo “Acesse seu painel administrativo.”
- Campo E-mail (`type=email`, `autocomplete=username`, label visível), campo Senha (`type=password`, `autocomplete=current-password`, label visível).
- Botão mostrar/ocultar senha com nome acessível e estado anunciado; permitir colar e usar gerenciador de senhas.
- Link “Esqueci minha senha” e botão “Entrar”. Rodapé discreto “Acesso exclusivo à equipe Ramazzoni.”
- Não incluir “Criar conta”, login com Google/Apple, checkbox de termos de cadastro, senha padrão ou “manter conectado” persistente. O template original mostra opções de cadastro que não se aplicam a este painel.
- Formulário semântico, submit por Enter, mensagens associadas aos campos e `aria-live` para erros/resultado. Durante envio, evitar duplicidade e mostrar “Entrando…”. Mensagens genéricas de falha (ex.: “Não foi possível entrar. Verifique suas credenciais e tente novamente.”), sem revelar existência da conta. Diferenciar indisponibilidade técnica e erro local de preenchimento sem vazar detalhes internos.

## 7. Fluxos que devem compartilhar o mesmo layout

| Tela/estado | Conteúdo e comportamento |
|---|---|
| Login | E-mail, senha e envio ao BFF; não liberar painel ainda |
| Convite inicial | Link válido do Supabase, criação pessoal da senha; sem cadastro público |
| Inscrição MFA | QR code do TOTP gerado pelo serviço, orientação e verificação; nunca expor segredo em logs ou caches |
| Verificação MFA | Código TOTP, input único de seis dígitos com suporte a colar/autofill quando possível, botão Verificar e opção Sair |
| Esqueci minha senha | E-mail, resposta genérica, envio de link pelo serviço com limitação de tentativas |
| Redefinir senha | Link válido/expirado, nova senha e confirmação, invalidar sessões conforme política; MFA continua obrigatório |
| Sessão expirada | Mensagem clara, retorno ao login; não permitir ações administrativas pendentes |
| Acesso negado | Mensagem genérica e saída segura; sem exibir funções, perfis ou dados internos |
| Recuperação MFA | Orientar contato/procedimento protegido de recuperação, sem bypass ou desativação pública do segundo fator |

Preservar foto, cores e identidade nas telas subsequentes; reduzir ou ocultar imagem em telas curtas (especialmente MFA). Restaurar o foco no primeiro título/campo ao trocar de etapa. Não implementar transições simulando sucesso de autenticação real.

## 8. Arquitetura e segurança obrigatórias

Continuar com HTML5, CSS3, JavaScript ES Modules, Vite e o BFF servidor em Node.js previsto no ADMIN_SECURITY. Não instalar React ou outro framework apenas para esta tela. A galeria Three.js permanece exclusiva da loja pública. Reutilizar os componentes e serviços existentes, quando houver.

- Host separado `admin.<dominio>`; sem link no storefront, sem código admin no build público. O endereço é ilustrativo; o domínio não foi escolhido. `noindex`/`X-Robots-Tag` para organização, não como proteção.
- BFF no mesmo host via `/api`; Supabase Auth valida e-mail, senha e MFA. Após primeiro fator, apenas rotas limitadas de MFA e logout; só liberar o painel depois de verificar `aal2` e perfil ativo autorizado no servidor e nas políticas de banco/Storage. Uma conta Auth sem perfil não tem acesso.
- Sessão por identificador opaco em cookie host-only `HttpOnly`, `Secure` em produção, `SameSite` conforme fluxo homologado, `Path=/` e preferência por `__Host-`. Não definir cookie para todo o domínio. Guardar tokens de acesso/renovação exclusivamente no servidor; rotacionar sessão no login e MFA, expirar, revogar e encerrar no logout. Seguir a política de sessão do documento anterior.
- CSRF vinculado à sessão e validação de Origin para operações de alteração, inclusive fluxos de autenticação conforme aplicável. Não executar alterações via GET; callbacks de e-mail devem validar token e redirecionamento permitido, sem vazar tokens em URL persistente, logs ou referer. Não aceitar redirecionamento arbitrário.
- Não confiar em `role` enviado pelo frontend. Validar perfil, status, MFA, objeto e ação em cada requisição. Restringir grants e RLS; nenhum endpoint público de bootstrap ou promoção para OWNER. Adotar a matriz OWNER/ADMIN/EDITOR somente após aprovação e impedir a remoção do último OWNER ativo se esse perfil for implantado.
- Não cadastrar e-mail real do proprietário, senha, chave secreta, segredo TOTP ou token em código, prompt, seed, migration ou Git. Não usar `VITE_` para segredos. Criar primeira conta por convite autorizado no Supabase; proprietário define senha pessoalmente. Não disponibilizar credenciais ao agente.
- HTTPS, CSP compatível com os recursos locais, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer` para fluxos de autenticação, `Cache-Control: no-store` para respostas de autenticação/sessão e conteúdo sensível. Rate limiting por conta/IP, erros genéricos e auditoria sem credenciais. Proteger a conta de infraestrutura com MFA.
- Não substituir backend por login fixo, comparação de senha no JavaScript, flags de LocalStorage ou páginas estáticas que simulem um acesso autorizado. Em protótipo visual isolado, desabilitar envio real e identificar claramente modo demonstrativo; nunca publicar como autenticação.

## 9. Estrutura sugerida (adaptar ao projeto real)

```text
apps/admin/
├── src/
│   ├── auth/
│   │   ├── AuthLayout.js
│   │   ├── LoginPage.js
│   │   ├── MfaPage.js
│   │   ├── PasswordRecoveryPage.js
│   │   ├── InvitePage.js
│   │   └── auth.css
│   ├── services/authClient.js
│   └── assets/auth/
│       ├── login-hero-600.webp
│       ├── login-hero-900.webp
│       └── login-hero-1500.webp
services/admin-api/src/
├── auth/                 # Supabase Auth e MFA
├── sessions/             # cookies e sessões servidor
├── authorization/        # autorização e perfis
└── routes/               # endpoints validados
references/               # frame/captura do Figma, se disponível
```

Contratos de rota sugeridos (não presumir que já existam): UI `/login`, `/mfa`, `/forgot-password`, `/reset-password`, `/accept-invite`; API `POST /api/auth/login`, `POST /api/auth/mfa/enroll`, `POST /api/auth/mfa/verify`, `POST /api/auth/recover`, `POST /api/auth/reset`, `GET /api/auth/session`, `POST /api/auth/logout`. Mapear para as rotas existentes e documentar. Inscrição TOTP disponível apenas à conta autorizada em etapa apropriada, sem permitir cadastrar fator novo como forma de contornar fator existente. Respostas de sessão contêm somente o mínimo necessário, nunca tokens do Supabase. API responde 401 quando não autenticado e 403 quando sem autorização; fluxo MFA incompleto tratado explicitamente pelo cliente.

## 10. Execução no Antigravity

1. Ler os cinco documentos, `AGENTS.md`, `README.md` e código existente. Criar branch de trabalho e inventariar os componentes de autenticação, tokens de estilo, rotas, serviços, scripts e ativos. Não alterar o storefront.
2. Abrir o frame de login original do Figma, se disponível, e registrar a comparação visual. Se indisponível, utilizar a composição da prévia e as especificações propostas, deixando a limitação documentada. Não alegar fidelidade pixel a pixel sem acesso ao frame.
3. Obter a fotografia Ramazzoni aprovada ou usar placeholder local neutro enquanto ela não for aprovada. Implementar o `AuthLayout` compartilhado e as telas em HTML/CSS/JS responsivos.
4. Conectar ao BFF existente. Se não estiver implementado, executar primeiro as fases de autenticação, sessão, autorização e RLS descritas em ADMIN_SECURITY. Não inventar endpoints, criar credenciais fixas ou liberar o admin em modo demo.
5. Configurar e testar em ambiente local ou homologação com contas fictícias criadas por procedimento autorizado. Em Windows, a partir da raiz, usar os scripts previstos no documento ADMIN_SECURITY somente após conferir sua implementação no `package.json`:

```powershell
npm ci
# Quando o ambiente local Supabase estiver configurado e o Docker estiver ativo:
npx supabase start
# Em terminais separados, ou npm run dev se este iniciar todos os serviços:
npm run dev:api
npm run dev:admin
```

Endereço esperado: `http://localhost:5174/login`, via proxy local `/api` para BFF (porta proposta 3001). Se a estrutura diferir, atualizar README com os comandos reais. Não executar resets de banco, instalar serviços pagos ou publicar sem autorização. HTTP somente em localhost; homologar HTTPS e cookies seguros em ambiente de teste.

6. Executar os scripts existentes de lint, testes, build admin, e2e e segurança. Conferir separação do build público e administrativo. Entregar capturas e relatório com resultados reais.

## 11. Checklist de homologação (pendente)

- [ ] Layout dividido no desktop, imagem de moda no lugar da planta, contraste e alinhamentos aprovados.
- [ ] Testar 320×568, 360×800, 390×844, 430×932, 768×1024, 1024×768, 1366×768 e 1920×1080; Safari iOS, Chrome Android e navegadores desktop disponíveis.
- [ ] Teclado virtual, zoom 200%, teclado físico, foco, leitores de tela e redução de movimento.
- [ ] Imagem responsiva, sem bloqueio da autenticação quando falhar; sem carregamento pesado desnecessário.
- [ ] Login correto/incorreto, falha de rede, rate limit, envio duplicado, exibição/ocultação de senha.
- [ ] Convite válido/expirado, recuperação e redefinição de senha, MFA inicial e recorrente, código incorreto/expirado.
- [ ] Tentativa de acessar dashboard ou API diretamente sem sessão, com sessão AAL1, sem perfil, com conta bloqueada ou após revogação: todas negadas.
- [ ] CSRF, cookies, headers, redirecionamento, inexistência de tokens administrativos no storage do navegador, ausência de segredos nos bundles e logs.
- [ ] Nenhum link de cadastro público, nenhum bypass de MFA, nenhuma alteração de permissões pelo próprio usuário.
- [ ] Loja pública, catálogo, galeria, Product Experience e sacola permanecem intactos.
- [ ] Capturas desktop/mobile e relatório de testes; registrar o que não foi testado em aparelho real. Não afirmar segurança garantida com base apenas em teste visual.

## 12. Entregáveis e instrução final ao agente

Entregar código modular, ativos autorizados e otimizados, documentação de rotas, testes, instruções reais de execução e capturas desktop/mobile de login, MFA e recuperação. Atualizar `AGENTS.md` e `README.md` com a referência a este documento. Se necessário, completar `FIRST_OWNER_SETUP.md` conforme a proposta de criação da primeira conta, sem inserir informações pessoais ou segredos.

**Instrução para o Antigravity:** implemente exclusivamente a evolução da interface de autenticação administrativa descrita aqui, preservando o backend e as regras de segurança. Mostre o plano e a comparação visual com a referência antes de alterações estruturais. Caso a foto final ou o frame do Figma não estejam disponíveis, mantenha o placeholder identificado e registre a pendência. Não invente credenciais, não simule autenticação em produção, não altere o site público e não publique sem autorização expressa. Valide a interface em desktop e mobile e apresente o relatório de segurança e funcionamento.

## Situação da implementação (14/12/2026)
- Telas em `apps/admin/src/auth.js` e `auth.css`: login, esqueci a senha, nova senha/convite, verificação e inscrição MFA, sessão expirada.
- Foto: `rmz-001-preto-modelo-frente` (derivados 478 e 896 px já aprovados para a loja). Não há AVIF nem variante de 1500 px.
- Rotas novas do servidor: `POST /api/auth/recover` e `POST /api/auth/reset`. As telas não usam caminhos próprios (`/login`, `/mfa`): o link de e-mail chega na raiz do painel.
- Frame original do Figma não foi aberto: a composição segue a descrição deste documento, sem fidelidade pixel a pixel.
- Não testado: aparelhos reais, Safari iOS, leitor de tela, zoom de 200% e teclado virtual. Capturas em `docs/capturas/`.
