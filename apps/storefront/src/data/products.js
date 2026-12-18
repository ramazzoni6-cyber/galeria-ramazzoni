/**
 * Catálogo centralizado — RAMAZZONI — THE GALLERY & PRODUCT EXPERIENCE
 *
 * Conformidade com ESPECIFICACAO.md, GUIA_FOTOGRAFICO.md e PRODUCT_EXPERIENCE.md:
 * - Todas as mídias são vinculadas por `mediaSetId` à combinação de produto e cor.
 * - Valores monetários em centavos inteiros (BRL); `null` nunca é convertido em R$ 0,00.
 * - Dados comerciais ainda não homologados pela Ramazzoni permanecem `null` ou
 *   explicitamente identificados como demonstrativos (`isProvisionalPrice: true`).
 */

export const BRAND_INFO = Object.freeze({
  name: 'RAMAZZONI — THE GALLERY',
  experienceName: 'RAMAZZONI — PRODUCT EXPERIENCE',
  shortName: 'RAMAZZONI',
  slogan: 'Muito mais que roupas.',
  crestImage: '/brand/ramazzoni-crest.svg',
  demonstrativeNotice:
    'As peças de exemplo são demonstrativas e não podem ser compradas pelo site.',
});

export const STATIONS = [ // lista mutável só para removeRetiredSamples()
  {
    index: 0,
    code: '00',
    slug: 'entrada',
    kind: 'intro',
    title: 'RAMAZZONI — THE GALLERY',
    subtitle: 'Muito mais que roupas.',
    description:
      'Percorra uma arquitetura de arcos iluminados onde cada peça é apresentada como obra autoral de alfaiataria casual e conforto contemporâneo.',
    ctaLabel: 'Explorar Galeria',
    productId: null,
  },
  {
    index: 1,
    code: '01',
    slug: 'moletom-gola',
    kind: 'exhibition',
    title: 'Moletom Gola',
    subtitle: 'Exposição 01 · Piloto Fotográfico Oficial',
    description:
      'Gola alta estruturada, fechamento frontal em zíper metálico, bolso embutido no peito e etiqueta tecida com brasão dourado Ramazzoni.',
    productId: 'rmz-01-moletom-gola',
  },
  {
    index: 2,
    code: '02',
    slug: 'vestido-feminino',
    kind: 'exhibition',
    title: 'Vestido feminino',
    subtitle: 'Exposição 02 · Fluidez & Silhueta',
    description:
      'Corte contemporâneo com caimento fluido pensado para transitar com elegância entre o dia e a noite.',
    productId: 'rmz-02-vestido-feminino',
  },
  {
    index: 3,
    code: '03',
    slug: 'conjunto-estilo-linho',
    kind: 'exhibition',
    title: 'Conjunto estilo linho',
    subtitle: 'Exposição 03 · Textura Natural',
    description: 'Conjunto coordenado de inspiração natural, toque leve e acabamento minimalista.',
    productId: 'rmz-03-conjunto-linho',
  },
  {
    index: 4,
    code: '04',
    slug: 'calca-legging',
    kind: 'exhibition',
    title: 'Calça Legging',
    subtitle: 'Exposição 04 · Movimento & Precisão',
    description: 'Modelagem anatômica de cintura alta com sustentação firme e liberdade de movimento.',
    productId: 'rmz-04-calca-legging',
  },
  {
    index: 5,
    code: '05',
    slug: 'moletom-canguru',
    kind: 'exhibition',
    title: 'Moletom Canguru',
    subtitle: 'Exposição 05 · Design Utilitário Urbano',
    description:
      'Capuz estruturado, bolsos funcionais e contraste arquitetônico entre grafite mescla e preto intenso.',
    productId: 'rmz-05-moletom-canguru',
  },
  {
    index: 6,
    code: '06',
    slug: 'encerramento',
    kind: 'outro',
    title: 'A Essência Ramazzoni',
    subtitle: 'História, Curadoria & Contato',
    description:
      'Nascida para unir acabamento criterioso, presença visual e conforto duradouro, a Ramazzoni transforma peças essenciais em identidade.',
    contactNote:
      'Compre pelo site com pagamento seguro pelo Mercado Pago.',
    productId: null,
  },
];

function buildPilotGolaMedia(order, role, roleLabel, alt, wMd = 765, hMd = 1024, wLg = 896, hLg = 1200) {
  const isSquare = wLg === hLg;
  const wThumb = isSquare ? 320 : 239;
  const hThumb = 320;
  const wCompact = isSquare ? 512 : 382;
  const hCompact = 512;
  const wSm = isSquare ? 640 : 478;
  const hSm = 640;

  const base = `/products/moletom-gola/preto/rmz-001-preto-${role}`;
  return {
    id: `rmz-01-preto-${role}`,
    order,
    role,
    roleLabel,
    alt,
    width: wLg,
    height: hLg,
    isPlaceholder: false,
    isUnavailableMedia: false,
    thumbSrc: `${base}-${wThumb}x${hThumb}.webp`,
    threeCompactSrc: `${base}-${wCompact}x${hCompact}.webp`,
    threeStandardSrc: `${base}-${wMd}x${hMd}.webp`,
    threeHighSrc: `${base}-${wLg}x${hLg}.webp`,
    fallbackSrc: `${base}-${wMd}x${hMd}.jpg`,
    srcsetWebp: `${base}-${wSm}x${hSm}.webp ${wSm}w, ${base}-${wMd}x${hMd}.webp ${wMd}w, ${base}-${wLg}x${hLg}.webp ${wLg}w`,
    zoomSrc: `${base}-${wLg}x${hLg}.webp`,
  };
}

function buildProvisionalMediaSet(idPrefix, svgPath, alt) {
  return [
    {
      id: `${idPrefix}-exposicao`,
      order: 1,
      role: 'exposicao',
      roleLabel: 'Arte provisória de exposição',
      alt,
      width: 900,
      height: 1200,
      isPlaceholder: true,
      isUnavailableMedia: true,
      unavailableNotice: 'Fotografia oficial desta variante ainda não cadastrada.',
      thumbSrc: svgPath,
      threeCompactSrc: svgPath,
      threeStandardSrc: svgPath,
      threeHighSrc: svgPath,
      fallbackSrc: svgPath,
      srcsetWebp: null,
      zoomSrc: svgPath,
    },
  ];
}

function createVariantsForProduct({ baseSku, colors, sizes, priceCents, unavailableSizesByColor = {} }) {
  const list = [];
  for (const color of colors) {
    const blockedSizes = new Set(unavailableSizesByColor[color.id] || []);
    for (const size of sizes) {
      list.push({
        sku: `${baseSku}-${color.skuCode}-${size}`,
        colorId: color.id,
        colorName: color.label,
        swatch: color.hex,
        size,
        priceCents,
        compareAtPriceCents: null,
        availability: blockedSizes.has(size) ? 'unavailable' : 'demonstrative',
        mediaSetId: color.mediaSetId,
      });
    }
  }
  return list;
}

const PILOT_MOLETOM_GOLA_COLORS = [
  {
    id: 'preto-onix',
    label: 'Preto Ônix',
    hex: '#161514',
    skuCode: 'PRT',
    mediaSetId: 'rmz-01-moletom-gola-preto',
  },
];

const VESTIDO_COLORS = [
  {
    id: 'preto-classico',
    label: 'Preto Clássico',
    hex: '#171513',
    skuCode: 'PRT',
    mediaSetId: 'rmz-02-vestido-preto',
  },
  {
    id: 'areia-champagne',
    label: 'Areia Champagne',
    hex: '#d8cbb8',
    skuCode: 'ARE',
    mediaSetId: 'rmz-02-vestido-areia',
  },
];

const LINHO_COLORS = [
  {
    id: 'bege-natural',
    label: 'Bege Natural',
    hex: '#cfc2ad',
    skuCode: 'BEG',
    mediaSetId: 'rmz-03-linho-bege',
  },
  {
    id: 'off-white',
    label: 'Off-White',
    hex: '#ede8df',
    skuCode: 'OFF',
    mediaSetId: 'rmz-03-linho-offwhite',
  },
];

const LEGGING_COLORS = [
  {
    id: 'preto-intenso',
    label: 'Preto Intenso',
    hex: '#141312',
    skuCode: 'PRT',
    mediaSetId: 'rmz-04-legging-preto',
  },
  {
    id: 'cacau-escuro',
    label: 'Cacau Escuro',
    hex: '#382a22',
    skuCode: 'CAC',
    mediaSetId: 'rmz-04-legging-cacau',
  },
];

const CANGURU_COLORS = [
  {
    id: 'grafite-preto',
    label: 'Grafite Mescla & Preto',
    hex: '#383a3d',
    skuCode: 'GRF',
    mediaSetId: 'rmz-05-canguru-grafite',
  },
];

export const PRODUCTS = [
  {
    id: 'rmz-01-moletom-gola',
    stationIndex: 1,
    stationCode: '01',
    sku: 'RMZ-PROVISORIO-001',
    slug: 'moletom-gola',
    collection: 'The Gallery · Série Piloto',
    name: 'Moletom Gola',
    shortDescription:
      'Jaqueta de moletom estruturado com gola alta, fechamento frontal em zíper metálico e bolso peitoral embutido.',
    description:
      'Peça piloto oficial da galeria Ramazzoni. Construída em malha encorpada de toque macio com interior levemente peluciado, apresenta gola alta estruturada, abertura frontal integral por zíper escuro, bolso superior horizontal com zíper, bolsos laterais embutidos e punhos/barra canelados com etiqueta tecida dourada.',
    currency: 'BRL',
    priceCents: 24990,
    isProvisionalPrice: true,
    isProvisionalPhoto: false,
    provisionalBadge: 'Piloto fotográfico (8 vistas reais) · Preço e ficha técnica demonstrativos',
    colors: PILOT_MOLETOM_GOLA_COLORS,
    sizes: ['P', 'M', 'G', 'GG'],
    variants: createVariantsForProduct({
      baseSku: 'RMZ-PROVISORIO-001',
      colors: PILOT_MOLETOM_GOLA_COLORS,
      sizes: ['P', 'M', 'G', 'GG'],
      priceCents: 24990,
    }),
    mediaSets: {
      'rmz-01-moletom-gola-preto': [
        buildPilotGolaMedia(
          1,
          'exposicao',
          'Frente · Manequim invisível',
          'Moletom Gola preto fechado em vista frontal sobre fundo off-white, exibindo gola alta, bolso com zíper no peito, bolsos laterais e punhos canelados'
        ),
        buildPilotGolaMedia(
          2,
          'modelo-frente',
          'Modelo · Caimento frontal',
          'Modelo vestindo o Moletom Gola preto aberto sobre camiseta clara em corredor arquitetônico minimalista'
        ),
        buildPilotGolaMedia(
          3,
          'lifestyle',
          'Editorial · Lifestyle',
          'Modelo sentado em banco de madeira escura vestindo o Moletom Gola preto em ambiente arquitetônico contemporâneo'
        ),
        buildPilotGolaMedia(
          4,
          'costas',
          'Costas · Construção traseira',
          'Moletom Gola preto em vista traseira completa, evidenciando gola estruturada, costuras dos ombros e barra canelada'
        ),
        buildPilotGolaMedia(
          5,
          'angulo-45',
          'Perspectiva 45° · Modelagem',
          'Moletom Gola preto em ângulo de 45 graus mostrando volume da gola, mangas estruturadas, bolso lateral e etiqueta Ramazzoni na barra'
        ),
        buildPilotGolaMedia(
          6,
          'macro-tecido',
          'Macro · Trama e bolso',
          'Fotografia macro aproximada da textura do tecido preto e acabamento do bolso lateral embutido'
        ),
        buildPilotGolaMedia(
          7,
          'detalhe-gola',
          'Detalhe funcional · Gola e zíper',
          'Close da gola alta estruturada, cursor metálico do zíper frontal, interior macio e bolso peitoral com zíper'
        ),
        buildPilotGolaMedia(
          8,
          'detalhe-aberto',
          'Acabamento · Vista aberta',
          'Moletom Gola preto com zíper frontal parcialmente aberto exibindo caimento interno e etiqueta dourada Ramazzoni na barra',
          1024,
          1024,
          1200,
          1200
        ),
      ],
    },
    composition: null,
    origin: 'Produção nacional — Brasil (dados fabris em homologação).',
    care: [],
    payment: null,
    shipping: null,
    returnsPolicy: null,
    measurementGuidance:
      'Meça uma jaqueta similar estendida sobre superfície plana (tórax de axila a axila e comprimento do ombro à barra). Medidas oficiais em homologação.',
    sizeGuide: [
      { size: 'P', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
      { size: 'M', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
      { size: 'G', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
      { size: 'GG', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
    ],
    availabilityLabel: 'Disponibilidade em demonstração',
    approvedLinks: [],
    gallerySide: 'left',
  },
  {
    id: 'rmz-02-vestido-feminino',
    retired: true,
    stationIndex: 2,
    stationCode: '02',
    sku: 'RMZ-PROVISORIO-002',
    slug: 'vestido-feminino',
    collection: 'The Gallery · Curadoria Feminina',
    name: 'Vestido feminino',
    shortDescription:
      'Silhueta versátil e contemporânea. Fotografia e ficha comercial oficial aguardando produção.',
    description:
      'Exposição dedicada à linha feminina Ramazzoni. Esta estação exibe indicação visual provisória até a conclusão da produção fotográfica 3:4 da amostra física.',
    currency: 'BRL',
    priceCents: 21990,
    isProvisionalPrice: true,
    isProvisionalPhoto: true,
    provisionalBadge: 'Fotografia oficial pendente · Valores demonstrativos',
    colors: VESTIDO_COLORS,
    sizes: ['P', 'M', 'G'],
    variants: createVariantsForProduct({
      baseSku: 'RMZ-PROVISORIO-002',
      colors: VESTIDO_COLORS,
      sizes: ['P', 'M', 'G'],
      priceCents: 21990,
      unavailableSizesByColor: { 'areia-champagne': ['G'] },
    }),
    mediaSets: {
      'rmz-02-vestido-preto': buildProvisionalMediaSet(
        'rmz-02-preto',
        '/products/placeholder-vestido.svg',
        'Indicação provisória para Vestido feminino Preto Clássico — fotografia oficial não disponível'
      ),
      'rmz-02-vestido-areia': buildProvisionalMediaSet(
        'rmz-02-areia',
        '/products/placeholder-vestido.svg',
        'Indicação provisória para Vestido feminino Areia Champagne — fotografia oficial não disponível'
      ),
    },
    composition: null,
    origin: 'Produção nacional — Brasil (dados fabris em homologação).',
    care: [],
    payment: null,
    shipping: null,
    returnsPolicy: null,
    measurementGuidance: 'Tabela oficial em centímetros pendente de cadastro comercial.',
    sizeGuide: [
      { size: 'P', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
      { size: 'M', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
      { size: 'G', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
    ],
    availabilityLabel: 'Demonstração (foto oficial pendente)',
    approvedLinks: [],
    gallerySide: 'right',
  },
  {
    id: 'rmz-03-conjunto-linho',
    retired: true,
    stationIndex: 3,
    stationCode: '03',
    sku: 'RMZ-PROVISORIO-003',
    slug: 'conjunto-estilo-linho',
    collection: 'The Gallery · Essenciais Naturais',
    name: 'Conjunto estilo linho',
    shortDescription:
      'Conjunto coordenado de estética leve e natural. Fotografia e ficha técnica oficial aguardando produção.',
    description:
      'Exposição central da galeria dedicada à alfaiataria descomplicada em textura estilo linho. Fotografia 3:4 das duas peças combinadas e ficha técnica aguardam homologação.',
    currency: 'BRL',
    priceCents: 28990,
    isProvisionalPrice: true,
    isProvisionalPhoto: true,
    provisionalBadge: 'Fotografia oficial pendente · Valores demonstrativos',
    colors: LINHO_COLORS,
    sizes: ['P', 'M', 'G', 'GG'],
    variants: createVariantsForProduct({
      baseSku: 'RMZ-PROVISORIO-003',
      colors: LINHO_COLORS,
      sizes: ['P', 'M', 'G', 'GG'],
      priceCents: 28990,
    }),
    mediaSets: {
      'rmz-03-linho-bege': buildProvisionalMediaSet(
        'rmz-03-bege',
        '/products/placeholder-conjunto-linho.svg',
        'Indicação provisória para Conjunto estilo linho Bege Natural — fotografia oficial não disponível'
      ),
      'rmz-03-linho-offwhite': buildProvisionalMediaSet(
        'rmz-03-offwhite',
        '/products/placeholder-conjunto-linho.svg',
        'Indicação provisória para Conjunto estilo linho Off-White — fotografia oficial não disponível'
      ),
    },
    composition: null,
    origin: 'Produção nacional — Brasil (dados fabris em homologação).',
    care: [],
    payment: null,
    shipping: null,
    returnsPolicy: null,
    measurementGuidance: 'Tabela oficial em centímetros pendente de cadastro comercial.',
    sizeGuide: [
      { size: 'P', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
      { size: 'M', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
      { size: 'G', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
      { size: 'GG', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
    ],
    availabilityLabel: 'Demonstração (foto oficial pendente)',
    approvedLinks: [],
    gallerySide: 'left',
  },
  {
    id: 'rmz-04-calca-legging',
    retired: true,
    stationIndex: 4,
    stationCode: '04',
    sku: 'RMZ-PROVISORIO-004',
    slug: 'calca-legging',
    collection: 'The Gallery · Movimento & Precisão',
    name: 'Calça Legging',
    shortDescription:
      'Modelagem anatômica versátil de cintura alta. Fotografia e ficha comercial oficial aguardando produção.',
    description:
      'Quarta exposição da galeria, voltada ao conforto e ajuste preciso ao corpo. Aguardando captura fotográfica frontal e humanizada conforme roteiro da Estação 04.',
    currency: 'BRL',
    priceCents: 14990,
    isProvisionalPrice: true,
    isProvisionalPhoto: true,
    provisionalBadge: 'Fotografia oficial pendente · Valores demonstrativos',
    colors: LEGGING_COLORS,
    sizes: ['P', 'M', 'G', 'GG'],
    variants: createVariantsForProduct({
      baseSku: 'RMZ-PROVISORIO-004',
      colors: LEGGING_COLORS,
      sizes: ['P', 'M', 'G', 'GG'],
      priceCents: 14990,
    }),
    mediaSets: {
      'rmz-04-legging-preto': buildProvisionalMediaSet(
        'rmz-04-preto',
        '/products/placeholder-legging.svg',
        'Indicação provisória para Calça Legging Preto Intenso — fotografia oficial não disponível'
      ),
      'rmz-04-legging-cacau': buildProvisionalMediaSet(
        'rmz-04-cacau',
        '/products/placeholder-legging.svg',
        'Indicação provisória para Calça Legging Cacau Escuro — fotografia oficial não disponível'
      ),
    },
    composition: null,
    origin: 'Produção nacional — Brasil (dados fabris em homologação).',
    care: [],
    payment: null,
    shipping: null,
    returnsPolicy: null,
    measurementGuidance: 'Tabela oficial em centímetros pendente de cadastro comercial.',
    sizeGuide: [
      { size: 'P', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
      { size: 'M', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
      { size: 'G', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
      { size: 'GG', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
    ],
    availabilityLabel: 'Demonstração (foto oficial pendente)',
    approvedLinks: [],
    gallerySide: 'right',
  },
  {
    id: 'rmz-05-moletom-canguru',
    retired: true, // não aparece na loja; só guarda o lugar da estação para uma peça do painel
    stationIndex: 5,
    stationCode: '05',
    sku: 'RMZ-PROVISORIO-005',
    slug: 'moletom-canguru',
    collection: 'The Gallery · Utilitário Urbano',
    name: 'Moletom Canguru',
    shortDescription:
      'Moletom com capuz estruturado, bolsos frontais estilo canguru, mangas contrastantes pretas e zíperes metálicos.',
    description:
      'Quinta exposição da galeria. Fotografia frontal otimizada em WebP sem EXIF a partir do acervo enviado (modelo com capuz, bolso frontal bipartido e três zíperes metálicos). Vistas complementares e ficha técnica permanecem sinalizadas como pendentes.',
    currency: 'BRL',
    priceCents: 26990,
    isProvisionalPrice: true,
    isProvisionalPhoto: false,
    provisionalBadge: 'Foto frontal de acervo · Demais ângulos e preços demonstrativos',
    colors: CANGURU_COLORS,
    sizes: ['P', 'M', 'G', 'GG'],
    variants: createVariantsForProduct({
      baseSku: 'RMZ-PROVISORIO-005',
      colors: CANGURU_COLORS,
      sizes: ['P', 'M', 'G', 'GG'],
      priceCents: 26990,
    }),
    mediaSets: {
      'rmz-05-canguru-grafite': [
        {
          id: 'rmz-05-grafite-exposicao',
          order: 1,
          role: 'exposicao',
          roleLabel: 'Frente · Manequim invisível',
          alt: 'Moletom com capuz em vista frontal, corpo grafite mescla, mangas pretas, bolso canguru bipartido e três zíperes metálicos',
          width: 1122,
          height: 1402,
          isPlaceholder: false,
          isUnavailableMedia: false,
          thumbSrc: '/products/moletom-canguru/grafite-preto/rmz-005-grafite-preto-exposicao-256x320.webp',
          threeCompactSrc: '/products/moletom-canguru/grafite-preto/rmz-005-grafite-preto-exposicao-410x512.webp',
          threeStandardSrc: '/products/moletom-canguru/grafite-preto/rmz-005-grafite-preto-exposicao-819x1024.webp',
          threeHighSrc: '/products/moletom-canguru/grafite-preto/rmz-005-grafite-preto-exposicao-1122x1402.webp',
          fallbackSrc: '/products/moletom-canguru/grafite-preto/rmz-005-grafite-preto-exposicao-819x1024.jpg',
          srcsetWebp:
            '/products/moletom-canguru/grafite-preto/rmz-005-grafite-preto-exposicao-410x512.webp 410w, /products/moletom-canguru/grafite-preto/rmz-005-grafite-preto-exposicao-819x1024.webp 819w, /products/moletom-canguru/grafite-preto/rmz-005-grafite-preto-exposicao-1122x1402.webp 1122w',
          zoomSrc: '/products/moletom-canguru/grafite-preto/rmz-005-grafite-preto-exposicao-1122x1402.webp',
        },
      ],
    },
    composition: null,
    origin: 'Produção nacional — Brasil (dados fabris em homologação).',
    care: [],
    payment: null,
    shipping: null,
    returnsPolicy: null,
    measurementGuidance: 'Tabela oficial em centímetros pendente de cadastro comercial.',
    sizeGuide: [
      { size: 'P', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
      { size: 'M', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
      { size: 'G', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
      { size: 'GG', chestCm: 'Em validação', lengthCm: 'Em validação', sleeveCm: 'Em validação' },
    ],
    availabilityLabel: 'Disponibilidade em demonstração',
    approvedLinks: [],
    gallerySide: 'left',
  },
];

// Substitui, por estação, o produto estático pelo publicado (Fase 6). Chamar ANTES de montar a interface.
export function applyRemoteProducts(byStation) {
  let applied = 0;
  for (const [station, product] of Object.entries(byStation ?? {})) {
    const idx = PRODUCTS.findIndex((item) => item.stationIndex === Number(station));
    if (idx >= 0 && product) {
      PRODUCTS[idx] = Object.freeze(product);
      applied += 1;
    }
  }
  return applied;
}

// Tira da loja as peças de exemplo aposentadas cuja estação não recebeu peça do painel e renumera as
// restantes (o corredor e o trilho não ficam com lugar vazio). Chamar ANTES de montar a interface.
export function removeRetiredSamples(products = PRODUCTS, stations = STATIONS) {
  const gone = new Set(products.filter((p) => p.retired).map((p) => p.stationIndex));
  if (!gone.size) return 0;
  const code = (n) => String(n).padStart(2, '0');
  const oldIndex = products.filter((p) => !p.retired).sort((a, b) => a.stationIndex - b.stationIndex);
  products.splice(0, products.length, ...oldIndex.map((p, i) => Object.freeze({ ...p, stationIndex: i + 1, stationCode: code(i + 1) })));
  stations.splice(0, stations.length, ...stations.filter((s) => !gone.has(s.index)).map((s, i) => ({ ...s, index: i, code: code(i) })));
  return gone.size;
}

export function getProductById(productId) {
  return PRODUCTS.find((item) => item.id === productId) || null;
}

export function getProductByStation(stationIndex) {
  return PRODUCTS.find((item) => item.stationIndex === stationIndex) || null;
}

export function getStationByIndex(stationIndex) {
  return STATIONS.find((station) => station.index === stationIndex) || STATIONS[0];
}

export function getMediaListForColor(product, colorId) {
  if (!product || !product.mediaSets) return [];
  const colorObj =
    product.colors.find((c) => c.id === colorId) || product.colors[0] || null;
  if (!colorObj) return [];
  const list = product.mediaSets[colorObj.mediaSetId];
  return Array.isArray(list) ? list : [];
}

export function getExhibitionMediaForColor(product, colorId) {
  const list = getMediaListForColor(product, colorId);
  return list.find((m) => m.role === 'exposicao') || list[0] || null;
}

export function getVariantForSelection(product, colorId, size) {
  if (!product || !Array.isArray(product.variants)) return null;
  return (
    product.variants.find((v) => v.colorId === colorId && v.size === size) || null
  );
}
