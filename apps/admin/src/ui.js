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
  not_found: 'Registro não encontrado.',
  invalid_reference: 'Referência inválida.',
  unauthenticated: 'Sessão expirada. Entre novamente.',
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


