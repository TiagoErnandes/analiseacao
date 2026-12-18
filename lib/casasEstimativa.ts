// Estimativa NOSSA do valor intrínseco para ações que a casa de análise não cobre: o P/L implícito da casa
// (valor intrínseco ÷ lucro por ação) nas empresas do mesmo setor que ela cobre, vezes o lucro por ação da ação.
// É uma aproximação: a casa faz um valuation por empresa, com premissas que não vêm na planilha.
// Funções puras (sem banco), usadas no ranking e na página da ação.
import type { Analise } from "./db";
import { lpaNormalizado } from "./valuation";

/** Setores com pelo menos este número de empresas cobertas pela casa ganham estimativa. */
export const EMPRESAS_MINIMAS = 2;
/** P/L implícito fora desta faixa é descartado (lucro quase zero ou prejuízo distorcem a conta). */
const PL_MIN = 2;
const PL_MAX = 40;

export type MultiploSetor = { setor: string; pl: number; empresas: string[]; casa: string };
export type Estimativa = { valor: number; pl: number; setor: string; empresas: string[]; casa: string };

/** Lucro por ação usado no preço teto: o menor entre o de 12 meses e a média de 5 anos da CVM. */
export function lpaBase(a: Pick<Analise, "lpa" | "lpa_medio" | "indicadores">): number | null {
  const medio = a.lpa_medio ?? (typeof a.indicadores?.lpaMedio === "number" ? (a.indicadores.lpaMedio as number) : null);
  const l = lpaNormalizado(a.lpa, medio);
  return l != null && l > 0 ? l : null;
}

const mediana = (v: number[]) => {
  const s = [...v].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * P/L implícito mediano da casa em cada setor (setor da CVM), uma empresa por vez (PETR3 e PETR4 contam uma).
 * Só entram ações com valor próprio da casa (não o emprestado de outra classe).
 */
export function multiplosPorSetor(analises: Analise[]): MultiploSetor[] {
  const grupos = new Map<string, { pl: number; ticker: string; casa: string }[]>();
  const empresasVistas = new Set<string>();
  for (const a of analises) {
    const setor = a.setor_cvm;
    const proprio = a.casas?.find((c) => !c.classe);
    const lpa = lpaBase(a);
    if (!setor || !proprio || !lpa || (a.tipo ?? "acao") !== "acao") continue;
    const chave = a.empresa != null ? `e${a.empresa}` : a.ticker;
    if (empresasVistas.has(chave)) continue;
    const pl = proprio.valor / lpa;
    if (!(pl >= PL_MIN && pl <= PL_MAX)) continue;
    empresasVistas.add(chave);
    grupos.set(setor, [...(grupos.get(setor) ?? []), { pl, ticker: a.ticker, casa: proprio.casa }]);
  }
  return [...grupos]
    .filter(([, ls]) => ls.length >= EMPRESAS_MINIMAS)
    .map(([setor, ls]) => ({
      setor,
      pl: mediana(ls.map((l) => l.pl)),
      empresas: ls.map((l) => l.ticker).sort(),
      casa: [...new Set(ls.map((l) => l.casa))].join(" e "),
    }));
}

/** Estimativa para uma ação sem valor da casa: P/L do setor × lucro por ação. */
export function estimarPelaCasa(
  a: Pick<Analise, "lpa" | "lpa_medio" | "indicadores" | "tipo">,
  setor: string | null | undefined,
  multiplos: MultiploSetor[],
): Estimativa | null {
  if ((a.tipo ?? "acao") !== "acao" || !setor) return null;
  const m = multiplos.find((x) => x.setor === setor);
  const lpa = lpaBase(a);
  if (!m || !lpa) return null;
  return { valor: m.pl * lpa, pl: m.pl, setor: m.setor, empresas: m.empresas, casa: m.casa };
}
