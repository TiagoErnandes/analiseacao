"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { atualizarSoPrecos, iniciarAnalise, salvarModoIa } from "./analise-actions";
import { MODOS, type ModoIa } from "@/lib/modos";
import type { RelatorioBusca } from "@/lib/ai";
import { StatusBusca } from "./StatusBusca";

type Props = {
  status: "rodando" | "ok" | "erro" | null;
  inicio: string | null;
  erro: string | null;
  etapa?: string | null;
  modo: ModoIa;
  custo: number | null;
  custoMes: number;
  economiaMes?: number;
  /** Modo em que a última análise rodou e o que houve com a Busca Google / chave paga (null em análises antigas). */
  modoUsado?: ModoIa | null;
  busca?: RelatorioBusca | null;
  /** Outras contas: sem escolha de modo, sempre a análise grátis (Gemini), e sem mostrar custos. */
  somenteGratis?: boolean;
};

const reais = (v: number) => `R$ ${v.toFixed(2).replace(".", ",")}`;

const hora = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

export function BotaoAnalise({ status, inicio, erro, etapa, modo, custo, custoMes, economiaMes = 0, modoUsado = null, busca = null, somenteGratis = false }: Props) {
  const nomeModoUsado = MODOS.find((m) => m.id === modoUsado)?.nome;
  // No Gemini o custo é estimado pelos tokens (o Google não devolve o valor cobrado)
  const estimado = modoUsado === "gemini_busca";
  const [modoAtual, setModo] = useState<ModoIa>(modo);
  const [, startSalvar] = useTransition();
  const info = MODOS.find((m) => m.id === modoAtual);
  const router = useRouter();
  const [pendente, startTransition] = useTransition();
  const [buscandoPrecos, startPrecos] = useTransition();
  const [mensagem, setMensagem] = useState<string | null>(null);
  const rodando = status === "rodando";

  // Quando a análise começa ou termina, o aviso antigo sai e fica só a linha de status.
  useEffect(() => setMensagem(null), [status, inicio]);

  // Enquanto roda, atualiza a página a cada 10s para mostrar o resultado quando terminar.
  useEffect(() => {
    if (!rodando) return;
    const t = setInterval(() => router.refresh(), 10_000);
    return () => clearInterval(t);
  }, [rodando, router]);

  return (
    <div className="flex w-full min-w-0 flex-col items-start gap-1 sm:w-auto sm:items-end">
      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
      {somenteGratis ? (
        <span className="text-xs text-suave" title="A análise das outras contas é sempre a grátis, com o Gemini">Análise grátis (Gemini)</span>
      ) : (
      <select
        value={modoAtual}
        title={info ? `${info.descricao} Custo: ${info.custo}.` : undefined}
        onChange={(e) => {
          const m = e.target.value as ModoIa;
          setModo(m);
          startSalvar(async () => {
            await salvarModoIa(m);
            router.refresh();
          });
        }}
        className="campo h-[38px] w-full min-w-0 max-w-full !py-0 text-sm sm:w-auto"
        aria-label="Modo da IA"
      >
        {MODOS.map((m) => (
          <option key={m.id} value={m.id}>{m.nome} ({m.custo})</option>
        ))}
      </select>
      )}
      <button
        disabled={buscandoPrecos}
        onClick={() =>
          startPrecos(async () => {
            const r = await atualizarSoPrecos();
            setMensagem(r.mensagem);
            router.refresh();
          })
        }
        title="Busca só as cotações de agora (Yahoo e Binance), em poucos segundos. Sem IA e sem refazer a análise: notas e recomendações continuam as mesmas."
        className="inline-flex h-[38px] items-center justify-center gap-2 rounded-lg border border-borda px-4 text-sm font-semibold text-texto transition hover:border-marca hover:text-marca disabled:cursor-not-allowed disabled:opacity-60"
      >
        {buscandoPrecos && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-texto/30 border-t-texto" />}
        {buscandoPrecos ? "Buscando preços…" : "Atualizar só os preços"}
      </button>
      <button
        disabled={rodando || pendente}
        onClick={() =>
          startTransition(async () => {
            const r = await iniciarAnalise();
            setMensagem(r.mensagem);
            router.refresh();
          })
        }
        className="botao"
      >
        {(rodando || pendente) && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-fundo/30 border-t-fundo" />}
        {rodando ? "Analisando…" : pendente ? "Iniciando…" : "Rodar análise agora"}
      </button>
      </div>
      {mensagem && <p className="max-w-80 text-xs text-texto sm:text-right">{mensagem}</p>}
      <p className="max-w-80 text-xs text-suave sm:text-right">
        {rodando && inicio
          ? `Rodando desde ${hora(inicio)}${etapa ? `: ${etapa}` : ". Leva alguns minutos"}.`
          : status === "erro"
            ? `A última análise falhou${inicio ? ` (${hora(inicio)})` : ""}${erro ? `: ${erro}` : "."}`
            : inicio
              ? somenteGratis
                ? `Última análise: ${hora(inicio)} · roda sozinha às 7h em dias úteis`
                : `Última análise: ${hora(inicio)}${nomeModoUsado ? ` (${nomeModoUsado})` : ""}${custo != null ? ` · custou ${estimado ? "≈ " : ""}${reais(custo)}` : ""} · no mês ${reais(custoMes)}` +
                  (economiaMes >= 0.005 ? ` · economizou ${reais(economiaMes)}` : "")
              : "Nenhuma análise ainda."}
      </p>
      {!somenteGratis && !rodando && inicio && busca && <StatusBusca busca={busca} custoBrl={custo} />}
    </div>
  );
}
