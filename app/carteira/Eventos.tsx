"use client";
// Desdobramentos, grupamentos e bonificações dos seus ativos: o que foi ajustado na carteira, desfazer e lançar à mão.
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { desfazerEvento, salvarEvento } from "./eventos-actions";

type Item = {
  ticker: string;
  data_com: string;
  tipo: "DESDOBRAMENTO" | "GRUPAMENTO" | "BONIFICACAO";
  fator: number;
  custo: number | null;
  origem: string;
  descricao: string;
  qtd_antes: number | null;
  qtd_depois: number | null;
  pm_antes: number | null;
  pm_depois: number | null;
  desfeito: boolean;
};

const brl = (v: number | null) => (v == null ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const data = (iso: string) => iso.split("-").reverse().join("/");
const num = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 4 });

export function Eventos({ itens }: { itens: Item[] }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const [pendente, start] = useTransition();
  const [tipo, setTipo] = useState<Item["tipo"]>("DESDOBRAMENTO");

  const executar = (f: () => Promise<{ ok: boolean; mensagem: string }>) =>
    start(async () => {
      const r = await f();
      setMsg({ ok: r.ok, texto: r.mensagem });
      if (r.ok) router.refresh();
    });

  return (
    <div className="space-y-4 p-4">
      {itens.length === 0 ? (
        <p className="text-sm text-suave">Nenhum desdobramento, grupamento ou bonificação nos seus ativos nos últimos 2 anos.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="tabela">
            <thead>
              <tr>
                <th>Ativo</th>
                <th>Evento</th>
                <th>Data com</th>
                <th className="!text-right">Cotas</th>
                <th className="!text-right">Preço médio</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {itens.map((e) => (
                <tr key={`${e.ticker}-${e.data_com}`}>
                  <td className="font-medium">{e.ticker}</td>
                  <td>
                    {e.descricao}
                    {e.tipo === "BONIFICACAO" && (
                      <span className="block text-[11px] text-fraco">
                        custo por ação nova: {e.custo != null ? brl(e.custo) : <b className="text-amber-500">informe (está no fato relevante)</b>}
                      </span>
                    )}
                    {e.origem === "manual" && <span className="ml-1 text-[11px] text-fraco">(lançado à mão)</span>}
                  </td>
                  <td>{data(e.data_com)}</td>
                  <td className="text-right tabular-nums">
                    {e.qtd_antes != null && e.qtd_depois != null ? (
                      <span className={e.desfeito ? "line-through text-fraco" : ""}>{num(e.qtd_antes)} → {num(e.qtd_depois)}</span>
                    ) : (
                      <span className="text-fraco">sem ajuste</span>
                    )}
                  </td>
                  <td className="text-right tabular-nums">
                    {e.pm_antes != null && e.pm_depois != null ? (
                      <span className={e.desfeito ? "line-through text-fraco" : ""}>{brl(e.pm_antes)} → {brl(e.pm_depois)}</span>
                    ) : "—"}
                  </td>
                  <td className="text-right">
                    {e.qtd_antes != null && !e.desfeito && (
                      <button
                        disabled={pendente}
                        onClick={() => executar(() => desfazerEvento(e.ticker, e.data_com))}
                        className="rounded-md px-2 py-1 text-xs text-suave hover:bg-painel2"
                        title="Use se a quantidade já estava certa (por exemplo, importada da B3 depois do evento)"
                      >
                        Desfazer
                      </button>
                    )}
                    {e.tipo === "BONIFICACAO" && (
                      <button
                        disabled={pendente}
                        onClick={() => {
                          const v = prompt(`Custo por ação bonificada de ${e.ticker} (R$):`, e.custo != null ? String(e.custo).replace(".", ",") : "");
                          if (v == null) return;
                          const custo = Number(v.replace(/\./g, "").replace(",", "."));
                          if (!(custo >= 0)) return setMsg({ ok: false, texto: "Custo inválido." });
                          executar(() => salvarEvento({ ticker: e.ticker, dataCom: e.data_com, tipo: e.tipo, proporcao: String((e.fator - 1) * 100), custo }));
                        }}
                        className="rounded-md px-2 py-1 text-xs text-marca hover:bg-marca/10"
                      >
                        Custo
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <form
        className="flex flex-wrap items-end gap-3 border-t border-borda pt-4"
        onSubmit={(ev) => {
          ev.preventDefault();
          const f = new FormData(ev.currentTarget);
          const custoTxt = String(f.get("custo") ?? "").trim();
          executar(() =>
            salvarEvento({
              ticker: String(f.get("ticker") ?? ""),
              dataCom: String(f.get("data") ?? ""),
              tipo,
              proporcao: String(f.get("proporcao") ?? ""),
              custo: custoTxt ? Number(custoTxt.replace(/\./g, "").replace(",", ".")) : null,
            }),
          );
        }}
      >
        <label className="flex flex-col gap-1">
          <span className="rotulo">Evento</span>
          <select className="campo" value={tipo} onChange={(e) => setTipo(e.target.value as Item["tipo"])}>
            <option value="DESDOBRAMENTO">Desdobramento</option>
            <option value="GRUPAMENTO">Grupamento</option>
            <option value="BONIFICACAO">Bonificação</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="rotulo">Código</span>
          <input name="ticker" placeholder="ITSA4" required className="campo w-24 uppercase" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="rotulo">Data com</span>
          <input name="data" type="date" required className="campo" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="rotulo">{tipo === "BONIFICACAO" ? "Bonificação (%)" : "Proporção"}</span>
          <input
            name="proporcao"
            required
            placeholder={tipo === "BONIFICACAO" ? "10" : tipo === "GRUPAMENTO" ? "10:1" : "1:2"}
            className="campo w-24"
          />
        </label>
        {tipo === "BONIFICACAO" && (
          <label className="flex flex-col gap-1">
            <span className="rotulo">Custo por ação nova (R$)</span>
            <input name="custo" inputMode="decimal" placeholder="18,50" className="campo w-28" />
          </label>
        )}
        <button className="botao" disabled={pendente}>{pendente ? "Salvando…" : "Lançar evento"}</button>
      </form>
      {msg && <p className={`text-sm ${msg.ok ? "text-alta" : "text-baixa"}`}>{msg.texto}</p>}
      <p className="text-xs text-fraco">
        Os eventos são buscados todo dia e, nos últimos 45 dias, ajustam sozinhos a quantidade e o preço médio de quem tinha o ativo na data com
        (frações ficam de fora, a empresa vende em leilão). O custo total não muda; na bonificação, soma o custo por ação nova informado pela
        empresa, que é o que vale no imposto de renda. O IR e os proventos recebidos contam as cotas pelo evento.
      </p>
    </div>
  );
}
