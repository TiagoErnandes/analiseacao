"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { dataBr } from "@/lib/format";
import { importarPlanilhaCasa, removerCasa } from "./casas-actions";

type Resumo = { casa: string; acoes: number; importado_em: string };

/** Envia a planilha de valuation de uma casa de análise (ex.: Exportar Excel do Painel de Valuation da Mirai). */
export function ImportarCasa({ casas, podeImportar }: { casas: Resumo[]; podeImportar: boolean }) {
  const router = useRouter();
  const [pendente, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; mensagem: string } | null>(null);

  const enviar = (form: FormData) =>
    start(async () => {
      const r = await importarPlanilhaCasa(form);
      setMsg(r);
      if (r.ok) router.refresh();
    });
  const remover = (casa: string) =>
    start(async () => {
      if (!window.confirm(`Remover os valores da ${casa}?`)) return;
      const r = await removerCasa(casa);
      setMsg(r);
      if (r.ok) router.refresh();
    });

  return (
    <div className="space-y-3 p-4 text-sm">
      <p className="leading-relaxed text-suave">
        O valor intrínseco de uma casa de análise aparece ao lado do preço teto do site: na coluna "Valor casa" do ranking e na página de cada
        ação, com o potencial pela cotação de hoje. Na Mirai Investing, use o botão "Exportar Excel" do Painel de Valuation. Importar de novo a
        mesma casa troca todos os valores dela. Para as ações que a casa não cobre, o site estima o valor com o P/L que a casa paga nas
        empresas do mesmo setor (pelo menos 2) vezes o lucro por ação. Aparece com ≈ e é uma estimativa nossa, não da casa.
      </p>
      {casas.length > 0 && (
        <ul className="space-y-1">
          {casas.map((c) => (
            <li key={c.casa} className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-medium text-texto">{c.casa}</span>
              <span className="text-suave">{c.acoes} ações · importada em {dataBr(c.importado_em)}</span>
              {podeImportar && (
                <button onClick={() => remover(c.casa)} disabled={pendente} className="text-baixa hover:underline">remover</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {podeImportar ? (
        <form action={enviar} className="flex flex-wrap items-center gap-2">
          <input type="file" name="arquivo" accept=".xlsx" required className="max-w-full text-xs text-suave file:mr-2 file:rounded file:border-0 file:bg-painel2 file:px-2 file:py-1 file:text-texto" />
          <input name="casa" placeholder="Nome da casa (opcional)" className="campo w-48" />
          <button type="submit" disabled={pendente} className="botao">{pendente ? "Importando…" : "Importar planilha"}</button>
        </form>
      ) : (
        <p className="text-xs text-fraco">Só o dono do site importa as planilhas.</p>
      )}
      {msg && <p className={`text-xs ${msg.ok ? "text-alta" : "text-baixa"}`}>{msg.mensagem}</p>}
    </div>
  );
}
