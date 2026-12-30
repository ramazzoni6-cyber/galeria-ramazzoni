// Utilitários de interface compartilhados. DOM somente com createElement/textContent (nunca innerHTML).
export const MESSAGES = {
  weak_password: 'Senha fraca. Use pelo menos 12 caracteres, sem repetir a anterior.',
  invalid_link: 'O link expirou ou já foi usado. Peça um novo.',
  mfa_code_required: 'Informe o código do seu aplicativo autenticador.',
  invalid_credentials: 'E-mail ou senha inválidos, ou acesso não autorizado.',
  invalid_code: 'Código inválido. Confira o aplicativo autenticador.',
  invalid_request: 'Confira os campos informados.',
  rate_limited: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.',
  upstream_unavailable: 'Serviço indisponível no momento. Tente novamente.',
  csrf_failed: 'Sessão inválida. Recarregue a página.',
  origin_not_allowed: 'Origem não permitida.',
  forbidden: 'Acesso negado.',
  image_too_small: 'Imagem pequena demais (mínimo 480 px no menor lado).',
  image_too_large: 'Imagem grande demais (máximo 12000 px).',
  invalid_image: 'Arquivo de imagem inválido ou corrompido.',
  unsupported_image_type: 'Formato não aceito. Use JPEG, PNG ou WebP.',
  unsupported_banner_type: 'Formato não aceito. Use PNG, JPEG ou SVG.',
  unsafe_svg: 'Este SVG tem partes que não são aceitas (script, link ou arquivo externo). Exporte de novo como SVG simples, com textos convertidos em contorno, ou envie em PNG.',
  banner_too_small: 'Banner pequeno demais: use pelo menos 800 px de largura e 150 px de altura.',
  too_many_banners: 'Limite de 10 banners. Exclua um para enviar outro.',
  coupon_code_taken: 'Já existe um cupom com esse código. Escolha outro.',
  flash_sale_overlap: 'Esse produto já tem uma oferta relâmpago nesse período. Mude as datas ou desative a outra.',
  payload_too_large: 'Arquivo acima do limite de 15 MB.',
  too_many_images: 'Limite de 60 fotos por produto atingido.',
  publish_validation_failed: 'A revisão ainda não pode ser publicada. Resolva as pendências abaixo.',
  product_archived: 'Produto arquivado: não pode ser publicado.',
  revision_superseded: 'Esta revisão foi substituída por outra mais nova.',
  invalid_state: 'A revisão não está no estado necessário para esta ação.',
  color_would_lose_photo: 'Esta é a última foto aprovada de uma cor ativa de produto publicado. Aprove outra foto antes, ou arquive o produto.',
  cannot_change_own_role: 'Você não pode alterar o próprio perfil nem se bloquear.',
  not_published: 'Esta foto ainda não está publicada.',
  conflict: 'Registro duplicado (slug ou SKU já existe).',
  not_editable: 'Este item não pode mais ser editado (já publicado).',
  no_draft_revision: 'Não há revisão em rascunho. Crie uma nova revisão.',
  draft_exists: 'Já existe uma revisão em rascunho.',
  validation_failed: 'Dados inválidos. Confira os campos.',
  insufficient_stock: 'Estoque insuficiente para essa baixa.',
  label_not_configured: 'Etiqueta ainda não configurada no servidor.',
  price_required: 'Essa peça ainda não tem preço. Informe o preço unitário.',
  invalid_transition: 'A situação do pedido mudou. Abra o pedido de novo.',
  message_required: 'Escreva uma mensagem para o cliente.',
  refund_not_configured: 'O Mercado Pago não está configurado no servidor.',
  refund_not_allowed: 'Este pagamento não pode ser devolvido. Confira no Mercado Pago.',
  return_not_received: 'Confirme primeiro que a peça devolvida chegou.',
  refund_mismatch: 'O pagamento no Mercado Pago não confere com este pedido. Nada foi devolvido.',
  refund_rejected: 'O Mercado Pago recusou a devolução. Confira se há saldo na conta e se o pagamento tem menos de 180 dias.',
  gateway_unavailable: 'O Mercado Pago não respondeu. Espere um minuto e tente de novo: o valor não é devolvido duas vezes.',
  not_found: 'Registro não encontrado.',
  invalid_reference: 'Referência inválida.',
  unauthenticated: 'Sessão expirada. Entre novamente.',
  invalid_cnpj: 'CNPJ inválido. Confira os 14 números.',
  invalid_phone: 'Telefone inválido. Use DDD + número (10 ou 11 números).',
  too_many_factors: 'Limite de 3 autenticadores. Remova um antes de adicionar outro.',
  last_factor: 'Este é o único autenticador. Adicione outro antes de remover este.',
  choose_factor: 'Escolha de qual autenticador é o código.',
  no_factor: 'Comece de novo: toque em "Adicionar autenticador".',
  mfa_required: 'Confirme o código do autenticador para continuar.',
};
export const messageFor = (res) => MESSAGES[res.data?.error] ?? 'Não foi possível concluir. Tente novamente.';

// Construção de DOM somente com createElement/textContent (nunca innerHTML).
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  node.append(...children);
  return node;
}



// Ícones do menu, desenhados com elementos SVG (sem innerHTML).
const ICONS = {
  'Início': ['M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z'],
  Produtos: ['M8 3l4 3 4-3 5 4-3 4v10H6V11L3 7z'],
  'Estações': ['M4 21V9a8 8 0 0 1 16 0v12', 'M9 21v-7a3 3 0 0 1 6 0v7'],
  Pedidos: ['M6 3h12l2 5H4z', 'M4 8h16v12H4z', 'M9 12h6'],
  Clientes: ['M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4 21c0-4 4-6 8-6s8 2 8 6'],
  'Relatórios': ['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M22 20H2'],
  Envio: ['M2 6h12v10H2z', 'M14 10h4l4 4v2h-8', 'M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M17 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'],
  Pagamento: ['M2 6h20v12H2z', 'M2 10h20', 'M6 15h4'],
  Banners: ['M3 5h18v14H3z', 'M3 15l5-5 4 4 3-3 6 6', 'M15 9h.01'],
  'Rodapé': ['M3 4h18v16H3z', 'M3 15h18', 'M7 18h4'],
  'Promoções': ['M20 12l-8 8-9-9V3h8z', 'M7.5 7.5h.01'],
  'Usuários': ['M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M2 21c0-4 3-6 7-6s7 2 7 6', 'M17 4a3 3 0 0 1 0 6', 'M22 21c0-3-2-5-4-5.5'],
  Enviar: ['M12 16V4', 'M7 9l5-5 5 5', 'M4 16v4h16v-4'],
  Auditoria: ['M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z', 'M9 12l2 2 4-4'],
  'Segurança': ['M7 11V8a5 5 0 0 1 10 0v3', 'M5 11h14v10H5z', 'M12 15v2'],
};
export function icon(name, cls = 'icon') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: cls })) svg.setAttribute(k, v);
  for (const d of ICONS[name] ?? []) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
