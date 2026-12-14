# RAMAZZONI — THE GALLERY
> *Muito mais que roupas.*

Landing page comercial imersiva 3D em tempo real (`pt-BR`) desenvolvida para a marca **Ramazzoni**, combinando arquitetura contemporânea de arcos iluminados em WebGL (`Three.js`), navegação cinematográfica Mobile First (`GSAP` + `ScrollTrigger`), camada comercial desacoplada com sacola demonstrativa resiliente e catálogo editorial acessível (`WCAG 2.2 AA`).

---

## Escopo do MVP

- **Galeria 3D em tempo real:** Corredor arquitetônico procedural com 8 arcos sequenciais iluminados, paredes minerais texturizadas, piso escuro reflexivo, bancos em madeira nogueira e couro, spotlights e 5 nichos museológicos de exposição.
- **7 Estações (`00` a `06`):**
  - `00`: Entrada institucional e convite à exploração.
  - `01`: Moletom Gola *(estação piloto com 8 fotografias reais em derivados responsivos WebP/JPEG sem EXIF)*.
  - `02`: Vestido feminino *(asset provisório sinalizado)*.
  - `03`: Conjunto estilo linho *(asset provisório sinalizado)*.
  - `04`: Calça Legging *(asset provisório sinalizado)*.
  - `05`: Moletom Canguru *(fotografia frontal otimizada em WebP sem EXIF para validação comercial)*.
  - `06`: Encerramento institucional, essência da marca e contato.
- **RAMAZZONI — PRODUCT EXPERIENCE:** Módulo editorial integrado (`#F1EDE5` off-white, `#191817` preto, `#B58A3A` dourado discreto), layout desktop ~65% fotografia / 35% informações comerciais e layout Mobile First tela inteira com carrossel por toque, `<picture>` responsivo, Lightbox de zoom sob demanda, guia de medidas, accordions acessíveis e suspensão automática do loop 3D enquanto aberto.
- **Mobile First Real:** Perfis independentes de câmera e UI (`MobileCamera` vertical centralizando a peça + `BottomSheet` recolhível + controles rápidos táteis `>= 44x44 px` vs. `DesktopCamera` panorâmica + `ProductCard` lateral).
- **Resiliência e Acessibilidade:** `FallbackCatalog` editorial completo ativável a qualquer momento ou automaticamente na ausência de WebGL, suporte a teclado (`Tab`, setas, `Home`, `End`, `Escape`), anúncios `aria-live`, respeito a `prefers-reduced-motion` e recuperação de `webglcontextlost`.
- **Limites do MVP:** Não executa cobrança financeira real, login de clientes, banco de dados ou backend.

---

## Stack e Versões Fixadas

| Tecnologia | Versão Fixada | Finalidade |
|---|---|---|
| Three.js | `0.187.0` | Cena 3D, materiais PBR, iluminação e renderização WebGL |
| GSAP + ScrollTrigger | `3.15.1` | Interpolação cinematográfica e sincronização de rolagem |
| Vite | `8.4.1` | Servidor de desenvolvimento e empacotamento estático |
| HTML5 / CSS3 / ES Modules | Nativo | Interface semântica modular sem frameworks externos |

---

## Execução Local

No Windows PowerShell com política de scripts restrita, utilize `npm.cmd`:

```powershell
# Instalar dependências exatamente conforme package-lock.json
npm.cmd ci

# Servidor da loja (http://127.0.0.1:5173)
npm.cmd run dev:storefront

# Loja + admin (5174) + API (3001) em paralelo, somente localhost
npm.cmd run dev

# Executar suíte de testes unitários (storefront)
npm.cmd test

# Gerar builds (apps/storefront/dist e apps/admin/dist)
npm.cmd run build

# Validar localmente o build da loja com headers de segurança
npm.cmd run preview
```

---

## Estrutura do monorepo (Fase 1)

- `apps/storefront/` — loja pública (galeria 3D, Product Experience, sacola). Único build publicado ao visitante.
- `apps/admin/` — esqueleto do painel (porta 5174). Sem autenticação nem dados nesta fase; não faz parte do build público.
- `services/admin-api/` — esqueleto da API/BFF (porta 3001, apenas `/api/health`).
- `docs/`, `references/` — documentação e material não publicado, na raiz.

Dependências são instaladas uma única vez na raiz (`npm.cmd ci`), com npm workspaces.

---

## Documentação Oficial do Repositório

- [AGENTS.md](./AGENTS.md) — Regras permanentes de governança para agentes e desenvolvedores.
- [docs/ESPECIFICACAO.md](./docs/ESPECIFICACAO.md) — Especificação oficial de arquitetura e segurança (v1.0).
- [docs/GUIA_FOTOGRAFICO.md](./docs/GUIA_FOTOGRAFICO.md) — Guia de direção fotográfica, proporção `3:4` e entrega de imagens (v1.0).
- [docs/PRODUCT_EXPERIENCE.md](./docs/PRODUCT_EXPERIENCE.md) — Especificação do módulo comercial editorial `Product Experience` (v1.0).
- [docs/ADMIN_SECURITY.md](./docs/ADMIN_SECURITY.md) — Painel administrativo, backend e roteiro por fases (v1.0).
- [docs/SECURITY.md](./docs/SECURITY.md) — Modelo de ameaças, CSP, headers HTTP, validação e LGPD.
- [docs/TESTES.md](./docs/TESTES.md) — Matriz de testes executados, métricas e limitações conhecidas.
- [docs/DEPLOY.md](./docs/DEPLOY.md) — Procedimento seguro de publicação estática e rollback.
- [docs/CHANGELOG.md](./docs/CHANGELOG.md) — Histórico versionado de entregas.

Telas de entrada do painel: [docs/ADMIN_LOGIN_UI.md](docs/ADMIN_LOGIN_UI.md).
