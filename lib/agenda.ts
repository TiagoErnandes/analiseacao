// Agenda de proventos (como a dos consolidadores: Status Invest, Investidor10, Kinvo):
// - "A receber": a data com já passou e o pagamento ainda vai cair. Valor pelas cotas que você tinha na data com.
// - "Anunciado": a empresa aprovou, mas a data com ainda vai chegar. Valor pelas cotas de hoje (estimativa).
// Ações: proventos anunciados na B3 (com data com e data de pagamento). FIIs e outros: a B3 não traz a data
// de pagamento aqui, então entra o que teve data ex nos últimos 20 dias (Yahoo), com o pagamento "a confirmar".
// Valores líquidos: JCP com IR retido na fonte (15% até 2025, 17,5% a partir de 2026); dividendos isentos, exceto
// a retenção de 10% da Lei 15.270/2025: dividendos de uma mesma empresa acima de R$ 50 mil no mês para a mesma pessoa
// (sobre o total do mês). Lucros de até 2025 com distribuição aprovada até 31/12/2025 continuam isentos.
import { infoB3 } from "./cvm";
import { query } from "./db";
import { aliquotaJcp, dataComDaEx } from "./proventos";
import { eventosDe, fatorDepoisDe, type Evento } from "./eventos";

export type ItemAgenda = {
  ticker: string;
  tipo: string; // DIVIDENDO, JCP, RENDIMENTO...
  jcp: boolean;
  dataCom: string; // AAAA-MM-DD
  pagamento: string | null; // null = a confirmar
  valorPorCota: number;
  quantidade: number;
  bruto: number;
  liquido: number;
  situacao: "a_receber" | "anunciado";
  aprovadoEm: string | null;
  retencao10: number; // IR de 10% (dividendos acima de R$ 50 mil no mês da mesma empresa)
};

export const LIMITE_DIVIDENDO_MES = 50_000;
export const RETENCAO_DIVIDENDO = 0.1;

export type Agenda = {
  itens: ItemAgenda[];
  aReceber: number; // líquido, data com já passou
  anunciado: number; // líquido estimado, data com por vir
  porMes: { mes: string; valor: number }[]; // pelo mês de pagamento (sem data = mês corrente)
  retencao10: number;
};

const ehJcp = (tipo: string) => /JRS|JUROS|JCP/i.test(tipo);
const dia = (d: Date) => d.toISOString().slice(0, 10);

type Op = { ticker: string; data: string; tipo: "C" | "V"; quantidade: number };

/**
 * Quantas cotas havia ao fim do dia `data` (pelas compras e vendas lançadas; o resto conta desde `desde`).
 * `emCotasDaData`: converte de volta para as cotas daquele dia (antes de desdobramentos e bonificações posteriores).
 */
function quantidadeEm(ops: Op[], evs: Evento[], posicao: { quantidade: number; desde: string }, data: string, emCotasDaData: boolean): number {
  const hoje = (o: Op) => Number(o.quantidade) * fatorDepoisDe(evs, o.data) * (o.tipo === "C" ? 1 : -1);
  const liquido = ops.reduce((s, o) => s + hoje(o), 0);
  let q = ops.filter((o) => o.data <= data).reduce((s, o) => s + hoje(o), 0);
  if (posicao.quantidade - liquido > 0 && posicao.desde <= data) q += posicao.quantidade - liquido;
  const fator = emCotasDaData ? fatorDepoisDe(evs, data) : 1;
  return Math.max(0, Math.floor((q / fator) * 1e6 + 1e-6) / 1e6);
}

export async function agendaProventos(
  posicoes: { ticker: string; tipo: string; quantidade: number; desde: string; cambio: number }[],
  usuarioId: number | null,
  hoje = new Date(),
): Promise<Agenda> {
  const hojeIso = dia(hoje);
  const vazia: Agenda = { itens: [], aReceber: 0, anunciado: 0, porMes: [], retencao10: 0 };
  // Só ativos em reais (no exterior o imposto e a data são outros)
  const nacionais = posicoes.filter((p) => p.tipo !== "renda_fixa" && p.tipo !== "cripto" && p.cambio === 1 && p.quantidade > 0);
  if (nacionais.length === 0) return vazia;
  const tickers = nacionais.map((p) => p.ticker);
  const [ops, yahoo, eventos] = await Promise.all([
    query<Op>(
      "select ticker, data::text, tipo, quantidade from operacoes where ticker = any($1) and usuario_id is not distinct from $2 order by data, id",
      [tickers, usuarioId],
    ).catch(() => [] as Op[]),
    query<{ ticker: string; data: string; valor: number }>(
      "select ticker, data::text, valor from proventos where ticker = any($1) and data >= current_date - 20 order by data",
      [tickers],
    ).catch(() => [] as { ticker: string; data: string; valor: number }[]),
    eventosDe(tickers),
  ]);

  const itens: ItemAgenda[] = [];
  const doB3 = new Set<string>(); // tickers que vieram da B3 (não repetir com o Yahoo)
  await Promise.all(
    nacionais
      .filter((p) => p.tipo === "acao")
      .map(async (p) => {
        const info = await infoB3(p.ticker, { semEsperar: true }).catch(() => null);
        if (!info) return;
        doB3.add(p.ticker);
        const minhas = ops.filter((o) => o.ticker === p.ticker);
        for (const pr of info.proventos) {
          if (!pr.dataCom || !pr.valor || pr.valor <= 0) continue;
          const pago = pr.pagamento != null && pr.pagamento < hojeIso;
          const futuro = pr.dataCom >= hojeIso;
          if (pago || (!futuro && pr.pagamento == null)) continue; // já pago ou sem data e com data com passada
          // A B3 informa o valor por cota da época (sem ajuste de desdobramento)
          const quantidade = futuro ? p.quantidade : quantidadeEm(minhas, eventos.get(p.ticker) ?? [], p, pr.dataCom, true);
          if (quantidade <= 0) continue;
          const jcp = ehJcp(pr.tipo);
          const bruto = quantidade * pr.valor;
          itens.push({
            ticker: p.ticker,
            tipo: jcp ? "JCP" : pr.tipo.toUpperCase(),
            jcp,
            dataCom: pr.dataCom,
            pagamento: pr.pagamento,
            valorPorCota: pr.valor,
            quantidade,
            bruto,
            liquido: jcp ? bruto * (1 - aliquotaJcp(pr.dataCom)) : bruto,
            situacao: futuro ? "anunciado" : "a_receber",
            aprovadoEm: pr.aprovadoEm,
            retencao10: 0,
          });
        }
      }),
  );

  // FIIs, ETFs e ações sem dados da B3: data ex recente no Yahoo (o pagamento costuma vir em até 2 semanas)
  for (const d of yahoo) {
    if (doB3.has(d.ticker) || d.data > hojeIso || d.valor <= 0) continue;
    const p = nacionais.find((x) => x.ticker === d.ticker)!;
    const dataCom = dataComDaEx(d.data);
    // O Yahoo já ajusta o valor por cota aos desdobramentos: conta em cotas de hoje
    const quantidade = quantidadeEm(ops.filter((o) => o.ticker === d.ticker), eventos.get(d.ticker) ?? [], p, dataCom, false);
    if (quantidade <= 0) continue;
    const bruto = quantidade * d.valor;
    itens.push({
      ticker: d.ticker,
      tipo: p.tipo === "fii" ? "RENDIMENTO" : "PROVENTO",
      jcp: false,
      dataCom,
      pagamento: null,
      valorPorCota: d.valor,
      quantidade,
      bruto,
      liquido: bruto,
      situacao: "a_receber",
      aprovadoEm: null,
      retencao10: 0,
    });
  }

  // Lei 15.270/2025: dividendos (não JCP, não FII) da mesma empresa acima de R$ 50 mil no mês de pagamento
  const grupos = new Map<string, ItemAgenda[]>();
  for (const i of itens) {
    const p = nacionais.find((x) => x.ticker === i.ticker);
    if (i.jcp || p?.tipo !== "acao" || !i.pagamento || i.pagamento < "2026-01-01") continue;
    if (i.aprovadoEm && i.aprovadoEm <= "2025-12-31") continue; // lucro de até 2025 aprovado em 2025: isento
    const chave = `${i.ticker.slice(0, 4)}|${i.pagamento.slice(0, 7)}`;
    grupos.set(chave, [...(grupos.get(chave) ?? []), i]);
  }
  for (const g of grupos.values()) {
    if (g.reduce((s, i) => s + i.bruto, 0) <= LIMITE_DIVIDENDO_MES) continue;
    for (const i of g) {
      i.retencao10 = i.bruto * RETENCAO_DIVIDENDO;
      i.liquido = i.bruto - i.retencao10;
    }
  }

  itens.sort((a, b) => (a.pagamento ?? a.dataCom).localeCompare(b.pagamento ?? b.dataCom) || a.ticker.localeCompare(b.ticker));
  const porMes = new Map<string, number>();
  for (const i of itens) {
    const mes = (i.pagamento ?? hojeIso).slice(0, 7);
    porMes.set(mes, (porMes.get(mes) ?? 0) + i.liquido);
  }
  return {
    itens,
    aReceber: itens.filter((i) => i.situacao === "a_receber").reduce((s, i) => s + i.liquido, 0),
    anunciado: itens.filter((i) => i.situacao === "anunciado").reduce((s, i) => s + i.liquido, 0),
    retencao10: itens.reduce((s, i) => s + i.retencao10, 0),
    porMes: [...porMes].sort(([a], [b]) => a.localeCompare(b)).map(([mes, valor]) => ({ mes, valor })),
  };
}
