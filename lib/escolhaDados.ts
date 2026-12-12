// Junta os dados da página da ação para a comparação com o setor, os múltiplos históricos e o checklist de compra.
import { acoesDaEmpresa, lerLinhaBolsa, type LinhaBolsa } from "./bolsa";
import { cotacaoHistorica } from "./cotacao";
import { dadosCvmPorTicker, type DadosCvm } from "./cvm";
import { tabelaFundamentus } from "./garimpo";
import { ehFinanceira } from "./qualidade";
import type { Analise } from "./db";
import type { Fundamentos } from "./mercado";
import {
  compararComSetor, historicoMultiplos, montarChecklist, precoMedioPorAno,
  type Checklist, type ComparacaoSetor, type HistoricoMultiplos, type Multiplos,
} from "./escolha";

export function multiplosDe(b: LinhaBolsa, cvm: DadosCvm | undefined): Multiplos {
  return {
    ticker: b.ticker, empresa: cvm?.cdCvm ?? null, setor: cvm?.setor ?? null, liquidez: b.liquidez,
    pl: b.pl, pvp: b.pvp, dy: b.dy, roe: b.roe, margemLiquida: b.margemLiquida ?? null, divida: b.divida ?? null,
    evEbitda: b.evEbitda ?? null, roic: b.roic ?? null,
  };
}

export type DadosEscolha = { setor: ComparacaoSetor | null; historico: HistoricoMultiplos | null; checklist: Checklist };

/** Tudo para a decisão de compra de uma ação da B3. Cada parte que falhar (Fundamentus, CVM, Yahoo) só fica sem dado. */
export async function dadosEscolha(a: Analise): Promise<DadosEscolha> {
  const [linhas, cvm] = await Promise.all([
    tabelaFundamentus()
      .then((t) => t.acoes.map(lerLinhaBolsa).filter((b): b is LinhaBolsa => b != null))
      .catch(() => [] as LinhaBolsa[]),
    dadosCvmPorTicker().catch(() => new Map<string, DadosCvm>()),
  ]);
  const linha = linhas.find((b) => b.ticker === a.ticker) ?? null;
  const meu = cvm.get(a.ticker);
  const fund = (a.indicadores ?? null) as Fundamentos | null;

  // Setor: os números do Fundamentus de toda a bolsa, agrupados pelo setor da CVM
  const todas = linhas.map((b) => multiplosDe(b, cvm.get(b.ticker)));
  const alvo = linha ? multiplosDe(linha, meu) : null;
  const setor = alvo ? compararComSetor(alvo, todas) : null;

  // Histórico: preço médio de cada ano (Yahoo, mensal) contra lucro e dividendos do ano (CVM)
  let historico: HistoricoMultiplos | null = null;
  const acoes = linha ? acoesDaEmpresa(linha) : null;
  if (meu?.anos.length && acoes) {
    const cot = await cotacaoHistorica(`${a.ticker}.SA`, "max").catch(() => null);
    if (cot?.pontos.length) {
      historico = historicoMultiplos({
        anos: meu.anos,
        precoPorAno: precoMedioPorAno(cot.pontos, new Date().getFullYear()),
        acoes,
        plAtual: a.preco && a.lpa && a.lpa > 0 ? a.preco / a.lpa : linha?.pl ?? null,
        dyAtual: a.dy_12m ?? linha?.dy ?? null,
      });
    }
  }

  const financeira = ehFinanceira(fund) || ehFinanceira({ setor: meu?.setor ?? null, subsetor: null } as Fundamentos);
  const checklist = montarChecklist({
    constancia: meu?.constancia ?? null,
    roe: a.roe ?? linha?.roe ?? null,
    divida: linha?.divida ?? null,
    financeira,
    margemLiquida: fund?.margemLiquida ?? linha?.margemLiquida ?? null,
    liquidez: linha?.liquidez ?? fund?.volumeMedio ?? null,
    margem: a.margem,
    setor,
    historico,
  });
  return { setor, historico, checklist };
}
