"use server";

import { revalidatePath } from "next/cache";
import { migrar, pool, query } from "@/lib/db";
import { usuarioOuErro } from "@/lib/auth";
import { ajustarCarteiras, type TipoEvento } from "@/lib/eventos";

type Resp = { ok: boolean; mensagem: string };

const atualizar = () => {
  revalidatePath("/carteira");
  revalidatePath("/ir");
  revalidatePath("/");
};

/**
 * Lança (ou corrige) um desdobramento, grupamento ou bonificação. `proporcao`: "1:2" no desdobramento (1 vira 2),
 * "10:1" no grupamento (10 viram 1) e o % na bonificação. `custo`: R$ por ação bonificada (está no fato relevante).
 */
export async function salvarEvento(dados: { ticker: string; dataCom: string; tipo: TipoEvento; proporcao: string; custo?: number | null }): Promise<Resp> {
  try {
    await migrar();
    const { id: dono } = await usuarioOuErro();
    const ticker = dados.ticker.trim().toUpperCase();
    if (!/^[A-Z]{4}\d{1,2}$/.test(ticker)) return { ok: false, mensagem: "Código inválido (ex.: ITSA4)." };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dados.dataCom)) return { ok: false, mensagem: "Informe a data com." };
    const n = dados.proporcao.replace(",", ".").split(/[:x/]/).map((x) => Number(x.trim()));
    let fator: number;
    if (dados.tipo === "BONIFICACAO") fator = 1 + (n[0] ?? 0) / 100;
    else if (n.length === 2 && n[0] > 0 && n[1] > 0) fator = n[1] / n[0];
    else return { ok: false, mensagem: 'Proporção no formato "1:2" (desdobramento) ou "10:1" (grupamento).' };
    if (!(fator > 0) || fator === 1) return { ok: false, mensagem: "Proporção inválida." };
    const custo = dados.tipo === "BONIFICACAO" && dados.custo != null && dados.custo >= 0 ? dados.custo : null;
    const [antes] = await query<{ custo: number | null }>(
      "select custo::float8 as custo from eventos_societarios where ticker = $1 and data_com = $2",
      [ticker, dados.dataCom],
    );
    await query(
      `insert into eventos_societarios (ticker, data_com, tipo, fator, custo, origem) values ($1, $2, $3, $4, $5, 'manual')
       on conflict (ticker, data_com) do update set tipo = excluded.tipo, fator = excluded.fator, custo = excluded.custo, origem = 'manual'`,
      [ticker, dados.dataCom, dados.tipo, fator, custo],
    );
    // Bonificação já aplicada e o custo mudou: corrige o preço médio pela diferença do custo das ações novas
    const [ap] = await query<{ qtd_antes: number; qtd_depois: number; desfeito: boolean }>(
      "select qtd_antes::float8 as qtd_antes, qtd_depois::float8 as qtd_depois, desfeito from eventos_aplicados where usuario_id is not distinct from $1 and ticker = $2 and data_com = $3",
      [dono, ticker, dados.dataCom],
    );
    if (ap && !ap.desfeito && dados.tipo === "BONIFICACAO") {
      const novas = ap.qtd_depois - ap.qtd_antes;
      const delta = novas * ((custo ?? 0) - (antes?.custo ?? 0));
      if (Math.abs(delta) > 1e-9) {
        await query(
          `update carteira set preco_medio = greatest(0, preco_medio + $3 / nullif(quantidade, 0))
            where ticker = $1 and usuario_id is not distinct from $2 and quantidade > 0`,
          [ticker, dono, delta],
        );
      }
    }
    const feitos = await ajustarCarteiras(new Date(), dono);
    atualizar();
    return { ok: true, mensagem: feitos.length ? `Evento salvo. Carteira ajustada: ${feitos.join("; ")}.` : "Evento salvo." };
  } catch (err) {
    return { ok: false, mensagem: `Erro ao salvar: ${(err as Error).message}` };
  }
}

/** Desfaz o ajuste automático na carteira (por exemplo, quando a posição já tinha vindo certa da B3). */
export async function desfazerEvento(ticker: string, dataCom: string): Promise<Resp> {
  const { id: dono } = await usuarioOuErro();
  const client = await pool().connect();
  try {
    await client.query("begin");
    const { rows } = await client.query<{ qtd_antes: string; pm_antes: string; qtd_depois: string; pm_depois: string }>(
      `select qtd_antes::text, pm_antes::text, qtd_depois::text, pm_depois::text from eventos_aplicados
        where usuario_id is not distinct from $1 and ticker = $2 and data_com = $3 and not desfeito for update`,
      [dono, ticker, dataCom],
    );
    const a = rows[0];
    if (!a) {
      await client.query("rollback");
      return { ok: false, mensagem: "Esse ajuste não existe ou já foi desfeito." };
    }
    const [qa, pa, qd, pd] = [a.qtd_antes, a.pm_antes, a.qtd_depois, a.pm_depois].map(Number);
    // Tira as cotas que o evento criou e o custo que ele somou, mantendo o que foi lançado depois
    await client.query(
      `update carteira set quantidade = greatest(0, quantidade - $3),
              preco_medio = case when quantidade - $3 > 0 then greatest(0, (quantidade * preco_medio - $4) / (quantidade - $3)) else preco_medio end
        where ticker = $1 and usuario_id is not distinct from $2`,
      [ticker, dono, qd - qa, qd * pd - qa * pa],
    );
    await client.query("update eventos_aplicados set desfeito = true where usuario_id is not distinct from $1 and ticker = $2 and data_com = $3", [
      dono, ticker, dataCom,
    ]);
    await client.query("commit");
    atualizar();
    return { ok: true, mensagem: `Ajuste de ${ticker} desfeito: a quantidade voltou para ${qa}.` };
  } catch (err) {
    await client.query("rollback").catch(() => {});
    return { ok: false, mensagem: `Erro: ${(err as Error).message}` };
  } finally {
    client.release();
  }
}
