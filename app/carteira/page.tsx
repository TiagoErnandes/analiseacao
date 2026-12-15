import type { Metadata } from "next";
import Link from "next/link";
import { brl, dataBr, pct } from "@/lib/format";
import { carregarPainel } from "@/lib/painel";
import { query } from "@/lib/db";
import { Logo } from "../Logo";
import { Cartao, Variacao } from "../ui";
import { removerAtivo, salvarAtivo } from "./actions";
import { ImportadorB3 } from "./ImportadorB3";
import { FormLancamento } from "../Lancamento";
import { TIPOS_MERCADO as TIPOS } from "@/lib/tipos";
import { TipoAtivo } from "../TipoAtivo";
import { PrecoMedio } from "./PrecoMedio";
import { ExportarCarteira } from "./ExportarCarteira";
import { FormRendaFixa, MovimentoRendaFixa } from "./RendaFixa";
import { descreverTaxa } from "@/lib/rendafixaInfo";
import { logoRendaFixa } from "@/lib/instituicoes";
import { exigirUsuario } from "@/lib/auth";
import { descreverEvento, eventosDaCarteira } from "@/lib/eventos";
import { Eventos } from "./Eventos";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Carteira" };

export default async function CarteiraPage() {
  const usuario = await exigirUsuario();
  const { posicoes, resumo } = await carregarPainel(usuario, { agenda: false }); // também cria a tabela de operações
  const operacoes = await query<{ id: number; data: string; ticker: string; tipo: "C" | "V"; quantidade: number; preco: number; custos: number; moeda: string; moeda_paga: string | null; cambio_pago: number | null }>(
    `select id, data::text, ticker, tipo, quantidade, preco, custos, moeda_paga, cambio_pago,
            case when tipo_ativo in ('stock', 'etf_int', 'reit') then 'USD' else 'BRL' end as moeda
       from operacoes where usuario_id is not distinct from $1 order by data desc, id desc limit 30`,
    [usuario.id],
  );
  const eventos = (await eventosDaCarteira(usuario.id).catch(() => [])).map((e) => ({ ...e, descricao: descreverEvento(e) }));
  const hojeIso = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const dinheiro = (v: number, moeda: string) => v.toLocaleString("pt-BR", { style: "currency", currency: moeda });
  const importador = <ImportadorB3 atual={posicoes.map((p) => ({ ticker: p.ticker, quantidade: p.quantidade, preco_medio: p.preco_medio }))} />;

  return (
    <div className="space-y-5">
      <div>
        <p className="rotulo">Cadastro</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Minha carteira</h1>
        <p className="mt-2 text-sm text-suave">As mudanças entram na próxima análise (às 7h ou pelo botão do painel).</p>
      </div>

      <Cartao titulo="Exportar para análise em outra IA">
        <ExportarCarteira />
      </Cartao>

      <Cartao titulo="Adicionar lançamento">
        <div className="p-4">
          <FormLancamento
            posicoes={posicoes.map((p) => ({ ticker: p.ticker, tipo: p.tipo, quantidade: p.quantidade, preco_medio: p.preco_medio, preco: p.a?.preco ?? null }))}
          />
        </div>
      </Cartao>

      <Cartao titulo="Renda fixa e outros bens">
        <FormRendaFixa />
      </Cartao>

      <Cartao titulo={<>Ativos <span className="ml-1 font-normal text-fraco">{posicoes.length}</span></>}>
        <div className="overflow-x-auto">
          <table className="tabela">
            <thead>
              <tr>
                <th>Ativo</th>
                <th className="!text-right">Quantidade</th>
                <th className="!text-right" title="Clique no valor para corrigir">Preço médio</th>
                <th className="!text-right">Preço atual</th>
                <th className="!text-right">Investido</th>
                <th className="!text-right">Posição atual</th>
                <th className="!text-right">Rentab.</th>
                <th className="!text-right">Peso</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {posicoes.map((p) => (
                <tr key={p.ticker}>
                  <td>
                    {p.tipo === "renda_fixa" ? (
                      <span className="flex items-center gap-2.5 font-medium">
                        <Logo ticker={p.ticker} src={logoRendaFixa(p.ticker)} />
                        {p.ticker}
                        <TipoAtivo tipo="renda_fixa" />
                      </span>
                    ) : (
                      <Link href={`/acao/${p.ticker}`} className="flex items-center gap-2.5 font-medium hover:text-marca">
                        <Logo ticker={p.ticker} src={p.a?.logo} />
                        {p.ticker}
                        <TipoAtivo tipo={p.a?.tipo} />
                      </Link>
                    )}
                  </td>
                  {p.tipo === "renda_fixa" ? (
                    <td colSpan={3} className="text-right text-xs text-suave">
                      {descreverTaxa(p)}{p.data_aplicacao ? ` desde ${dataBr(p.data_aplicacao)}` : ""}
                      {p.vencimento ? <> · {p.vencimento < hojeIso ? "venceu" : "vence"} em {dataBr(p.vencimento)}</> : null}
                      {p.isento_ir ? " · isento de IR" : null}
                      {p.liquido != null && p.liquido < p.valor - 0.005 ? (
                        <span className="block text-[11px] text-fraco" title="Estimativa se resgatar hoje, pela tabela regressiva do IR (sem IOF)">
                          líquido de IR ≈ {brl(p.liquido)}
                        </span>
                      ) : null}
                    </td>
                  ) : (
                    <>
                      <td className="text-right">{Number(p.quantidade).toLocaleString("pt-BR", { maximumFractionDigits: 8 })}</td>
                      <td className="text-right">
                        <PrecoMedio ticker={p.ticker} preco={p.preco_medio} moeda={p.moeda} />
                      </td>
                      <td className="text-right">
                        {p.a?.preco != null ? dinheiro(p.a.preco, p.moeda) : "—"}
                        <p className="text-[11px]"><Variacao v={p.a?.variacao_dia} casas={2} /></p>
                      </td>
                    </>
                  )}
                  <td className="text-right">{brl(p.investido)}</td>
                  <td className="text-right">{brl(p.valor)}</td>
                  <td className="text-right"><Variacao v={p.rentabilidade} /></td>
                  <td className="text-right">{pct(p.peso)}</td>
                  <td className="text-right">
                    {p.tipo === "renda_fixa" && <MovimentoRendaFixa nome={p.ticker} desde={p.data_aplicacao} />}
                    <form action={removerAtivo}>
                      <input type="hidden" name="ticker" value={p.ticker} />
                      <button className="rounded-md px-2 py-1 text-xs text-baixa hover:bg-baixa/10">Remover</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-borda bg-painel2 text-sm font-semibold tabular-nums">
                <td className="px-3 py-2.5">Total</td>
                <td />
                <td />
                <td />
                <td className="px-3 py-2.5 text-right">{brl(resumo.investido)}</td>
                <td className="px-3 py-2.5 text-right">{brl(resumo.patrimonio)}</td>
                <td className="px-3 py-2.5 text-right"><Variacao v={resumo.rentabilidade} /></td>
                <td className="px-3 py-2.5 text-right">100%</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </Cartao>

      {operacoes.length > 0 && (
        <Cartao titulo="Últimas compras e vendas">
          <div className="max-h-80 overflow-auto">
            <table className="tabela">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Ativo</th>
                  <th>Operação</th>
                  <th className="!text-right">Quantidade</th>
                  <th className="!text-right">Preço</th>
                  <th className="!text-right">Custos</th>
                  <th className="!text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {operacoes.map((o) => (
                  <tr key={o.id}>
                    <td>{dataBr(o.data)}</td>
                    <td className="font-medium">{o.ticker}</td>
                    <td className={o.tipo === "C" ? "text-alta" : "text-baixa"}>{o.tipo === "C" ? "Compra" : "Venda"}</td>
                    <td className="text-right">{Number(o.quantidade).toLocaleString("pt-BR", { maximumFractionDigits: 8 })}</td>
                    <td className="text-right">
                      {dinheiro(o.preco, o.moeda)}
                      {o.moeda_paga === "USDT" && o.cambio_pago ? (
                        <span className="block text-[11px] text-fraco">
                          {(o.preco / o.cambio_pago).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} USDT a {dinheiro(Number(o.cambio_pago), "BRL")}
                        </span>
                      ) : null}
                    </td>
                    <td className="text-right text-suave">{o.custos ? dinheiro(o.custos, o.moeda) : "—"}</td>
                    <td className="text-right">{dinheiro(o.quantidade * o.preco + (o.tipo === "C" ? 1 : -1) * o.custos, o.moeda)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Cartao>
      )}

      <Cartao titulo="Desdobramentos, grupamentos e bonificações">
        <Eventos itens={eventos} />
      </Cartao>

      <div id="b3" className="scroll-mt-20"><Cartao titulo="Importar da B3">{importador}</Cartao></div>

      <details className="cartao">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">Corrigir posição à mão</summary>
        <form action={salvarAtivo} className="flex flex-wrap items-end gap-3 border-t border-borda p-4">
          <label className="flex flex-col gap-1">
            <span className="rotulo">Tipo</span>
            <select name="tipo" className="campo">
              {TIPOS.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="rotulo">Código</span>
            <input name="ticker" placeholder="PETR4" required className="campo w-28 uppercase" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="rotulo">Quantidade total</span>
            <input name="quantidade" inputMode="decimal" placeholder="100" required className="campo w-28" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="rotulo">Preço médio (na moeda do ativo)</span>
            <input name="preco_medio" inputMode="decimal" placeholder="25,40" required className="campo w-32" />
          </label>
          <button className="botao">Salvar</button>
          <p className="w-full text-xs text-fraco">
            Substitui a quantidade e o preço médio do ativo. Para uma compra nova, use “Registrar compra”, que calcula o preço médio sozinho.
          </p>
        </form>
      </details>
    </div>
  );
}
