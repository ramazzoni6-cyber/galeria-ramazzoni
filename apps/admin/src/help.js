import { el } from './ui.js';

// Ajuda "?" ao lado do nome do campo. Textos num lugar só: o campo ganha ajuda se o nome estiver aqui.
export const HELP = {
  // Tamanhos e cores
  'Preço de venda (R$)': 'Quanto o cliente paga por este tamanho. Use vírgula para os centavos. Exemplo: 159,90.',
  'Preço antigo (opcional)': 'O valor de antes de uma promoção. Precisa ser maior que o preço de venda. Por enquanto fica só registrado aqui: a loja ainda não mostra.',
  'O que fazer': 'Adicionar: chegaram peças novas. Retirar: peças que saíram sem passar pela loja, como defeito, perda ou venda por fora. As vendas com pedido já descontam sozinhas.',
  'Quantas peças': 'Só a quantidade que entrou ou saiu, não o total. Exemplo: havia 5 e chegaram 10, escreva 10.',
  Motivo: 'Uma anotação para você lembrar depois por que o estoque mudou. O cliente não vê.',
  'Situação do tamanho': '"Esgotado" impede o cliente de escolher este tamanho. As outras opções deixam o tamanho à venda. Isto não muda a quantidade em estoque.',
  // Adicionar tamanho
  SKU: 'Código único desta peça, para você identificar no estoque. Não pode repetir. Exemplo: MOLETOM-PRETO-P.',
  'Cor (identificador)': 'A cor escrita simples: minúscula, sem acento e sem espaço. Use sempre igual para a mesma cor, porque é ela que liga as fotos ao tamanho. Exemplo: preto.',
  'Cor (nome)': 'O nome da cor que o cliente lê na loja. Exemplo: Preto.',
  // Textos do produto
  'Descrição curta': 'Uma frase de apresentação da peça.',
  'Composição': 'Do que o tecido é feito. Copie da etiqueta. Exemplo: 50% algodão, 50% poliéster.',
  Origem: 'Onde a peça foi fabricada. Exemplo: Fabricado no Brasil.',
  // Fotos
  Finalidade: 'O que a foto mostra. O cliente vê esse nome junto da foto. A "Principal" é a que aparece no catálogo e no quadro da galeria 3D: use uma por cor.',
  'Texto alternativo': 'Descrição da foto para quem não enxerga e usa leitor de tela. O painel já sugere uma; mude se quiser.',
  // Cadastro de produto
  'Tamanhos (separados por vírgula)': 'Cada tamanho vira um item com preço e estoque próprios. Exemplo: P, M, G, GG.',
  'Estoque por tamanho': 'Quantas peças há de CADA tamanho. Com 4 tamanhos e estoque 10, são 40 peças no total.',
  // Envio
  'Peso (gramas)': 'Peso da peça já embalada. Os Correios usam para calcular o frete. Exemplo: 600 gramas.',
  'Comprimento (cm)': 'Lado maior do pacote pronto, em centímetros inteiros.',
  'Largura (cm)': 'Lado menor do pacote pronto, em centímetros inteiros.',
  'Altura (cm)': 'Altura do pacote fechado, em centímetros inteiros.',
  'CEP de onde os pacotes saem': 'O CEP de onde você posta. Os Correios calculam o frete dele até o CEP do cliente.',
  'Código do serviço nos Correios': 'Número do serviço no seu contrato com os Correios. PAC é 03298 e SEDEX é 03220.',
  'Dias a somar no prazo': 'Tempo que você leva para preparar o pacote. É somado ao prazo que o cliente vê. Use 0 para não somar nada.',
  // Pedidos e estações
  'Código de rastreio': 'Código que os Correios dão na postagem. O cliente acompanha a entrega por ele em "Meus pedidos".',
  'Cor exibida': 'Qual cor da peça fica exposta nesta estação da galeria.',
  'Estação ativa': 'Desmarcada, a sua peça sai desta estação da galeria.',
};

let seq = 0;
// Nome do campo; se houver ajuda, vem com o botão "?" que abre e fecha a explicação logo abaixo.
export function labelNodes(forId, text, ...extra) {
  const label = el('label', { for: forId, text }, ...extra);
  return HELP[text] ? helpRow(label, text, HELP[text]) : [label];
}
export function helpRow(title, name, text) {
  const id = `ajuda-${++seq}`;
  const box = el('p', { id, class: 'help-text', text, hidden: '' });
  const b = el('button', { type: 'button', class: 'help-btn', text: '?', 'aria-label': `O que é: ${name}`, 'aria-expanded': 'false', 'aria-controls': id });
  b.addEventListener('click', () => {
    box.hidden = !box.hidden;
    b.setAttribute('aria-expanded', String(!box.hidden));
  });
  return [el('div', { class: 'label-row' }, title, b), box];
}
