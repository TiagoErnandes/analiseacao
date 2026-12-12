// Agenda de proventos: o que vai cair na conta (data com já passou) e o que foi anunciado (data com por vir).
import { brl, dataCurta, num } from "@/lib/format";
import type { Agenda } from "@/lib/agenda";

const NOMES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export function AgendaProventos({ agenda }: { agenda: Agenda }) {
  if (agenda.itens.length === 0) {
    return <p className="p-4 text-sm text-suave">Nenhum provento a receber ou anunciado para os seus ativos agora.</p>;
  }
  return (
    <div className="p-4">
      <div className="mb-3 flex flex-wrap gap-x-8 gap-y-1 text-xs text-suave">
        <span>A receber <b className="text-sm text-texto tabular-nums">{brl(agenda.aReceber)}</b></span>
        {agenda.anunciado > 0 && (
          <span>Anunciado (data com por vir) <b className="text-sm text-texto tabular-nums">{brl(agenda.anunciado)}</b></span>
        )}
        {agenda.retencao10 > 0 && (
          <span title="Lei 15.270/2025: 10% retidos quando os dividendos da mesma empresa passam de R$ 50 mil no mês">
            IR de 10% retido <b className="text-sm text-baixa tabular-nums">{brl(agenda.retencao10)}</b>
          </span>
        )}
        {agenda.porMes.map((m) => {
          const [a, mm] = m.mes.split("-");
          return (
            <span key={m.mes}>
              {NOMES[+mm - 1]}/{a.slice(2)} <b className="text-sm text-texto tabular-nums">{brl(m.valor)}</b>
            </span>
          );
        })}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-fraco">
            <tr>
              <th className="py-1 pr-3">Ativo</th>
              <th className="py-1 pr-3">Tipo</th>
              <th className="py-1 pr-3">Data com</th>
              <th className="py-1 pr-3">Pagamento</th>
              <th className="py-1 pr-3 text-right">Por cota</th>
              <th className="py-1 pr-3 text-right">Cotas</th>
              <th className="py-1 text-right">Líquido</th>
            </tr>
          </thead>
          <tbody>
            {agenda.itens.map((i, k) => (
              <tr key={k} className="border-t border-borda/60">
                <td className="py-1.5 pr-3 font-medium">{i.ticker}</td>
                <td className="py-1.5 pr-3 text-xs">
                  {i.tipo}
                  {i.situacao === "anunciado" && <span className="ml-1 rounded bg-amber-500/15 px-1 text-[10px] text-amber-600">ANUNCIADO</span>}
                </td>
                <td className="py-1.5 pr-3 tabular-nums">{dataCurta(i.dataCom)}</td>
                <td className="py-1.5 pr-3 tabular-nums">{i.pagamento ? dataCurta(i.pagamento) : <span className="text-fraco">a confirmar</span>}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{num(i.valorPorCota, 4)}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{num(i.quantidade, 0)}</td>
                <td className="py-1.5 text-right tabular-nums" title={i.jcp ? `Bruto ${brl(i.bruto)}, IR do JCP retido na fonte` : i.retencao10 > 0 ? `Bruto ${brl(i.bruto)}, 10% retidos (acima de R$ 50 mil no mês)` : undefined}>
                  {brl(i.liquido)}
                  {i.retencao10 > 0 && <span className="ml-1 text-[10px] text-baixa">−10%</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-fraco">
        Ações: proventos anunciados na B3. FIIs e ETFs: data ex dos últimos 20 dias, pagamento a confirmar. JCP já sem o IR retido. Dividendos
        da mesma empresa acima de R$ 50 mil no mês têm 10% retidos (Lei 15.270/2025), exceto os aprovados até 31/12/2025.
        Nos anunciados, o valor usa as cotas de hoje.
      </p>
    </div>
  );
}
