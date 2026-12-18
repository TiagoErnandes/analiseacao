import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { brl, dataBr, dinheiro, num, pct } from "@/lib/format";
import { aplicarMetodoTeto, carregarPainel, historicoDe } from "@/lib/painel";
import { exigirUsuario } from "@/lib/auth";
import { query, type Analise } from "@/lib/db";
import { Logo } from "../../Logo";
import { TipoAtivo } from "../../TipoAtivo";
import type { DadosFii, Fundamentos, HistoricoPreco } from "@/lib/mercado";
import type { IndicadoresCripto } from "@/lib/cripto";
import type { Documento, HistoricoLucro, ProventoAnunciado } from "@/lib/cvm";
import { yieldAtual } from "@/lib/juros";
import { infoMetodo, METODOS_TETO, todosOsTetos, type ConsistenciaDividendos } from "@/lib/valuation";
import { SeletorMetodoTeto } from "../../SeletorMetodoTeto";
import { Constancia } from "./Constancia";
import { Alertas, Cartao, Nota, ReguaTeto, Score, Sinal, Variacao } from "../../ui";
import { GraficoHistorico } from "./GraficoHistorico";
import { GraficoCotacao } from "./GraficoCotacao";
import { BotaoAcompanhar } from "./BotaoAcompanhar";
import { PrecoAlvo } from "./PrecoAlvo";
import { celularConfigurado, emailConfigurado, precoAlvoDe } from "@/lib/precoAlvo";
import { analisarAvulso } from "@/lib/analise";
import { precoYahoo } from "@/lib/mercado";
import { simboloYahoo } from "@/lib/tipos";
import { Dica } from "../../ui";
import { dadosEscolha } from "@/lib/escolhaDados";
import { ChecklistCompra, HistoricoMultiplosCartao, SetorCartao } from "./Escolha";
import { margemSegurancaCasa, multiplosSetorGuardados, potencialCasa, valoresDaCasaPara } from "@/lib/casasAnalise";
import { estimarPelaCasa } from "@/lib/casasEstimativa";
import { dadosCvmPorTicker } from "@/lib/cvm";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ ticker: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  return { title: (await params).ticker.toUpperCase() };
}

function Indicador({ rotulo, valor, dica }: { rotulo: string; valor: React.ReactNode; dica?: string }) {
  return (
    <div className="rounded-lg bg-painel2 p-3 transition hover:bg-painel2/70 hover:ring-1 hover:ring-borda">
      <p className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-fraco">
        {rotulo}
        {dica && <Dica texto={dica} />}
      </p>
      <div className="mt-1 text-base font-semibold tabular-nums">{valor}</div>
    </div>
  );
}

/** Troca o preço de uma análise antiga pela cotação de agora (até 4 s; se o Yahoo não responder, fica o da análise). */
async function comCotacaoDeAgora(a: Analise): Promise<Analise> {
  if (a.tipo === "cripto") return a; // cripto é guardada em reais e o Yahoo devolve em dólar
  const p = await Promise.race([
    precoYahoo(simboloYahoo(a.ticker, a.tipo)).catch(() => null),
    new Promise<null>((ok) => setTimeout(() => ok(null), 4_000)),
  ]);
  if (p?.preco == null || p.preco <= 0) return a;
  return {
    ...a,
    preco: p.preco,
    variacao_dia: p.variacaoDia,
    margem: a.preco_teto && a.preco_teto > 0 ? a.preco_teto / p.preco - 1 : a.margem,
    dy_12m: a.dpa_12m && a.dpa_12m > 0 ? a.dpa_12m / p.preco : a.dy_12m,
  };
}

export default async function AcaoPage({ params }: Params) {
  const ticker = (await params).ticker.toUpperCase();
  const usuario = await exigirUsuario();
  const { rel, porTicker, posicoes, metodoTeto, estrategia } = await carregarPainel(usuario, { agenda: false });
  const balancear = estrategia.atual === "balanceamento";
  let a: Analise | undefined = porTicker.get(ticker);
  if (!a) {
    [a] = await query<Analise>("select * from analises where ticker = $1 order by data desc limit 1", [ticker]);
    if (a) a = aplicarMetodoTeto({ ...a, na_carteira: posicoes.some((p) => p.ticker === ticker) }, metodoTeto, balancear);
    // Ativo que saiu da análise diária: a última análise é antiga e o preço dela parou no dia em que foi feita
    // (o agendador só atualiza a análise do dia). Mostra a cotação de agora, a mesma que o vigia do preço-alvo usa.
    if (a) a = await comCotacaoDeAgora(a);
  }
  // Fora da lista: analisa na hora (mesmo cálculo, sem IA, não entra no ranking)
  const avulso = !a;
  if (!a) {
    const novo = await analisarAvulso(ticker);
    if (novo) a = aplicarMetodoTeto(novo, metodoTeto, balancear);
  }
  if (!a) notFound();
  const jaAcompanha = avulso
    ? (await query<{ ativo: boolean }>("select ativo from universo where ticker = $1", [ticker]).catch(() => []))[0]?.ativo === true
    : true;

  const ehAcaoB3 = (a.tipo ?? "acao") === "acao" && (a.moeda ?? "BRL") === "BRL";
  const [historico, exigido, alvo, compras, escolha, casas] = await Promise.all([
    historicoDe(ticker),
    yieldAtual(),
    precoAlvoDe(usuario.id, ticker).catch(() => null),
    // Suas compras deste ativo, para marcar no gráfico (preço na moeda em que foi lançado)
    query<{ data: string; quantidade: number; preco: number; moeda: string }>(
      `select data::text, quantidade, preco,
              case when tipo_ativo in ('stock', 'etf_int', 'reit') then 'USD' else 'BRL' end as moeda
         from operacoes where usuario_id is not distinct from $1 and ticker = $2 and tipo = 'C' order by data, id`,
      [usuario.id, ticker],
    ).catch(() => []),
    // Checklist de compra, comparação com o setor e P/L de costume (só ações da B3)
    // Limite de 6 s: se alguma fonte estiver lenta, a página abre sem esses cartões em vez de ficar carregando
    ehAcaoB3
      ? Promise.race([
          dadosEscolha(a),
          new Promise<null>((ok) => setTimeout(() => ok(null), 6_000)),
        ]).catch((e) => (console.warn(`Escolha ${ticker}: ${(e as Error).message}`), null))
      : null,
    // Valor intrínseco das casas de análise importadas no ranking
    valoresDaCasaPara(ticker).catch(() => []),
  ]);
  // Sem valor da casa: estimativa nossa pelo P/L que a casa paga no setor (guardado pelo ranking)
  const estimada =
    casas.length === 0 && ehAcaoB3
      ? await Promise.all([multiplosSetorGuardados(), dadosCvmPorTicker()])
          .then(([m, cvm]) => estimarPelaCasa(a!, cvm.get(ticker)?.setor, m))
          .catch(() => null)
      : null;
  const yAcao = pct(exigido.acao, 1);
  const yFii = pct(exigido.fii, 1);
  const textoJuro = exigido.juroReal
    ? `O yield exigido acompanha o juro real do Tesouro IPCA+ (${pct(exigido.juroReal.taxa, 2)} em ${dataBr(exigido.juroReal.data)}): se o título público sem risco paga mais, o dividendo da ação também precisa pagar.`
    : "Sem o juro real do Tesouro na última análise: valem os mínimos clássicos.";
  const pos = posicoes.find((p) => p.ticker === ticker);
  const pl = a.preco && a.lpa && a.lpa > 0 ? a.preco / a.lpa : null;
  const pvp = a.preco && a.vpa && a.vpa > 0 ? a.preco / a.vpa : null;
  const payout = a.dpa_12m && a.lpa && a.lpa > 0 ? a.dpa_12m / a.lpa : null;
  const tipo = a.tipo ?? "acao";
  const metodo =
    a.preco_teto == null
      ? null
      : tipo === "cripto"
        ? "Média dos últimos 200 dias (Mayer = 1)"
        : tipo === "acao"
        ? infoMetodo(metodoTeto).nome
        : a.teto_bazin != null && a.preco_teto === a.teto_bazin
        ? tipo === "fii" ? `Rendimento sustentável ÷ ${yFii}` : "Bazin"
        : tipo === "etf" ? "Média de preço de 12 meses" : "Graham";
  const tetos = tipo === "acao" ? todosOsTetos({ ...a, preco_teto: a.teto_mediana !== undefined ? a.teto_mediana : a.preco_teto }) : [];
  const fii = tipo === "fii" ? (a.indicadores as DadosFii | null) : null;
  const etf = tipo === "etf" ? (a.indicadores as HistoricoPreco | null) : null;
  const fund = tipo === "acao" ? (a.indicadores as Fundamentos | null) : null;
  const cripto = tipo === "cripto" ? (a.indicadores as IndicadoresCripto | null) : null;
  const extras = (a.indicadores ?? {}) as {
    lucros10a?: HistoricoLucro | null;
    dividendos10a?: ConsistenciaDividendos | null;
    documentosCvm?: Documento[];
    proventosAnunciados?: ProventoAnunciado[];
  };
  const ehDoDia = rel && (rel.acao_do_dia_carteira === ticker || rel.acao_do_dia_geral === ticker);
  const moeda = a.moeda ?? "BRL";
  const temConstancia = tipo === "acao" || tipo === "fii";
  const secoes = [
    ...(escolha ? [{ id: "checklist", rotulo: "Checklist" }] : []),
    { id: "grafico", rotulo: "Gráfico" },
    { id: "valuation", rotulo: "Preço teto e IA" },
    { id: "indicadores", rotulo: "Indicadores" },
    ...(escolha ? [{ id: "setor", rotulo: "Setor" }, { id: "multiplos", rotulo: "P/L de costume" }] : []),
    ...(temConstancia ? [{ id: "dividendos", rotulo: tipo === "fii" ? "Rendimentos" : "Lucros e dividendos" }] : []),
    ...(pos ? [{ id: "posicao", rotulo: "Minha posição" }] : []),
    ...(avulso ? [] : [{ id: "historico", rotulo: "Histórico" }]),
  ];

  return (
    <div className="space-y-5">
      <nav aria-label="Caminho" className="flex items-center gap-1.5 text-xs text-suave">
        <Link href="/" className="hover:text-texto">Painel</Link>
        <span className="text-fraco">/</span>
        <Link href="/ranking" className="hover:text-texto">Ranking</Link>
        <span className="text-fraco">/</span>
        <span className="text-texto">{a.ticker}</span>
      </nav>

      {avulso && (
        <div className="flex flex-col gap-3 rounded-xl border border-[#3987e5]/30 bg-[#3987e5]/5 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm leading-relaxed text-suave">
            <b className="text-texto">{a.ticker} não está na sua lista.</b> Esta análise foi feita agora, com o mesmo cálculo de preço teto
            e qualidade, mas sem a nota da IA. Para ele ganhar nota da IA, histórico e entrar no ranking,{" "}
            {usuario.admin ? "acompanhe na análise diária." : "lance uma compra dele na sua carteira: os ativos das carteiras entram na análise diária."}
          </p>
          {usuario.admin && <BotaoAcompanhar ticker={a.ticker} jaAcompanha={jaAcompanha} />}
        </div>
      )}

      <section className="cartao flex flex-col gap-5 p-5 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-4">
          <Logo ticker={a.ticker} src={a.logo} tamanho={56} />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">{a.ticker}</h1>
              <TipoAtivo tipo={tipo} />
              <Sinal r={a.recomendacao} />
              {a.na_carteira && <span className="rounded bg-[#3987e5]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#6da7ec]">NA CARTEIRA</span>}
              {ehDoDia && <span className="rounded bg-marca/15 px-1.5 py-0.5 text-[10px] font-semibold text-marca">AÇÃO DO DIA</span>}
            </div>
            <p className="text-sm text-suave">{a.nome}</p>
            <p className="text-xs text-fraco">{a.setor} · {avulso ? "analisado agora, sem IA" : `análise de ${dataBr(a.data)}`}</p>
          </div>
        </div>
        <div className="flex items-end gap-6">
          <div>
            <p className="rotulo">Cotação</p>
            <p className="text-3xl font-semibold tabular-nums tracking-tight">{dinheiro(a.preco, moeda)}</p>
            <p className="text-sm"><Variacao v={a.variacao_dia} casas={2} seta /> <span className="text-xs text-fraco">no dia</span></p>
            <div className="mt-2">
              <PrecoAlvo
                ticker={a.ticker}
                tipo={tipo}
                moeda={moeda}
                precoAtual={a.preco}
                alvo={alvo}
                podeWhatsapp={usuario.admin}
                whatsappPronto={celularConfigurado()}
                email={usuario.email ?? process.env.ADMIN_EMAIL ?? null}
                emailPronto={emailConfigurado()}
              />
            </div>
          </div>
          <div>
            <p className="rotulo mb-2">Score</p>
            <Score v={a.score} />
          </div>
        </div>
      </section>

      <nav
        aria-label="Seções"
        className="sticky top-[97px] z-10 flex gap-1 overflow-x-auto rounded-xl border border-borda bg-fundo/90 p-1 text-sm backdrop-blur md:top-[57px]"
      >
        {secoes.map((s) => (
          <a key={s.id} href={`#${s.id}`} className="whitespace-nowrap rounded-md px-3 py-1.5 text-suave transition hover:bg-painel2 hover:text-texto">
            {s.rotulo}
          </a>
        ))}
      </nav>

      {escolha && <ChecklistCompra c={escolha.checklist} />}

      <Cartao titulo={`Cotação de ${a.ticker}`} id="grafico">
        <GraficoCotacao ticker={a.ticker} tipo={tipo} moeda={moeda} teto={a.preco_teto} precoMedio={pos?.preco_medio ?? null}
          compras={compras.filter((c) => c.moeda === moeda).map(({ data, quantidade, preco }) => ({ data, quantidade, preco }))}
        />
      </Cartao>

      <section id="valuation" className="grid scroll-mt-32 gap-4 lg:grid-cols-3">
        <Cartao titulo={tipo === "cripto" ? "Preço de referência" : "Preço teto"} className="lg:col-span-1">
          <div className="space-y-4 p-4">
            <div className="flex items-end justify-between">
              <div>
                <p className="text-3xl font-semibold tabular-nums">{dinheiro(a.preco_teto, moeda)}</p>
                <p className="text-xs text-suave">{metodo ?? "Sem dados suficientes"}</p>
              </div>
              <div className="text-right">
                <p className="rotulo">Margem</p>
                <p className="text-xl font-semibold"><Variacao v={a.margem} /></p>
              </div>
            </div>
            <ReguaTeto preco={a.preco} teto={a.preco_teto} />
            {tipo === "acao" ? (
              <div className="space-y-2">
                <SeletorMetodoTeto metodo={metodoTeto} compacto />
                <div className="overflow-hidden rounded-lg border border-borda">
                  <table className="w-full text-xs">
                    <thead className="bg-painel2 text-[10px] uppercase tracking-wider text-fraco">
                      <tr>
                        <th className="px-2 py-1.5 text-left font-medium">Método</th>
                        <th className="px-2 py-1.5 text-right font-medium">Teto</th>
                        <th className="px-2 py-1.5 text-right font-medium">vs. {brl(a.preco)}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tetos.map((t) => {
                        const m = METODOS_TETO.find((x) => x.id === t.id)!;
                        const ativo = t.id === metodoTeto;
                        return (
                          <tr key={t.id} className={`border-t border-borda ${ativo ? "bg-marca/10" : ""}`} title={m.regra}>
                            <td className="px-2 py-1.5">
                              <span className={ativo ? "font-semibold text-texto" : "text-suave"}>{t.id === "mediana" ? "Mediana (padrão)" : m.nome}</span>
                              <span className="block text-[10px] leading-snug text-fraco">{m.regra}</span>
                            </td>
                            <td className="px-2 py-1.5 text-right font-semibold tabular-nums">{brl(t.valor)}</td>
                            <td className="px-2 py-1.5 text-right tabular-nums">
                              <Variacao v={a.preco && t.valor ? t.valor / a.preco - 1 : null} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <p className="rounded-lg border border-borda p-3 text-xs leading-relaxed text-suave">
                {tipo === "cripto"
                  ? "Cripto não tem lucro nem dividendo, então não há preço teto. A referência é a média dos últimos 200 dias: o múltiplo de Mayer (preço ÷ média) abaixo de 1 foi, historicamente, bom momento para comprar; entre 1 e 1,5 é aporte regular; acima de 2,4 ficaram os topos de euforia. A nota de qualidade mede o risco (rede, liquidez, volatilidade e quedas), não o momento."
                  : tipo === "fii"
                  ? `Para FIIs: o menor entre o rendimento de 12 meses, o FFO por cota e a média de 5 anos, dividido por ${yFii} (o rendimento mínimo que compensa frente ao Tesouro IPCA+).`
                  : `Para ETFs: se paga dividendos relevantes, Bazin (÷ ${yAcao}); senão, a média de preço dos últimos 12 meses. Abaixo dela, você compra mais barato que a média do ano.`}
              </p>
            )}
            {(tipo === "fii" || tipo === "etf") && <p className="text-[11px] leading-snug text-fraco">{textoJuro}</p>}
            {estimada && (
              <div className="space-y-1.5 rounded-lg border border-dashed border-borda p-3">
                <div className="flex items-end justify-between">
                  <div>
                    <p className="rotulo">≈ Valor pelo P/L da {estimada.casa} no setor</p>
                    <p className="text-lg font-semibold tabular-nums text-suave">{dinheiro(estimada.valor, moeda)}</p>
                  </div>
                  <p className="text-sm"><Variacao v={potencialCasa(estimada.valor, a.preco)} /></p>
                </div>
                <p className="text-[11px] leading-snug text-fraco">
                  Estimativa nossa, não é da {estimada.casa}: ela não cobre {a.ticker}. P/L {num(estimada.pl, 1)} (a mediana que a casa paga em{" "}
                  {estimada.setor}: {estimada.empresas.join(", ")}) × lucro por ação (o menor entre 12 meses e a média de 5 anos).
                </p>
              </div>
            )}
            {casas.length > 0 && (
              <div className="space-y-1.5">
                <p className="rotulo">Valor intrínseco de casas de análise</p>
                <div className="overflow-hidden rounded-lg border border-borda">
                  <table className="w-full text-xs">
                    <thead className="bg-painel2 text-[10px] uppercase tracking-wider text-fraco">
                      <tr>
                        <th className="px-2 py-1.5 text-left font-medium">Casa</th>
                        <th className="px-2 py-1.5 text-right font-medium">Valor</th>
                        <th className="px-2 py-1.5 text-right font-medium">vs. {dinheiro(a.preco, moeda)}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {casas.map((c) => {
                        const ms = margemSegurancaCasa(c.valor_intrinseco, a.preco);
                        return (
                          <tr key={c.casa} className="border-t border-borda">
                            <td className="px-2 py-1.5">
                              <span className="text-texto">{c.casa}</span>
                              <span className="block text-[10px] leading-snug text-fraco">
                                {[c.classe ? `valor da ${c.classe}` : null, c.atualizado ? `revisado em ${dataBr(c.atualizado)}` : null, c.roe != null ? `ROE ${pct(c.roe)}` : null]
                                  .filter(Boolean).join(" · ")}
                              </span>
                            </td>
                            <td className="px-2 py-1.5 text-right font-semibold tabular-nums">{dinheiro(c.valor_intrinseco, moeda)}</td>
                            <td className="px-2 py-1.5 text-right tabular-nums" title={ms != null ? `Margem de segurança (como a casa calcula): ${pct(ms)}` : undefined}>
                              <Variacao v={potencialCasa(c.valor_intrinseco, a.preco)} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="text-[11px] leading-snug text-fraco">
                  Valor calculado pela casa, não pelo site. O percentual usa a cotação de agora (passe o mouse para ver a margem de segurança no jeito da casa).
                </p>
              </div>
            )}
          </div>
        </Cartao>

        <Cartao titulo="Análise da IA" className="lg:col-span-2">
          <div className="space-y-4 p-4">
            <div className="flex gap-6">
              <div><p className="rotulo mb-1">Nota IA</p><Nota v={a.nota_ia} /></div>
              <div><p className="rotulo mb-1">Qualidade</p><Nota v={a.qualidade} /></div>
              <div><p className="rotulo mb-1">Sinal</p><Sinal r={a.recomendacao} /></div>
            </div>
            <p className="text-sm leading-relaxed">{a.resumo_ia ?? (avulso ? "Ativo fora da lista: analisado só pelo cálculo. A IA comenta quando ele entrar na análise diária." : "Sem comentário da IA nesta análise.")}</p>
            {a.riscos_ia && (
              <p className="rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 text-sm text-amber-200/90">
                <b>Principal risco:</b> {a.riscos_ia}
              </p>
            )}
            <Alertas txt={a.alertas} />
          </div>
        </Cartao>
      </section>

      <Cartao titulo="Indicadores" id="indicadores">
        <div className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-3 lg:grid-cols-6">
          {tipo === "fii" ? (
            <>
              <Indicador rotulo="Segmento" valor={<span className="text-sm">{fii?.segmento ?? "—"}</span>} />
              <Indicador rotulo="Gestão" valor={<span className="text-sm">{fii?.gestao ?? "—"}</span>} />
              <Indicador rotulo="DY 12m" valor={pct(a.dy_12m)} />
              <Indicador rotulo="Rendimento 12m" valor={brl(a.dpa_12m)} dica="Por cota, últimos 12 meses" />
              <Indicador rotulo="P/VP" valor={num(pvp)} dica="Preço sobre o valor patrimonial da cota" />
              <Indicador rotulo="VP por cota" valor={brl(a.vpa)} />
              <Indicador rotulo="FFO por cota" valor={brl(fii?.ffoCota)} dica="Quanto o fundo gera de caixa por cota em 12 meses" />
              <Indicador rotulo="FFO yield" valor={pct(fii?.ffoYield)} />
              <Indicador rotulo="Vacância" valor={pct(fii?.vacancia)} />
              <Indicador rotulo="Imóveis" valor={fii?.qtdImoveis ?? "—"} />
              <Indicador rotulo="Cap rate" valor={pct(fii?.capRate)} />
              <Indicador rotulo="Liquidez/dia" valor={brl(fii?.volumeMedio)} />
            </>
          ) : tipo === "cripto" ? (
            <>
              <Indicador
                rotulo="Múltiplo de Mayer"
                valor={num(cripto?.mayer)}
                dica="Preço ÷ média de 200 dias. Abaixo de 1: barato frente à tendência; acima de 2,4: euforia"
              />
              <Indicador rotulo="Momento" valor={<span className="text-sm">{cripto?.zona ?? "—"}</span>} />
              <Indicador rotulo="Média 200 dias" valor={brl(cripto?.mm200)} />
              <Indicador rotulo="Topo do período" valor={brl(cripto?.topo)} dica={`Maior fechamento em ${cripto?.dias ?? "?"} dias`} />
              <Indicador rotulo="Abaixo do topo" valor={pct(cripto?.quedaDoTopo != null ? -cripto.quedaDoTopo : null)} />
              <Indicador rotulo="Maior queda" valor={pct(cripto?.quedaMaxima != null ? -cripto.quedaMaxima : null)} dica="Maior queda do topo ao fundo no período" />
              <Indicador rotulo="Retorno 12m" valor={<Variacao v={cripto?.retorno1a} />} />
              <Indicador rotulo="Volatilidade" valor={pct(cripto?.volatilidade, 0)} dica="Oscilação anualizada dos últimos 12 meses (ações costumam ficar entre 20% e 40%)" />
              <Indicador rotulo="Volume 24h" valor={brl(cripto?.volumeDiario)} dica="Negociado na Binance nas últimas 24 horas (pares em R$ e em USDT)" />
              <Indicador rotulo="USDT" valor={brl(cripto?.usdtBrl)} dica="Reais por 1 USDT (dólar digital) na Binance" />
              <Indicador rotulo="Fonte" valor={<span className="text-sm">{cripto ? `${cripto.fonte === "binance" ? "Binance" : "Yahoo"} ${cripto.par}` : "—"}</span>} />
            </>
          ) : tipo === "etf" ? (
            <>
              <Indicador rotulo="Média 12m" valor={brl(etf?.media12m)} />
              <Indicador rotulo="Retorno anual" valor={<Variacao v={etf?.retornoAnual5a} />} dica={`Retorno de preço por ano em ${etf?.anos ?? "?"} anos`} />
              <Indicador rotulo="Maior queda" valor={pct(etf?.quedaMaxima5a ? -etf.quedaMaxima5a : null)} dica="Maior queda do topo ao fundo em até 5 anos" />
              <Indicador rotulo="Volume/mês" valor={brl(etf?.volumeMensalMedio)} />
              <Indicador rotulo="DY 12m" valor={pct(a.dy_12m)} />
              <Indicador rotulo="Dividendos 12m" valor={brl(a.dpa_12m)} />
            </>
          ) : (
            <>
              <Indicador rotulo="DY 12m" valor={pct(a.dy_12m)} dica="Dividendos e JCP dos últimos 12 meses sobre o preço" />
              <Indicador rotulo="DPA 12m" valor={brl(a.dpa_12m)} />
              <Indicador rotulo="DPA médio 5a" valor={brl(a.dpa_medio)} />
              <Indicador rotulo="Payout" valor={pct(payout, 0)} dica="Parte do lucro paga em dividendos" />
              <Indicador rotulo="P/L" valor={num(pl)} />
              <Indicador rotulo="P/VP" valor={num(pvp)} />
              <Indicador rotulo="ROE" valor={pct(a.roe)} />
              <Indicador rotulo="Margem líquida" valor={pct(fund?.margemLiquida)} />
              <Indicador rotulo="Dív. líq./PL" valor={num(fund?.divLiqPatrim)} />
              <Indicador rotulo="Cresc. receita 5a" valor={pct(fund?.crescReceita5a)} dica="Crescimento anual da receita em 5 anos" />
              <Indicador rotulo="LPA" valor={brl(a.lpa)} />
              <Indicador rotulo="VPA" valor={brl(a.vpa)} />
            </>
          )}
          <Indicador rotulo="Qualidade" valor={<Nota v={a.qualidade} />} />
          <Indicador rotulo="Nota IA" valor={<Nota v={a.nota_ia} />} />
          <Indicador rotulo="Score" valor={a.score ?? "—"} />
        </div>
      </Cartao>

      {escolha && (
        <section className="grid gap-4 xl:grid-cols-2">
          <SetorCartao s={escolha.setor} />
          <HistoricoMultiplosCartao h={escolha.historico} />
        </section>
      )}

      {temConstancia && (
        <div id="dividendos" className="scroll-mt-32">
        <Constancia
          lucros={extras.lucros10a ?? null}
          dividendos={extras.dividendos10a ?? null}
          documentos={extras.documentosCvm ?? []}
          proventos={extras.proventosAnunciados ?? []}
          ehAcao={tipo === "acao"}
        />
        </div>
      )}

      {pos && (
        <Cartao titulo="Minha posição" id="posicao" acao={<Link href="/carteira" className="text-xs text-marca hover:underline">Editar</Link>}>
          <div className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-3 lg:grid-cols-6">
            <Indicador rotulo="Quantidade" valor={pos.quantidade.toLocaleString("pt-BR", { maximumFractionDigits: 8 })} />
            <Indicador rotulo="Preço médio" valor={dinheiro(pos.preco_medio, moeda)} />
            <Indicador rotulo="Posição" valor={brl(pos.valor)} />
            <Indicador rotulo="Rentabilidade" valor={<Variacao v={pos.rentabilidade} />} />
            <Indicador rotulo="Peso na carteira" valor={pct(pos.peso)} />
            <Indicador rotulo="Renda 12m" valor={brl(pos.renda12m)} dica="Dividendos dos últimos 12 meses × sua quantidade" />
          </div>
        </Cartao>
      )}

      {!avulso && (
        <Cartao titulo="Histórico das análises: cotação × preço teto" id="historico">
          <GraficoHistorico pontos={[...historico].reverse()} />
        </Cartao>
      )}

      {historico.length > 0 && (
        <Cartao titulo="Histórico das análises">
          <div className="max-h-96 overflow-auto">
            <table className="tabela">
              <thead>
                <tr>
                  <th>Data</th>
                  <th className="!text-right">Cotação</th>
                  <th className="!text-right">Preço teto</th>
                  <th className="!text-right">Margem</th>
                  <th className="!text-center">Nota IA</th>
                  <th className="!text-right">Score</th>
                  <th>Sinal</th>
                </tr>
              </thead>
              <tbody>
                {historico.map((h) => (
                  <tr key={h.data}>
                    <td>{dataBr(h.data)}</td>
                    <td className="text-right">{brl(h.preco)}</td>
                    <td className="text-right">{brl(h.preco_teto)}</td>
                    <td className="text-right"><Variacao v={h.margem} /></td>
                    <td className="text-center"><Nota v={h.nota_ia} /></td>
                    <td className="text-right">{h.score ?? "—"}</td>
                    <td><Sinal r={h.recomendacao} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Cartao>
      )}
    </div>
  );
}
