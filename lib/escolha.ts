// Ferramentas para decidir a compra de uma ação: comparação com as empresas do mesmo setor, múltiplos de hoje contra a
// média da própria empresa e o checklist "ótima empresa a bom preço". Só contas, sem banco nem rede (dá para testar).
import { BOA_EMPRESA, type Constancia } from "./boaEmpresa";

// ---------------------------------------------------------------------------------------------------------------------
// 1) Comparação com o setor

/** Os números de uma ação usados na comparação (P/L e P/VP negativos ficam de fora da mediana). */
export type Multiplos = {
  ticker: string;
  empresa: number | null; // código CVM: junta as classes da mesma empresa (PETR3 e PETR4 contam uma vez)
  setor: string | null;
  liquidez: number | null;
  pl: number | null;
  pvp: number | null;
  dy: number | null;
  roe: number | null;
  margemLiquida: number | null;
  divida: number | null;
  evEbitda: number | null;
  roic: number | null;
};

type Chave = "pl" | "pvp" | "evEbitda" | "dy" | "roe" | "roic" | "margemLiquida" | "divida";

/** O que é melhor em cada indicador: P/L menor é mais barato, ROE maior é mais rentável. */
export const ITENS_SETOR: { id: Chave; rotulo: string; melhor: "menor" | "maior"; formato: "x" | "pct"; dica: string }[] = [
  { id: "pl", rotulo: "P/L", melhor: "menor", formato: "x", dica: "Anos de lucro para pagar o preço. Menor que o setor: mais barata" },
  { id: "pvp", rotulo: "P/VP", melhor: "menor", formato: "x", dica: "Preço sobre o patrimônio. Menor que o setor: mais barata" },
  { id: "evEbitda", rotulo: "EV/EBITDA", melhor: "menor", formato: "x", dica: "Valor da empresa com a dívida sobre a geração de caixa operacional" },
  { id: "dy", rotulo: "Dividend yield", melhor: "maior", formato: "pct", dica: "Dividendos dos últimos 12 meses sobre o preço" },
  { id: "roe", rotulo: "ROE", melhor: "maior", formato: "pct", dica: "Lucro sobre o patrimônio: quanto a empresa rende com o dinheiro dos sócios" },
  { id: "roic", rotulo: "ROIC", melhor: "maior", formato: "pct", dica: "Retorno sobre todo o capital investido (sócios e dívida)" },
  { id: "margemLiquida", rotulo: "Margem líquida", melhor: "maior", formato: "pct", dica: "Quanto sobra de lucro de cada R$ 100 vendidos" },
  { id: "divida", rotulo: "Dív. bruta/PL", melhor: "menor", formato: "x", dica: "Dívida bruta sobre o patrimônio (bancos não têm o dado)" },
];

/** Liquidez mínima de um par para entrar na mediana (ação sem negócio distorce o setor). */
export const LIQUIDEZ_PAR = 100_000;
/** Pares mínimos para a mediana valer alguma coisa. */
export const PARES_MINIMOS = 3;

export function mediana(v: (number | null | undefined)[]): number | null {
  const n = v.filter((x): x is number => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!n.length) return null;
  const m = Math.floor(n.length / 2);
  return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2;
}

/** Valor que entra na mediana: P/L, P/VP e EV/EBITDA só positivos (negativo é prejuízo ou patrimônio negativo). */
function valido(id: Chave, v: number | null): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  if ((id === "pl" || id === "pvp" || id === "evEbitda") && v <= 0) return null;
  if (id === "divida" && v < 0) return null;
  return v;
}

/** Uma ação por empresa (a mais negociada), só as com liquidez mínima. */
function umaPorEmpresa<T extends Pick<Multiplos, "ticker" | "empresa" | "liquidez">>(linhas: T[]): T[] {
  const porEmpresa = new Map<string, T>();
  for (const l of linhas) {
    if ((l.liquidez ?? 0) < LIQUIDEZ_PAR) continue;
    const k = l.empresa != null ? `cvm:${l.empresa}` : l.ticker.slice(0, 4);
    const ja = porEmpresa.get(k);
    if (!ja || (l.liquidez ?? 0) > (ja.liquidez ?? 0)) porEmpresa.set(k, l);
  }
  return [...porEmpresa.values()];
}

/** Mediana do P/L de cada setor (para a coluna "P/L × setor" do ranking). Setor com menos de 3 empresas: fica de fora. */
export function plMedianoPorSetor(linhas: Pick<Multiplos, "ticker" | "empresa" | "setor" | "liquidez" | "pl">[]): Map<string, number> {
  const grupos = new Map<string, typeof linhas>();
  for (const l of umaPorEmpresa(linhas)) if (l.setor) grupos.set(l.setor, [...(grupos.get(l.setor) ?? []), l]);
  const r = new Map<string, number>();
  for (const [setor, ls] of grupos) {
    const vs = ls.map((l) => valido("pl", l.pl));
    if (vs.filter((v) => v != null).length < PARES_MINIMOS) continue;
    const m = mediana(vs);
    if (m != null) r.set(setor, m);
  }
  return r;
}

export type ItemSetor = {
  id: Chave;
  rotulo: string;
  dica: string;
  formato: "x" | "pct";
  valor: number | null;
  mediana: number | null;
  /** true: melhor que a mediana do setor; false: pior; null: sem dado. */
  melhor: boolean | null;
  /** Posição entre as empresas do setor (1 = a melhor), contando só as com o dado. */
  posicao: number | null;
  total: number;
};

export type ComparacaoSetor = {
  setor: string;
  empresas: number; // pares na mediana, sem contar a própria
  itens: ItemSetor[];
  pares: Multiplos[]; // as maiores do setor por liquidez (para a tabela), já com a própria
  /** P/L da ação ÷ mediana do setor − 1 (−0,3 = 30% mais barata que o setor). */
  plVsSetor: number | null;
};

/** Compara a ação com as outras empresas do mesmo setor (setor da CVM). Null: sem setor ou poucos pares. */
export function compararComSetor(alvo: Multiplos, todas: Multiplos[], maxPares = 8): ComparacaoSetor | null {
  if (!alvo.setor) return null;
  const doSetor = umaPorEmpresa(todas.filter((l) => l.setor === alvo.setor));
  const mesma = (l: Multiplos) => l.ticker === alvo.ticker || (alvo.empresa != null && l.empresa === alvo.empresa);
  const pares = doSetor.filter((l) => !mesma(l));
  if (pares.length < PARES_MINIMOS) return null;
  const comAlvo = [alvo, ...pares];
  const itens: ItemSetor[] = ITENS_SETOR.map((it) => {
    const valor = valido(it.id, alvo[it.id]);
    const m = mediana(pares.map((p) => valido(it.id, p[it.id])));
    const vals = comAlvo.map((p) => valido(it.id, p[it.id])).filter((v): v is number => v != null);
    const posicao = valor == null ? null : 1 + vals.filter((v) => (it.melhor === "menor" ? v < valor : v > valor)).length;
    return {
      id: it.id, rotulo: it.rotulo, dica: it.dica, formato: it.formato, valor, mediana: m,
      melhor: valor == null || m == null || valor === m ? null : it.melhor === "menor" ? valor < m : valor > m,
      posicao, total: vals.length,
    };
  });
  const pl = itens.find((i) => i.id === "pl")!;
  return {
    setor: alvo.setor,
    empresas: pares.length,
    itens,
    pares: [alvo, ...[...pares].sort((a, b) => (b.liquidez ?? 0) - (a.liquidez ?? 0)).slice(0, maxPares)],
    plVsSetor: pl.valor != null && pl.mediana ? pl.valor / pl.mediana - 1 : null,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// 2) Múltiplos de hoje contra a média da própria empresa

export type AnoMultiplo = { ano: number; preco: number; pl: number | null; dy: number | null };

export type HistoricoMultiplos = {
  anos: AnoMultiplo[]; // do mais antigo ao mais recente
  plMedio: number | null;
  dyMedio: number | null;
  plAtual: number | null;
  dyAtual: number | null;
  /** P/L de hoje ÷ média − 1 (−0,25 = 25% abaixo do P/L de costume). */
  plVsMedia: number | null;
  /** DY de hoje ÷ média − 1 (+0,3 = paga 30% a mais que de costume pelo preço). */
  dyVsMedia: number | null;
};

/** Preço médio de cada ano completo a partir de pontos (ms, fechamento). */
export function precoMedioPorAno(pontos: { t: number; c: number }[], anoAtual: number): Map<number, number> {
  const soma = new Map<number, { s: number; n: number }>();
  for (const p of pontos) {
    const ano = new Date(p.t).getUTCFullYear();
    if (ano >= anoAtual || !(p.c > 0)) continue;
    const x = soma.get(ano) ?? { s: 0, n: 0 };
    soma.set(ano, { s: x.s + p.c, n: x.n + 1 });
  }
  return new Map([...soma].filter(([, x]) => x.n >= 6).map(([ano, x]) => [ano, x.s / x.n])); // ano com pelo menos 6 meses
}

/**
 * P/L e dividend yield de cada um dos últimos 5 anos: preço médio do ano × ações de hoje ÷ lucro (ou dividendos) do ano na
 * CVM. As ações são as de hoje (o Yahoo já ajusta desdobramentos), então emissões grandes distorcem um pouco os anos antigos.
 * Ano com prejuízo fica sem P/L (não entra na média). Precisa de 3 anos com P/L.
 */
export function historicoMultiplos(d: {
  anos: { ano: number; lucro: number; dividendos: number | null }[];
  precoPorAno: Map<number, number>;
  acoes: number | null;
  plAtual: number | null;
  dyAtual: number | null;
  maxAnos?: number;
}): HistoricoMultiplos | null {
  if (!d.acoes || d.acoes <= 0) return null;
  const temDividendo = d.anos.some((l) => (l.dividendos ?? 0) > 0);
  const anos = [...d.anos]
    .filter((l) => d.precoPorAno.has(l.ano))
    .sort((a, b) => a.ano - b.ano)
    .slice(-(d.maxAnos ?? 5))
    .map((l) => {
      const preco = d.precoPorAno.get(l.ano)!;
      const valorMercado = preco * d.acoes!;
      return {
        ano: l.ano,
        preco,
        pl: l.lucro > 0 ? valorMercado / l.lucro : null,
        dy: temDividendo ? (l.dividendos ?? 0) / valorMercado : null,
      };
    });
  const pls = anos.map((a) => a.pl).filter((v): v is number => v != null && v < 100);
  if (pls.length < 3) return null;
  const media = (v: number[]) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : null);
  const plMedio = media(pls);
  const dyMedio = media(anos.map((a) => a.dy).filter((v): v is number => v != null));
  const plAtual = d.plAtual != null && d.plAtual > 0 ? d.plAtual : null;
  const dyAtual = d.dyAtual ?? null;
  return {
    anos, plMedio, dyMedio, plAtual, dyAtual,
    plVsMedia: plAtual != null && plMedio ? plAtual / plMedio - 1 : null,
    dyVsMedia: dyAtual != null && dyMedio ? dyAtual / dyMedio - 1 : null,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// 3) Checklist "ótima empresa a bom preço"

export type ItemChecklist = {
  grupo: "empresa" | "preco";
  texto: string;
  ok: boolean | null; // null: sem dado para julgar
  detalhe: string;
};

export type Veredito = { titulo: string; tom: "bom" | "atencao" | "ruim" | "neutro"; texto: string };

export type Checklist = {
  itens: ItemChecklist[];
  empresa: { ok: number; total: number };
  preco: { ok: number; total: number };
  veredito: Veredito;
};

const p0 = (v: number) => `${Math.round(v * 100)}%`;
const x1 = (v: number) => v.toFixed(1).replace(".", ",");
const brlMi = (v: number) => (v >= 1e9 ? `R$ ${x1(v / 1e9)} bi` : `R$ ${Math.round(v / 1e6)} mi`);

/** Diferença relativa em texto: −0,25 -> "25% abaixo". */
/** Diferença mínima para contar como "mais barata" (2% abaixo da média é ruído, não desconto). */
export const DIFERENCA_MINIMA = 0.05;

const relativo = (v: number, abaixo = "abaixo", acima = "acima") => `${p0(Math.abs(v))} ${v <= 0 ? abaixo : acima}`;

export function montarChecklist(d: {
  constancia: Constancia | null;
  roe: number | null;
  divida: number | null;
  financeira: boolean;
  margemLiquida: number | null;
  liquidez: number | null;
  margem: number | null; // até o preço teto
  setor: ComparacaoSetor | null;
  historico: HistoricoMultiplos | null;
}): Checklist {
  const c = BOA_EMPRESA;
  const itens: ItemChecklist[] = [];
  const k = d.constancia;
  const temHist = k != null && k.anos >= c.anosMinimos;

  itens.push({
    grupo: "empresa", texto: "Lucro na maioria dos anos",
    ok: temHist ? k!.anosComLucro >= Math.ceil(k!.anos * c.lucroMinimo) : null,
    detalhe: k ? `lucro em ${k.anosComLucro} de ${k.anos} anos (mínimo ${p0(c.lucroMinimo)})` : "sem balanços na CVM",
  });
  itens.push({
    grupo: "empresa", texto: "Paga dividendos com frequência",
    ok: temHist ? k!.anosComDividendo >= Math.ceil(k!.anos * c.dividendoMinimo) : null,
    detalhe: k ? `dividendo ou JCP em ${k.anosComDividendo} de ${k.anos} anos` : "sem balanços na CVM",
  });
  itens.push({
    grupo: "empresa", texto: "Lucro crescendo ao longo dos anos",
    ok: k?.crescimentoLucro == null ? null : k.crescimentoLucro > 0,
    detalhe: k?.crescimentoLucro == null ? "sem histórico suficiente" : `${k.crescimentoLucro >= 0 ? "+" : "−"}${x1(Math.abs(k.crescimentoLucro) * 100)}% ao ano em 10 anos`,
  });
  itens.push({
    grupo: "empresa", texto: `ROE de pelo menos ${p0(c.roeMinimo)}`,
    ok: d.roe == null ? null : d.roe >= c.roeMinimo,
    detalhe: d.roe == null ? "sem dado" : `ROE de ${x1(d.roe * 100)}%`,
  });
  const margemSetor = d.setor?.itens.find((i) => i.id === "margemLiquida");
  itens.push({
    grupo: "empresa", texto: "Margem líquida saudável",
    ok: d.margemLiquida == null ? null : margemSetor?.mediana != null ? d.margemLiquida > 0 && d.margemLiquida >= margemSetor.mediana : d.margemLiquida > 0,
    detalhe:
      d.margemLiquida == null
        ? "sem dado"
        : `${x1(d.margemLiquida * 100)}%${margemSetor?.mediana != null ? ` (setor: ${x1(margemSetor.mediana * 100)}%)` : ""}`,
  });
  itens.push({
    grupo: "empresa", texto: "Dívida sob controle",
    ok: d.financeira ? null : d.divida == null ? null : d.divida <= c.dividaMaxima,
    detalhe: d.financeira ? "banco ou seguradora: dívida não se aplica" : d.divida == null ? "sem dado" : `dívida bruta de ${x1(d.divida)}x o patrimônio (máximo ${c.dividaMaxima}x)`,
  });
  itens.push({
    grupo: "empresa", texto: "Fácil de comprar e vender",
    ok: d.liquidez == null ? null : d.liquidez >= c.liquidezMinima,
    detalhe: d.liquidez == null ? "sem dado" : `${brlMi(d.liquidez)} negociados por dia`,
  });

  itens.push({
    grupo: "preco", texto: "Abaixo do preço teto",
    ok: d.margem == null ? null : d.margem > 0,
    detalhe: d.margem == null ? "sem preço teto" : d.margem > 0 ? `pode subir ${p0(d.margem)} até o teto` : `${p0(-d.margem / (1 + d.margem))} acima do teto`,
  });
  const h = d.historico;
  itens.push({
    grupo: "preco", texto: "P/L pelo menos 5% abaixo da própria média",
    ok: h?.plVsMedia == null ? null : h.plVsMedia <= -DIFERENCA_MINIMA,
    detalhe: h?.plVsMedia == null || h.plMedio == null || h.plAtual == null ? "sem histórico suficiente" : `P/L ${x1(h.plAtual)} contra ${x1(h.plMedio)} de média (${relativo(h.plVsMedia)})`,
  });
  itens.push({
    grupo: "preco", texto: "Dividend yield pelo menos 5% acima da própria média",
    ok: h?.dyVsMedia == null ? null : h.dyVsMedia >= DIFERENCA_MINIMA,
    detalhe: h?.dyVsMedia == null || h.dyMedio == null || h.dyAtual == null ? "sem histórico suficiente" : `${x1(h.dyAtual * 100)}% contra ${x1(h.dyMedio * 100)}% de média`,
  });
  const s = d.setor;
  itens.push({
    grupo: "preco", texto: "P/L pelo menos 5% abaixo do setor",
    ok: s?.plVsSetor == null ? null : s.plVsSetor <= -DIFERENCA_MINIMA,
    detalhe:
      s?.plVsSetor == null
        ? s ? "sem P/L para comparar" : "sem pares suficientes no setor"
        : `${relativo(s.plVsSetor)} da mediana de ${s.empresas} empresas de ${s.setor}`,
  });

  const conta = (g: ItemChecklist["grupo"]) => {
    const is = itens.filter((i) => i.grupo === g && i.ok != null);
    return { ok: is.filter((i) => i.ok).length, total: is.length };
  };
  const empresa = conta("empresa");
  const preco = conta("preco");
  return { itens, empresa, preco, veredito: veredito(empresa, preco, d.margem) };
}

/** Empresa boa = pelo menos 75% dos itens de empresa; preço bom = abaixo do teto e metade dos outros sinais de preço. */
export function veredito(empresa: { ok: number; total: number }, preco: { ok: number; total: number }, margem: number | null): Veredito {
  if (empresa.total < 3) return { titulo: "Dados insuficientes", tom: "neutro", texto: "Faltam balanços para julgar a empresa. Olhe com mais cuidado antes de comprar." };
  const boa = empresa.ok / empresa.total >= 0.75;
  const razoavel = empresa.ok / empresa.total >= 0.5;
  const abaixoTeto = margem != null && margem > 0;
  const barata = abaixoTeto && preco.total > 0 && preco.ok / preco.total >= 0.5;
  if (boa && barata) return { titulo: "Ótima empresa a bom preço", tom: "bom", texto: "Passa na maior parte dos critérios de qualidade e está barata pelo teto, pela própria história ou pelo setor." };
  if (boa && abaixoTeto) return { titulo: "Ótima empresa, preço razoável", tom: "bom", texto: "Está abaixo do teto, mas não está barata contra a própria média ou o setor. Compra aos poucos." };
  if (boa) return { titulo: "Ótima empresa, espere o preço", tom: "atencao", texto: "A empresa é boa, mas está acima do preço teto. Vale cadastrar um preço-alvo e esperar." };
  if (razoavel && abaixoTeto) return { titulo: "Barata, mas com ressalvas", tom: "atencao", texto: "O preço atrai, mas a empresa falha em critérios importantes. Veja os itens em vermelho antes de comprar." };
  return { titulo: "Fora do perfil", tom: "ruim", texto: "Falha em vários critérios de qualidade. Preço baixo em empresa fraca costuma ser armadilha." };
}
