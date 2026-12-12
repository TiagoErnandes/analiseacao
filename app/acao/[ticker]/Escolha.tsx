// Checklist de compra, comparação com o setor e múltiplos de hoje contra a média da própria empresa.
import Link from "next/link";
import { DIFERENCA_MINIMA, type Checklist, ComparacaoSetor, HistoricoMultiplos, ItemSetor } from "@/lib/escolha";
import { num, pct } from "@/lib/format";
import { Cartao, Dica } from "../../ui";

const TOM = {
  bom: "border-alta/30 bg-alta/5 text-alta",
  atencao: "border-amber-400/30 bg-amber-400/5 text-amber-300",
  ruim: "border-baixa/30 bg-baixa/5 text-baixa",
  neutro: "border-borda bg-painel2 text-suave",
} as const;

function Marca({ ok }: { ok: boolean | null }) {
  if (ok == null) return <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-painel2 text-[11px] text-fraco" aria-label="sem dado">–</span>;
  return ok ? (
    <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-alta/15 text-[11px] font-bold text-alta" aria-label="passa">✓</span>
  ) : (
    <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-baixa/15 text-[11px] font-bold text-baixa" aria-label="não passa">✗</span>
  );
}

export function ChecklistCompra({ c }: { c: Checklist }) {
  const grupos = [
    { id: "empresa" as const, titulo: "É uma ótima empresa?", placar: c.empresa },
    { id: "preco" as const, titulo: "Está a bom preço?", placar: c.preco },
  ];
  return (
    <Cartao titulo="Checklist de compra" id="checklist">
      <div className="space-y-4 p-4">
        <div className={`rounded-lg border p-3 ${TOM[c.veredito.tom]}`}>
          <p className="text-base font-semibold">{c.veredito.titulo}</p>
          <p className="mt-0.5 text-sm text-suave">{c.veredito.texto}</p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {grupos.map((g) => (
            <div key={g.id}>
              <div className="mb-2 flex items-baseline justify-between">
                <p className="rotulo">{g.titulo}</p>
                <p className="text-sm font-semibold tabular-nums">
                  {g.placar.ok} de {g.placar.total}
                </p>
              </div>
              <ul className="space-y-2">
                {c.itens
                  .filter((i) => i.grupo === g.id)
                  .map((i) => (
                    <li key={i.texto} className="flex items-start gap-2 text-sm">
                      <Marca ok={i.ok} />
                      <span className="leading-snug">
                        <span className={i.ok == null ? "text-suave" : ""}>{i.texto}</span>
                        <span className="block text-xs text-fraco">{i.detalhe}</span>
                      </span>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="text-[11px] leading-snug text-fraco">
          Itens com “–” não têm dado e não contam no placar. Balanços da CVM, indicadores do Fundamentus e cotação do Yahoo. É um
          apoio para a decisão, não recomendação de compra.
        </p>
      </div>
    </Cartao>
  );
}

const fmt = (i: Pick<ItemSetor, "formato">, v: number | null) => (v == null ? "—" : i.formato === "pct" ? pct(v) : num(v, 1));

export function SetorCartao({ s }: { s: ComparacaoSetor | null }) {
  return (
    <Cartao titulo={s ? `Comparação com o setor: ${s.setor}` : "Comparação com o setor"} id="setor">
      {!s ? (
        <p className="p-4 text-sm text-suave">Sem setor da CVM ou com menos de 3 empresas negociadas no mesmo setor para comparar.</p>
      ) : (
        <div className="space-y-4 p-4">
          <div className="overflow-x-auto rounded-lg border border-borda">
            <table className="w-full text-sm">
              <thead className="bg-painel2 text-[10px] uppercase tracking-wider text-fraco">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Indicador</th>
                  <th className="px-3 py-2 text-right font-medium">Esta ação</th>
                  <th className="px-3 py-2 text-right font-medium">Mediana do setor</th>
                  <th className="px-3 py-2 text-right font-medium">Posição</th>
                </tr>
              </thead>
              <tbody>
                {s.itens.map((i) => (
                  <tr key={i.id} className="border-t border-borda">
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-1">{i.rotulo} <Dica texto={i.dica} /></span>
                    </td>
                    <td className={`px-3 py-2 text-right font-semibold tabular-nums ${i.melhor == null ? "" : i.melhor ? "text-alta" : "text-baixa"}`}>
                      {fmt(i, i.valor)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-suave">{fmt(i, i.mediana)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-suave">{i.posicao ? `${i.posicao}ª de ${i.total}` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <p className="rotulo mb-2">Maiores do setor ({s.empresas} empresas com liquidez na comparação)</p>
            <div className="overflow-x-auto rounded-lg border border-borda">
              <table className="w-full text-xs">
                <thead className="bg-painel2 text-[10px] uppercase tracking-wider text-fraco">
                  <tr>
                    <th className="px-2 py-1.5 text-left font-medium">Ação</th>
                    <th className="px-2 py-1.5 text-right font-medium">P/L</th>
                    <th className="px-2 py-1.5 text-right font-medium">P/VP</th>
                    <th className="px-2 py-1.5 text-right font-medium">DY</th>
                    <th className="px-2 py-1.5 text-right font-medium">ROE</th>
                    <th className="px-2 py-1.5 text-right font-medium">Margem</th>
                  </tr>
                </thead>
                <tbody>
                  {s.pares.map((p, n) => (
                    <tr key={p.ticker} className={`border-t border-borda ${n === 0 ? "bg-marca/10 font-semibold" : ""}`}>
                      <td className="px-2 py-1.5">
                        {n === 0 ? p.ticker : <Link href={`/acao/${p.ticker}`} className="text-marca hover:underline">{p.ticker}</Link>}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{num(p.pl, 1)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{num(p.pvp, 2)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{pct(p.dy)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{pct(p.roe)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{pct(p.margemLiquida)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </Cartao>
  );
}

/** Barra do P/L de cada ano com a linha da média e o P/L de hoje. */
export function HistoricoMultiplosCartao({ h }: { h: HistoricoMultiplos | null }) {
  return (
    <Cartao titulo="Barata em relação a ela mesma?" id="multiplos">
      {!h ? (
        <p className="p-4 text-sm text-suave">Sem anos suficientes de lucro (CVM) e cotação (Yahoo) para calcular o P/L de costume desta empresa.</p>
      ) : (
        <div className="grid gap-5 p-4 lg:grid-cols-2">
          <div className="space-y-3">
            <Resumo
              rotulo="P/L"
              hoje={h.plAtual == null ? "—" : num(h.plAtual, 1)}
              media={h.plMedio == null ? "—" : num(h.plMedio, 1)}
              dif={h.plVsMedia}
              bomSe="menor"
            />
            <Resumo
              rotulo="Dividend yield"
              hoje={pct(h.dyAtual)}
              media={pct(h.dyMedio)}
              dif={h.dyVsMedia}
              bomSe="maior"
            />
            <p className="text-[11px] leading-snug text-fraco">
              P/L e DY de cada ano: preço médio do ano contra o lucro e os dividendos do ano nos balanços da CVM, com o número de ações de
              hoje. Média dos últimos {h.anos.length} anos.
            </p>
          </div>
          <BarrasPl h={h} />
        </div>
      )}
    </Cartao>
  );
}

function Resumo({ rotulo, hoje, media, dif, bomSe }: { rotulo: string; hoje: string; media: string; dif: number | null; bomSe: "menor" | "maior" }) {
  const perto = dif != null && Math.abs(dif) < DIFERENCA_MINIMA;
  const bom = dif == null ? null : bomSe === "menor" ? dif < 0 : dif > 0;
  return (
    <div className="flex items-end justify-between rounded-lg bg-painel2 p-3">
      <div>
        <p className="rotulo">{rotulo} hoje</p>
        <p className="text-xl font-semibold tabular-nums">{hoje}</p>
        <p className="text-xs text-suave">média: {media}</p>
      </div>
      {dif != null && (
        <p className={`text-right text-sm font-semibold ${perto ? "text-suave" : bom ? "text-alta" : "text-baixa"}`}>
          {perto ? "perto" : `${Math.round(Math.abs(dif) * 100)}% ${dif < 0 ? "abaixo" : "acima"}`}
          <span className="block text-[11px] font-normal text-fraco">da média</span>
        </p>
      )}
    </div>
  );
}

function BarrasPl({ h }: { h: HistoricoMultiplos }) {
  const barras = [...h.anos.map((a) => ({ rotulo: String(a.ano), v: a.pl, hoje: false })), { rotulo: "Hoje", v: h.plAtual, hoje: true }];
  const maior = Math.max(1, ...barras.map((b) => b.v ?? 0), h.plMedio ?? 0);
  const ALTURA = 110;
  return (
    <div>
      <p className="rotulo mb-6">P/L por ano</p>
      <div className="relative flex items-end gap-2" style={{ height: ALTURA + 18 }} role="img" aria-label="P/L de cada ano e de hoje">
        {h.plMedio != null && (
          <div
            className="pointer-events-none absolute inset-x-0 border-t border-dashed border-suave/60"
            style={{ bottom: 18 + (h.plMedio / maior) * ALTURA }}
          >
            <span className="absolute -top-4 left-0 rounded bg-painel px-1 text-[10px] text-suave">média {num(h.plMedio, 1)}</span>
          </div>
        )}
        {barras.map((b) => (
          <div key={b.rotulo} className="flex min-w-0 flex-1 flex-col items-center justify-end" title={`${b.rotulo}: ${b.v == null ? "prejuízo" : num(b.v, 1)}`}>
            <span className="text-[10px] tabular-nums text-suave">{b.v == null ? "—" : num(b.v, 1)}</span>
            <div
              className={`w-full max-w-8 rounded-t ${b.hoje ? (h.plVsMedia == null || Math.abs(h.plVsMedia) < DIFERENCA_MINIMA ? "bg-suave" : h.plVsMedia < 0 ? "bg-alta" : "bg-baixa") : "bg-[#3987e5]/60"}`}
              style={{ height: b.v == null ? 2 : Math.max(2, (Math.min(b.v, maior) / maior) * ALTURA) }}
            />
            <span className="mt-1 text-[10px] tabular-nums text-fraco">{b.hoje ? "Hoje" : b.rotulo.slice(2)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
