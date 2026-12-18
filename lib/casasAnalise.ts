// Valor intrínseco de casas de análise (ex.: planilha "Exportar Excel" do Painel de Valuation da Mirai Investing).
// A planilha é importada no ranking pelo dono do site e vale para todos: uma linha por casa e por ação.
// O potencial é sempre recalculado com a cotação de hoje (a da planilha fica velha no dia seguinte).
import { lerXlsx, type Celula } from "./xlsx";
import { migrar, pool, query } from "./db";

export type ValorCasa = {
  casa: string;
  ticker: string;
  empresa: string | null;
  valor_intrinseco: number;
  valor_empresa: number | null; // valor total da empresa pela casa (valor intrínseco × ações)
  roe: number | null;
  atualizado: string | null; // AAAA-MM-DD, quando a casa revisou o valuation
  importado_em?: string;
};

export type LinhaCasa = Omit<ValorCasa, "casa" | "importado_em">;

let pronta = false;
async function criarTabela() {
  if (pronta) return;
  await migrar();
  await query(`
    create table if not exists valuation_casas (
      casa              text not null,
      ticker            text not null,
      empresa           text,
      valor_intrinseco  numeric not null,
      valor_empresa     numeric,
      roe               numeric,
      atualizado        date,
      importado_em      timestamptz not null default now(),
      primary key (casa, ticker)
    );
    create index if not exists valuation_casas_ticker on valuation_casas (ticker);
  `);
  pronta = true;
}

const sem = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** 7.07 / "R$ 7,07" / "15,80%" -> número (porcentagem vira fração). */
function numero(c: Celula): number | null {
  if (c == null || c === "") return null;
  if (typeof c === "number") return Number.isFinite(c) ? c : null;
  const t = c.replace(/R\$|\s/g, "");
  const porcento = t.endsWith("%");
  const n = Number(t.replace("%", "").replace(/\./g, "").replace(",", "."));
  if (!Number.isFinite(n)) return null;
  return porcento ? n / 100 : n;
}

/** Data do Excel (número de dias desde 30/12/1899) ou "12/11/2026" -> "2026-11-12". */
function data(c: Celula): string | null {
  if (typeof c === "number" && c > 20000 && c < 80000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.round(c) * 86_400_000).toISOString().slice(0, 10);
  }
  if (typeof c === "string") {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(c.trim());
    if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    if (/^\d{4}-\d{2}-\d{2}/.test(c.trim())) return c.trim().slice(0, 10);
  }
  return null;
}

/** Lê a planilha: procura a linha com "Ticker" e "Valor Intrínseco" e pega as colunas pelo nome. */
export function lerPlanilhaCasa(dados: Uint8Array): LinhaCasa[] {
  for (const aba of lerXlsx(dados)) {
    const iCab = aba.linhas.findIndex((l) => l.some((c) => typeof c === "string" && sem(c) === "ticker") && l.some((c) => typeof c === "string" && sem(c).includes("intrinseco")));
    if (iCab < 0) continue;
    const cab = aba.linhas[iCab].map((c) => (typeof c === "string" ? sem(c) : ""));
    const col = (...nomes: string[]) => cab.findIndex((c) => nomes.some((n) => c === n || c.includes(n)));
    const cTicker = col("ticker");
    const cVi = col("intrinseco");
    const cEmpresa = cab.findIndex((c) => c === "empresa" || c === "nome");
    const cValorEmpresa = col("valor da empresa", "valor de mercado");
    const cRoe = col("roe");
    const cData = col("atualizacao", "data");
    const linhas: LinhaCasa[] = [];
    const vistos = new Set<string>();
    for (const l of aba.linhas.slice(iCab + 1)) {
      const ticker = typeof l[cTicker] === "string" ? (l[cTicker] as string).trim().toUpperCase() : "";
      const vi = numero(l[cVi]);
      if (!/^[A-Z0-9]{2,8}$/.test(ticker) || vi == null || vi <= 0 || vistos.has(ticker)) continue;
      vistos.add(ticker);
      linhas.push({
        ticker,
        empresa: cEmpresa >= 0 && l[cEmpresa] != null ? String(l[cEmpresa]).trim() : null,
        valor_intrinseco: vi,
        valor_empresa: cValorEmpresa >= 0 ? numero(l[cValorEmpresa]) : null,
        roe: cRoe >= 0 ? numero(l[cRoe]) : null,
        atualizado: cData >= 0 ? data(l[cData]) : null,
      });
    }
    if (linhas.length) return linhas;
  }
  throw new Error('Não achei as colunas "Ticker" e "Valor Intrínseco" na planilha.');
}

/** Troca todos os valores da casa pelos da planilha (quem saiu da planilha sai do site). */
export async function salvarValoresCasa(casa: string, linhas: LinhaCasa[]): Promise<number> {
  await criarTabela();
  const client = await pool().connect();
  try {
    await client.query("begin");
    await client.query("delete from valuation_casas where casa = $1", [casa]);
    for (const l of linhas) {
      await client.query(
        `insert into valuation_casas (casa, ticker, empresa, valor_intrinseco, valor_empresa, roe, atualizado) values ($1, $2, $3, $4, $5, $6, $7)`,
        [casa, l.ticker, l.empresa, l.valor_intrinseco, l.valor_empresa, l.roe, l.atualizado],
      );
    }
    await client.query("commit");
    return linhas.length;
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
}

export async function apagarCasa(casa: string) {
  await criarTabela();
  await query("delete from valuation_casas where casa = $1", [casa]);
}

/** Todos os valores, por ticker (o mais recente primeiro). */
export async function valoresDasCasas(): Promise<Map<string, ValorCasa[]>> {
  await criarTabela();
  const linhas = await query<ValorCasa>(
    `select casa, ticker, empresa, valor_intrinseco, valor_empresa, roe, atualizado::text as atualizado, importado_em::text as importado_em
       from valuation_casas order by atualizado desc nulls last, casa`,
  );
  const mapa = new Map<string, ValorCasa[]>();
  for (const l of linhas) mapa.set(l.ticker, [...(mapa.get(l.ticker) ?? []), l]);
  return mapa;
}

export async function valoresDaCasaPara(ticker: string): Promise<(ValorCasa & { classe?: string })[]> {
  return valoresPara(await valoresDasCasas(), ticker);
}

/** Casas importadas: quantas ações e quando. */
export async function resumoCasas(): Promise<{ casa: string; acoes: number; importado_em: string }[]> {
  await criarTabela();
  return query(
    `select casa, count(*)::int as acoes, to_char(max(importado_em) at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as importado_em
       from valuation_casas group by casa order by casa`,
  );
}

/** Potencial até o valor intrínseco (mesma conta da margem do site: valor ÷ preço − 1). */
export const potencialCasa = (valor: number | null | undefined, preco: number | null | undefined) =>
  valor && preco && preco > 0 ? valor / preco - 1 : null;

/** Margem de segurança no jeito da Mirai: quanto o preço está abaixo do valor ((valor − preço) ÷ valor). */
export const margemSegurancaCasa = (valor: number | null | undefined, preco: number | null | undefined) =>
  valor && valor > 0 && preco ? 1 - preco / valor : null;

/** Nome da casa pelo nome do arquivo ("valuation-mirai-investing-2026-12-16.xlsx" -> "Mirai Investing"). */
export function casaPeloArquivo(nome: string): string {
  const base = nome.replace(/\.xlsx$/i, "").replace(/\d{4}-\d{2}-\d{2}/g, "").replace(/^valuation/i, "").replace(/[-_]+/g, " ").trim();
  return base ? base.replace(/\b\w/g, (l) => l.toUpperCase()) : "Casa de análise";
}

/** Valor da casa para um ticker. Sem valor para ele, usa o de outra classe da mesma empresa (BBDC3 vale para BBDC4),
 *  menos units (TAEE11 = 1 ON + 2 PN, outro valor por papel). */
export function valoresPara(mapa: Map<string, ValorCasa[]>, ticker: string): (ValorCasa & { classe?: string })[] {
  const proprios = mapa.get(ticker);
  if (proprios?.length) return proprios;
  const m = /^([A-Z]{4})(\d{1,2})$/.exec(ticker);
  if (!m || m[2] === "11") return [];
  const outros: (ValorCasa & { classe: string })[] = [];
  for (const sufixo of ["3", "4", "5", "6"]) {
    const t = m[1] + sufixo;
    if (t === ticker) continue;
    for (const v of mapa.get(t) ?? []) if (!outros.some((o) => o.casa === v.casa)) outros.push({ ...v, classe: t });
  }
  return outros;
}

/** P/L implícito da casa por setor, guardado pelo ranking para a página da ação (que não carrega a bolsa inteira). */
export async function guardarMultiplosSetor(m: import("./casasEstimativa").MultiploSetor[]) {
  await query(
    `insert into config (chave, valor) values ('casa_pl_setor', $1) on conflict (chave) do update set valor = excluded.valor`,
    [JSON.stringify(m)],
  );
}

export async function multiplosSetorGuardados(): Promise<import("./casasEstimativa").MultiploSetor[]> {
  const [l] = await query<{ valor: string }>("select valor from config where chave = 'casa_pl_setor'");
  try {
    return l ? JSON.parse(l.valor) : [];
  } catch {
    return [];
  }
}
