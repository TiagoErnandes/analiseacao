// Desdobramento, grupamento e bonificação: mudam a quantidade de cotas e o preço médio, sem mudar o custo total
// (na bonificação, o custo sobe pelo valor que a empresa atribui a cada ação nova, que é o custo para a Receita).
// Fonte automática: eventos "split" do Yahoo (a B3 chama de desdobramento, grupamento ou bonificação). Também dá para lançar à mão.
// Uso:
// - `atualizarEventos()` (agendador, depois da análise): busca os eventos dos ativos das carteiras e ajusta a quantidade e o
//   preço médio de quem tinha o ativo na data com (uma vez por pessoa, com opção de desfazer).
// - `fatorDepoisDe()`: converte quantidades de operações antigas para as cotas de hoje (proventos, IR e agenda).
import { migrar, pool, query } from "./db";

export type TipoEvento = "DESDOBRAMENTO" | "GRUPAMENTO" | "BONIFICACAO";
export type Evento = { ticker: string; data_com: string; tipo: TipoEvento; fator: number; custo: number | null; origem: string };

const UA = { "User-Agent": "Mozilla/5.0 (compatible; analiseacao/1.0)" };
const JANELA_AJUSTE_DIAS = 45; // só ajusta a carteira sozinho em eventos recentes (os antigos já devem estar na posição)

/** Classifica pelo fator: menor que 1 = grupamento; inteiro = desdobramento; quebrado acima de 1 = bonificação. */
export function tipoPeloFator(fator: number): TipoEvento {
  if (fator < 1) return "GRUPAMENTO";
  if (Math.abs(fator - Math.round(fator)) < 1e-6) return "DESDOBRAMENTO";
  return "BONIFICACAO";
}

export function descreverEvento(e: Pick<Evento, "tipo" | "fator">): string {
  if (e.tipo === "BONIFICACAO") return `bonificação de ${((e.fator - 1) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
  if (e.tipo === "GRUPAMENTO") return `grupamento ${Math.round(1 / e.fator)}:1`;
  return `desdobramento 1:${Math.round(e.fator)}`;
}

/** Produto dos fatores dos eventos com data com em `data` ou depois: quantas cotas de hoje vale 1 cota daquele dia. */
export function fatorDepoisDe(eventos: Pick<Evento, "data_com" | "fator">[], data: string): number {
  return eventos.filter((e) => e.data_com >= data).reduce((f, e) => f * e.fator, 1);
}

export async function eventosDe(tickers: string[]): Promise<Map<string, Evento[]>> {
  const m = new Map<string, Evento[]>();
  if (tickers.length === 0) return m;
  const rows = await query<Evento>(
    "select ticker, data_com::text, tipo, fator::float8 as fator, custo::float8 as custo, origem from eventos_societarios where ticker = any($1) order by data_com",
    [tickers],
  ).catch(() => [] as Evento[]);
  for (const r of rows) m.set(r.ticker, [...(m.get(r.ticker) ?? []), r]);
  return m;
}

/** Eventos "split" dos últimos 2 anos no Yahoo (data ex -> data com = pregão anterior). */
async function splitsYahoo(ticker: string): Promise<{ dataEx: string; fator: number }[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(`${ticker}.SA`)}?range=2y&interval=1mo&events=split`;
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Yahoo ${ticker}: HTTP ${res.status}`);
  const r = ((await res.json()) as any)?.chart?.result?.[0];
  return Object.values<{ date: number; numerator: number; denominator: number }>(r?.events?.splits ?? {})
    .filter((s) => s.numerator > 0 && s.denominator > 0 && s.numerator !== s.denominator)
    .map((s) => ({ dataEx: new Date(s.date * 1000).toISOString().slice(0, 10), fator: s.numerator / s.denominator }));
}

/** Busca os eventos dos ativos de todas as carteiras e ajusta as posições. Devolve as mensagens do que mudou. */
export async function atualizarEventos(hoje = new Date()): Promise<string[]> {
  await migrar();
  const { dataComDaEx } = await import("./proventos");
  const tickers = (
    await query<{ ticker: string }>(
      "select distinct ticker from carteira where quantidade > 0 and coalesce(tipo, '') not in ('renda_fixa', 'cripto', 'stock', 'etf_int', 'reit') and ticker ~ '^[A-Z]{4}[0-9]{1,2}$'",
    )
  ).map((r) => r.ticker);
  for (const t of tickers) {
    try {
      for (const s of await splitsYahoo(t)) {
        // O que foi lançado à mão vale mais que o Yahoo
        await query(
          `insert into eventos_societarios (ticker, data_com, tipo, fator, origem) values ($1, $2, $3, $4, 'yahoo')
           on conflict (ticker, data_com) do update set fator = excluded.fator, tipo = excluded.tipo where eventos_societarios.origem = 'yahoo'`,
          [t, dataComDaEx(s.dataEx), tipoPeloFator(s.fator), s.fator],
        );
      }
    } catch (err) {
      console.warn(`  eventos ${t}: ${(err as Error).message}`);
    }
  }
  return ajustarCarteiras(hoje);
}

/**
 * Aplica nas carteiras os eventos recentes (data com nos últimos 45 dias e já passada) que ainda não foram aplicados.
 * Só ajusta quem já tinha a posição antes da data com (quem cadastrou depois já lançou a quantidade nova).
 */
export async function ajustarCarteiras(hoje = new Date(), usuarioId?: number | null): Promise<string[]> {
  await migrar();
  const hojeIso = hoje.toISOString().slice(0, 10);
  const limite = new Date(hoje.getTime() - JANELA_AJUSTE_DIAS * 86_400_000).toISOString().slice(0, 10);
  const pend = await query<Evento & { usuario_id: number | null; quantidade: number; preco_medio: number }>(
    `select e.ticker, e.data_com::text, e.tipo, e.fator::float8 as fator, e.custo::float8 as custo, e.origem,
            c.usuario_id, c.quantidade::float8 as quantidade, c.preco_medio::float8 as preco_medio
       from eventos_societarios e
       join carteira c on c.ticker = e.ticker and c.quantidade > 0 and c.criado_em::date <= e.data_com
      where e.data_com >= $1 and e.data_com < $2
        and ($3::boolean or c.usuario_id is not distinct from $4)
        and not exists (select 1 from eventos_aplicados a where a.usuario_id is not distinct from c.usuario_id and a.ticker = e.ticker and a.data_com = e.data_com)
      order by e.data_com`,
    [limite, hojeIso, usuarioId === undefined, usuarioId ?? null],
  );
  const msgs: string[] = [];
  for (const p of pend) {
    const client = await pool().connect();
    try {
      await client.query("begin");
      // Cotas na data com = posição de hoje menos o que foi comprado/vendido depois dela (já em cotas novas)
      const { rows } = await client.query<{ liquido: string | null }>(
        `select sum(case when tipo = 'C' then quantidade else -quantidade end)::text as liquido
           from operacoes where ticker = $1 and usuario_id is not distinct from $2 and data > $3`,
        [p.ticker, p.usuario_id, p.data_com],
      );
      const depois = Number(rows[0]?.liquido ?? 0);
      const naData = Math.max(0, p.quantidade - depois);
      const novas = Math.floor(naData * p.fator + 1e-9) - naData; // frações são vendidas em leilão pela empresa
      const qtd = p.quantidade + novas;
      if (naData <= 0 || qtd <= 0) {
        await client.query("rollback");
        continue;
      }
      const custoNovas = p.tipo === "BONIFICACAO" && novas > 0 ? novas * (p.custo ?? 0) : 0;
      const pm = (p.quantidade * p.preco_medio + custoNovas) / qtd;
      await client.query("update carteira set quantidade = $3, preco_medio = $4 where ticker = $1 and usuario_id is not distinct from $2", [
        p.ticker, p.usuario_id, qtd, pm,
      ]);
      await client.query(
        `insert into eventos_aplicados (usuario_id, ticker, data_com, qtd_antes, pm_antes, qtd_depois, pm_depois)
         values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing`,
        [p.usuario_id, p.ticker, p.data_com, p.quantidade, p.preco_medio, qtd, pm],
      );
      await client.query("commit");
      msgs.push(`${p.ticker}: ${descreverEvento(p)} (data com ${p.data_com.split("-").reverse().join("/")}): ${p.quantidade} → ${qtd} cotas`);
    } catch (err) {
      await client.query("rollback").catch(() => {});
      console.warn(`  ajuste ${p.ticker}: ${(err as Error).message}`);
    } finally {
      client.release();
    }
  }
  return msgs;
}

export type EventoAplicado = Evento & { qtd_antes: number; pm_antes: number; qtd_depois: number; pm_depois: number; desfeito: boolean };

/** Eventos dos ativos da pessoa nos últimos 2 anos, com o ajuste feito na carteira (se houve). */
export async function eventosDaCarteira(usuarioId: number | null): Promise<EventoAplicado[]> {
  await migrar();
  return query<EventoAplicado>(
    `select e.ticker, e.data_com::text, e.tipo, e.fator::float8 as fator, e.custo::float8 as custo, e.origem,
            a.qtd_antes::float8 as qtd_antes, a.pm_antes::float8 as pm_antes, a.qtd_depois::float8 as qtd_depois,
            a.pm_depois::float8 as pm_depois, coalesce(a.desfeito, false) as desfeito
       from eventos_societarios e
       left join eventos_aplicados a on a.ticker = e.ticker and a.data_com = e.data_com and a.usuario_id is not distinct from $1
      where e.data_com >= current_date - 730
        and (a.ticker is not null
          or e.ticker in (select ticker from carteira where usuario_id is not distinct from $1)
          or e.ticker in (select ticker from operacoes where usuario_id is not distinct from $1))
      order by e.data_com desc`,
    [usuarioId],
  );
}
