// Pré-postagem com etiqueta no MeusCorreios (sistema da agência), conforme o swagger
// meuscorreios_api_prepostagem.yaml (versão 2026-12-08). O token vai no corpo, só a partir do servidor.

const TIMEOUT_MS = 25_000;

// definite = o serviço recusou e nada foi criado; o resto é incerto (pode ter criado).
const refusal = (message) => Object.assign(new Error(String(message).slice(0, 120)), { definite: true });

export function createMeusCorreios({ url, token, card, sender }, { fetchImpl = fetch } = {}) {
  return {
    async createLabel({ recipient: r, pack, service, declaration, orderNumber, items }) {
      const res = await fetchImpl(`${url}/APIMCCriPrePos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        body: JSON.stringify({
          parmIn: {
            Token: token, dstxrmtcod: sender, dstxcar: card,
            dstnom: r.name, dstend: r.street, dstendnum: r.number, dstcpl: r.complement ?? '',
            dstbai: r.district ?? '', dstcid: r.city, dstest: r.state, dstxcep: Number(r.cep),
            dstxemail: r.email ?? '', ...(r.phone ? { dstxcel: Number(r.phone) } : {}), cpfCnpj: r.document ?? '',
            dstxnfi: String(orderNumber), impetq: declaration ? 'PDFDCE' : 'PDF', isentoDCE: !declaration,
            servicos: [{ servico: service }],
            objetos: [{ dstxItem: 1, dstxpes: pack.weightG, dstxvo1: pack.heightCm, dstxvo2: pack.widthCm, dstxvo3: pack.lengthCm }],
            ctu: items.map((i) => ({ ctuQua: i.quantity, ctuDes: i.description.slice(0, 60), ctuPes: i.weightG, ctuVal: i.unitCents / 100 })),
          },
        }),
      });
      if (!res.ok) throw new Error(`meuscorreios_${res.status}`);
      const out = (await res.json().catch(() => null))?.parmOut;
      if (out?.erro) throw refusal(out.erro);
      const item = out?.prepos?.[0];
      if (item?.erroItem) throw refusal(item.erroItem);
      if (!item?.dstxetq) throw new Error('meuscorreios_bad_response');
      const link = String(item.etqSRO ?? '');
      return {
        trackingCode: String(item.dstxetq).trim(),
        service: String(item.codectcod ?? service).trim().slice(0, 20),
        link: /^https:\/\/\S{1,490}$/.test(link) ? link : '',
        pdf: typeof item.etqPDF === 'string' && item.etqPDF ? item.etqPDF : null,
      };
    },
  };
}
