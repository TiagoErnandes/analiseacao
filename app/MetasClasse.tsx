"use client";
// Metas por classe (como no Kinvo/Gorila/myProfit): % desejado para ações, FIIs, renda fixa, cripto...
// Mostra quanto falta ou sobra em cada classe e divide um aporte para chegar mais perto das metas, sem vender nada.
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { brl, pct } from "@/lib/format";
import { salvarMetasClasse } from "./analise-actions";

type Classe = { id: string; nome: string; valor: number };

/** Divide o aporte entre as classes abaixo da meta (pelo que falta); se sobrar, segue a proporção das metas. */
export function dividirAporte(classes: Classe[], metas: Record<string, number>, aporte: number): Record<string, number> {
  const total = classes.reduce((s, c) => s + c.valor, 0) + aporte;
  const falta = Object.fromEntries(classes.map((c) => [c.id, Math.max(0, (metas[c.id] ?? 0) * total - c.valor)]));
  const somaFalta = Object.values(falta).reduce((s, v) => s + v, 0);
  if (somaFalta <= 0) return Object.fromEntries(classes.map((c) => [c.id, aporte * (metas[c.id] ?? 0)]));
  if (somaFalta >= aporte) return Object.fromEntries(classes.map((c) => [c.id, (aporte * falta[c.id]) / somaFalta]));
  const sobra = aporte - somaFalta;
  return Object.fromEntries(classes.map((c) => [c.id, falta[c.id] + sobra * (metas[c.id] ?? 0)]));
}

export function MetasClasse({ classes, metas: metasSalvas, todas }: { classes: Classe[]; metas: Record<string, number>; todas: { id: string; nome: string }[] }) {
  const router = useRouter();
  const [metas, setMetas] = useState(metasSalvas); // mostra as novas metas na hora, sem esperar o painel recarregar
  const [editando, setEditando] = useState(Object.keys(metas).length === 0);
  const [textos, setTextos] = useState<Record<string, string>>(() =>
    Object.fromEntries(todas.map((t) => [t.id, metas[t.id] ? String(Math.round(metas[t.id] * 1000) / 10).replace(".", ",") : ""])),
  );
  const [aporteTxt, setAporteTxt] = useState("1000");
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const [salvando, start] = useTransition();

  const patrimonio = classes.reduce((s, c) => s + c.valor, 0);
  const linhas: Classe[] = todas
    .filter((t) => (metas[t.id] ?? 0) > 0 || classes.some((c) => c.id === t.id && c.valor > 0))
    .map((t) => ({ id: t.id, nome: t.nome, valor: classes.find((c) => c.id === t.id)?.valor ?? 0 }));
  const aporte = Number(aporteTxt.replace(/\./g, "").replace(",", ".")) || 0;
  const divisao = dividirAporte(linhas, metas, aporte);
  const temMetas = Object.keys(metas).length > 0;

  const lidas = Object.fromEntries(
    Object.entries(textos).map(([k, v]) => [k, (Number(v.replace(",", ".")) || 0) / 100]),
  );
  const somaEdit = Object.values(lidas).reduce((s, v) => s + v, 0);

  const salvar = () =>
    start(async () => {
      const r = await salvarMetasClasse(lidas);
      setMsg({ ok: r.ok, texto: r.mensagem });
      if (r.ok) {
        setMetas(Object.fromEntries(Object.entries(lidas).filter(([, v]) => v > 0)));
        setEditando(false);
        router.refresh();
      }
    });

  if (editando) {
    return (
      <div className="space-y-3 p-4">
        <p className="text-sm text-suave">Quanto de cada classe você quer na carteira? A soma precisa dar 100%. Deixe vazio o que não quer ter.</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {todas.map((t) => (
            <label key={t.id} className="flex items-center justify-between gap-2 rounded-lg border border-borda px-3 py-2 text-sm">
              <span>{t.nome}</span>
              <span className="flex items-center gap-1">
                <input
                  value={textos[t.id] ?? ""}
                  onChange={(e) => setTextos({ ...textos, [t.id]: e.target.value })}
                  inputMode="decimal"
                  placeholder="0"
                  className="campo w-16 !px-2 !py-1 text-right"
                  aria-label={`Meta de ${t.nome}`}
                />
                %
              </span>
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className={`text-sm ${Math.abs(somaEdit - 1) < 0.005 ? "text-alta" : "text-amber-500"}`}>Soma: {pct(somaEdit)}</span>
          <button className="botao" onClick={salvar} disabled={salvando}>{salvando ? "Salvando…" : "Salvar metas"}</button>
          {temMetas && <button className="text-sm text-suave hover:underline" onClick={() => setEditando(false)}>Cancelar</button>}
        </div>
        {msg && <p className={`text-sm ${msg.ok ? "text-alta" : "text-baixa"}`}>{msg.texto}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-3 p-4">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-fraco">
            <tr>
              <th className="py-1 pr-3">Classe</th>
              <th className="py-1 pr-3 text-right">Atual</th>
              <th className="py-1 pr-3 text-right">Meta</th>
              <th className="py-1 pr-3 text-right">Falta / sobra</th>
              <th className="py-1 text-right">Aporte de {brl(aporte)}</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((c) => {
              const atual = patrimonio > 0 ? c.valor / patrimonio : 0;
              const meta = metas[c.id] ?? 0;
              const dif = meta * patrimonio - c.valor;
              return (
                <tr key={c.id} className="border-t border-borda/60">
                  <td className="py-1.5 pr-3">{c.nome}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{pct(atual)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{meta ? pct(meta) : "—"}</td>
                  <td className={`py-1.5 pr-3 text-right tabular-nums ${Math.abs(dif) < patrimonio * 0.01 ? "text-fraco" : dif > 0 ? "text-alta" : "text-baixa"}`}>
                    {Math.abs(dif) < patrimonio * 0.01 ? "na meta" : `${dif > 0 ? "faltam" : "sobram"} ${brl(Math.abs(dif))}`}
                  </td>
                  <td className="py-1.5 text-right font-semibold tabular-nums">{(divisao[c.id] ?? 0) >= 1 ? brl(divisao[c.id]) : <span className="font-normal text-fraco">—</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-suave">Valor do aporte</span>
          <span className="text-xs text-fraco">R$</span>
          <input value={aporteTxt} onChange={(e) => setAporteTxt(e.target.value)} inputMode="decimal" className="campo w-28 !py-1 text-right" />
        </label>
        <button className="text-sm text-marca hover:underline" onClick={() => setEditando(true)}>Editar metas</button>
      </div>
      <p className="text-xs text-fraco">
        O aporte vai primeiro para as classes abaixo da meta, sem precisar vender nada (venda pode gerar imposto). Para escolher os ativos dentro
        da classe, use o simulador de aporte.
      </p>
    </div>
  );
}
