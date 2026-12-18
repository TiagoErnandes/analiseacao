import { Pool, types } from "pg";
import type { Tipo } from "./tipos";

// NUMERIC vem como texto no driver; aqui vira número. DATE fica como texto "AAAA-MM-DD".
types.setTypeParser(1700, (v) => (v == null ? null : Number.parseFloat(v)));
types.setTypeParser(1082, (v) => v);

const globalPool = globalThis as unknown as { __pool?: Pool };

export function pool(): Pool {
  if (!globalPool.__pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("Defina DATABASE_URL (ex.: postgres://usuario:senha@postgres:5432/analiseacao)");
    globalPool.__pool = new Pool({ connectionString: url, max: 5 });
  }
  return globalPool.__pool;
}

export async function query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const res = await pool().query(sql, params);
  return res.rows as T[];
}

export type Carteira = {
  ticker: string;
  quantidade: number; // na renda fixa: o valor aplicado em reais (cada "cota" vale R$ 1 na aplicação)
  preco_medio: number;
  tipo: Tipo | null;
  taxa_cdi?: number | null; // renda fixa: fração do CDI (1 = 100% do CDI; 0 = valor parado)
  data_aplicacao?: string | null; // renda fixa: desde quando rende
  indexador?: string | null; // renda fixa: "cdi" (padrão), "pre" ou "ipca"
  taxa_anual?: number | null; // renda fixa prefixada (taxa ao ano) ou IPCA+ (juro real ao ano), em fração
  vencimento?: string | null; // renda fixa: o rendimento para nessa data
  isento_ir?: boolean | null; // renda fixa: LCI, LCA e outros isentos de IR
};

export type Analise = {
  data: string;
  ticker: string;
  nome: string | null;
  logo: string | null;
  preco: number | null;
  variacao_dia: number | null;
  lpa: number | null;
  vpa: number | null;
  dpa_12m: number | null;
  dpa_medio: number | null;
  dy_12m: number | null;
  roe: number | null;
  teto_bazin: number | null;
  teto_graham: number | null;
  teto_buffett: number | null;
  preco_teto: number | null;
  teto_mediana?: number | null; // só na leitura: o teto gravado (mediana) quando o usuário escolhe outro método
  margem: number | null;
  nota_ia: number | null;
  recomendacao: string | null;
  resumo_ia: string | null;
  riscos_ia: string | null;
  score: number | null;
  na_carteira: boolean;
  garimpo?: boolean; // achado pelo garimpo automático (fora da carteira e da lista)
  qualidade: number | null; // 0 a 10, só balanço
  setor: string | null;
  alertas: string | null; // problemas de dados e de qualidade, separados por "; "
  tipo: Tipo;
  moeda: "BRL" | "USD"; // moeda de preco, tetos e dividendos
  cambio: number; // reais por unidade da moeda no dia
  indicadores: Record<string, unknown> | null; // extras de cada tipo (balanço da ação, dados do FII, histórico do ETF)
  fora_da_analise?: boolean; // só no ranking: ação da bolsa fora da análise diária (teto estimado pelo Fundamentus)
  liquidez?: number | null; // só no ranking: volume médio diário de 2 meses (Fundamentus), em R$
  fora_do_filtro?: string | null; // só no ranking: por que não passa no filtro "Boas empresas" (null: passa)
  constancia?: { anos: number; anosComLucro: number; anosComDividendo: number; crescimentoLucro?: number | null } | null; // só no ranking: 10 anos na CVM
  empresa?: number | null; // só no ranking: código CVM (junta as classes da mesma empresa, ex.: PETR3 e PETR4)
  divida?: number | null; // só no ranking: dívida bruta ÷ patrimônio (Fundamentus)
  lpa_medio?: number | null; // só no ranking: lucro médio por ação de 5 anos (CVM), usado no preço teto
  pl_setor?: number | null; // só no ranking: P/L mediano das empresas do mesmo setor (CVM)
  casas?: { casa: string; valor: number; atualizado: string | null; classe?: string }[]; // só no ranking: valor intrínseco das casas de análise
  casa_estimada?: import("./casasEstimativa").Estimativa | null; // só no ranking: estimativa nossa pelo P/L da casa no setor
  setor_cvm?: string | null; // só no ranking: setor da CVM (o mesmo para analisadas e as da B3)
};

export type Relatorio = {
  data: string;
  contexto_mercado: string | null;
  acao_do_dia_carteira: string | null;
  justificativa_carteira: string | null;
  acao_do_dia_geral: string | null;
  justificativa_geral: string | null;
  revisao: string | null; // o que a revisão final da IA mudou ou confirmou
  pesquisa?: string | null; // pesquisa na web do dia (modo completo), reaproveitada se rodar de novo
};

const COLUNAS_ANALISE = [
  "data", "ticker", "nome", "logo", "preco", "variacao_dia", "lpa", "vpa", "dpa_12m", "dpa_medio", "dy_12m", "roe",
  "teto_bazin", "teto_graham", "teto_buffett", "preco_teto", "margem", "nota_ia", "recomendacao", "resumo_ia", "riscos_ia", "score",
  "na_carteira", "garimpo", "qualidade", "setor", "alertas", "tipo", "indicadores", "moeda", "cambio",
] as const satisfies readonly (keyof Analise)[];

export async function salvarAnalises(linhas: Analise[]) {
  const client = await pool().connect();
  try {
    await client.query("begin");
    // Rodou de novo no mesmo dia: tira os ativos que saíram (ex.: garimpo que não passa mais nos filtros)
    for (const data of new Set(linhas.map((l) => l.data))) {
      await client.query("delete from analises where data = $1 and not (ticker = any($2::text[]))", [
        data,
        linhas.filter((l) => l.data === data).map((l) => l.ticker),
      ]);
    }
    const cols = COLUNAS_ANALISE.join(", ");
    const marcadores = COLUNAS_ANALISE.map((_, i) => `$${i + 1}`).join(", ");
    const update = COLUNAS_ANALISE.filter((c) => c !== "data" && c !== "ticker")
      .map((c) => `${c} = excluded.${c}`)
      .join(", ");
    for (const l of linhas) {
      await client.query(
        `insert into analises (${cols}) values (${marcadores}) on conflict (data, ticker) do update set ${update}`,
        COLUNAS_ANALISE.map((c) => (c === "garimpo" ? !!l.garimpo : l[c])),
      );
    }
    await client.query("commit");
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
}

export async function salvarRelatorio(r: Relatorio) {
  await query(
    `insert into relatorio_diario (data, contexto_mercado, acao_do_dia_carteira, justificativa_carteira, acao_do_dia_geral, justificativa_geral, revisao, pesquisa)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (data) do update set contexto_mercado = excluded.contexto_mercado,
       acao_do_dia_carteira = excluded.acao_do_dia_carteira, justificativa_carteira = excluded.justificativa_carteira,
       acao_do_dia_geral = excluded.acao_do_dia_geral, justificativa_geral = excluded.justificativa_geral,
       revisao = excluded.revisao, pesquisa = coalesce(excluded.pesquisa, relatorio_diario.pesquisa)`,
    [r.data, r.contexto_mercado, r.acao_do_dia_carteira, r.justificativa_carteira, r.acao_do_dia_geral, r.justificativa_geral, r.revisao, r.pesquisa ?? null],
  );
}

/** Dono do site (quem tem a carteira original). Sem dono ainda: null, que é o "usuario_id" da carteira original. */
export async function idDoDono(): Promise<number | null> {
  await migrar();
  const [d] = await query<{ id: number }>("select id from usuarios where admin order by id limit 1");
  return d?.id ?? null;
}

let migrado = false;
/** Cria tabelas e colunas novas em bancos que já existiam antes delas (roda uma vez por processo). */
export async function migrar() {
  if (migrado) return;
  await query(`
    create table if not exists execucoes (
      id      bigserial primary key,
      origem  text not null,
      status  text not null,
      inicio  timestamptz not null default now(),
      fim     timestamptz,
      erro    text
    );
    alter table analises add column if not exists qualidade numeric;
    alter table analises add column if not exists teto_buffett numeric;
    alter table analises add column if not exists setor text;
    alter table analises add column if not exists alertas text;
    alter table relatorio_diario add column if not exists revisao text;
    alter table analises add column if not exists tipo text not null default 'acao';
    alter table analises add column if not exists indicadores jsonb;
    create table if not exists operacoes (
      id          bigserial primary key,
      data        date not null default current_date,
      ticker      text not null,
      tipo        text not null check (tipo in ('C', 'V')),
      quantidade  numeric not null check (quantidade > 0),
      preco       numeric not null check (preco >= 0),
      criado_em   timestamptz not null default now()
    );
    alter table analises add column if not exists moeda text not null default 'BRL';
    alter table analises add column if not exists cambio numeric not null default 1;
    alter table carteira add column if not exists tipo text; -- vazio: detecta sozinho (ação, FII ou ETF da B3)
    alter table operacoes add column if not exists custos numeric not null default 0;
    alter table operacoes add column if not exists tipo_ativo text;
    -- Cripto paga em USDT: o preço fica em reais e guardamos a moeda e a cotação do USDT usadas na conversão
    alter table operacoes add column if not exists moeda_paga text;
    alter table operacoes add column if not exists cambio_pago numeric;
    -- Preço médio na hora da venda (para o lucro exato no imposto de renda)
    alter table operacoes add column if not exists preco_medio_venda numeric;
    -- Dividendos/JCP/rendimentos por ativo (Yahoo), para calcular os proventos recebidos
    create table if not exists proventos (
      ticker  text not null,
      data    date not null,
      valor   numeric not null,
      primary key (ticker, data)
    );
    -- Uma foto da carteira por dia de análise, para o gráfico de evolução do patrimônio
    create table if not exists patrimonio_diario (
      data        date primary key,
      investido   numeric not null,
      patrimonio  numeric not null,
      proventos   numeric not null default 0
    );
    -- CDI e IPCA (Banco Central) e Ibovespa, para comparar a carteira
    create table if not exists indices (
      serie  text not null,
      data   date not null,
      valor  numeric not null,
      primary key (serie, data)
    );
    -- Custo da IA por análise e configurações do app (modo da IA)
    alter table execucoes add column if not exists custo_usd numeric;
    alter table execucoes add column if not exists modelo text;
    alter table execucoes add column if not exists dolar numeric;
    alter table relatorio_diario add column if not exists pesquisa text;
    create table if not exists config (chave text primary key, valor text not null);
    -- Dados das fontes guardados (balanço, histórico) e notas da IA reaproveitadas quando nada mudou
    create table if not exists cache_fontes (chave text primary key, dados jsonb not null, buscado_em timestamptz not null default now());
    create table if not exists cache_ia (
      ticker      text primary key,
      assinatura  text not null,
      nota        numeric,
      recomendacao text,
      resumo      text,
      riscos      text,
      modelo      text,
      analisado_em timestamptz not null default now()
    );
    alter table execucoes add column if not exists economia_usd numeric;
    -- Sinal de vida da análise (a cada 30s) e etapa atual: uma execução sem sinal há minutos foi interrompida
    alter table execucoes add column if not exists batida timestamptz;
    alter table execucoes add column if not exists etapa text;
    -- Modo da IA usado na análise e o que houve com a Busca Google / chave paga do Gemini
    alter table execucoes add column if not exists modo text;
    alter table execucoes add column if not exists busca jsonb;
    -- Documentos oficiais da CVM (fatos relevantes, comunicados, avisos) e lucro anual dos balanços (DFP)
    create table if not exists cvm_documentos (
      protocolo text primary key,
      cd_cvm    int not null,
      data      date not null,
      categoria text not null,
      tipo      text,
      assunto   text,
      link      text
    );
    -- Modo grátis com o Gemini vira o padrão (uma vez; depois vale o que você escolher no painel)
    alter table analises add column if not exists garimpo boolean not null default false;
    -- Margem passou a ser o potencial até o teto (teto / preço - 1): recalcula o histórico uma vez
    with marca as (insert into config (chave, valor) values ('margem_potencial_aplicada', '1') on conflict (chave) do nothing returning 1)
    update analises set margem = preco_teto / preco - 1 where preco > 0 and preco_teto > 0 and exists (select 1 from marca);
    with marca as (insert into config (chave, valor) values ('modo_gratis_aplicado', '1') on conflict (chave) do nothing returning 1)
    insert into config (chave, valor) select 'modo_ia', 'gratis' from marca
    on conflict (chave) do update set valor = excluded.valor;
    create index if not exists cvm_documentos_cd on cvm_documentos (cd_cvm, data desc);
    create table if not exists lucros_anuais (
      cd_cvm int not null,
      ano    int not null,
      lucro  numeric not null, -- em reais
      primary key (cd_cvm, ano)
    );
    -- Dividendos + JCP distribuídos no ano (DVA da DFP), em reais
    alter table lucros_anuais add column if not exists dividendos numeric;
    -- Código de negociação -> código CVM (formulário cadastral da CVM e dados da B3), para o histórico de toda a bolsa
    create table if not exists tickers_cvm (
      ticker text primary key,
      cd_cvm int not null
    );
    -- Nome e setor de cada empresa (FCA da CVM): o ranking mostra o setor de toda a bolsa
    create table if not exists empresas_cvm (
      cd_cvm int primary key,
      nome   text,
      setor  text
    );
    -- Foto diária do ranking (por método de preço teto): fatores da Nota de cada ação, para a seta de posição e o placar
    create table if not exists ranking_historico (
      data    date not null,
      metodo  text not null,
      ticker  text not null,
      fatores jsonb not null,
      primary key (data, metodo, ticker)
    );
    -- FIIs e ETFs mais negociados entram no universo analisado (uma vez; não volta se você desativar)
    insert into universo (ticker) values
      ('HGLG11'),('KNRI11'),('XPML11'),('BTLG11'),('VISC11'),('KNCR11'),('MXRF11'),('HGRU11'),('XPLG11'),('CPTS11'),
      ('BOVA11'),('IVVB11'),('DIVO11'),('SMAL11')
    on conflict (ticker) do nothing;
    -- Login com o Google: cada usuário tem a sua carteira. usuario_id vazio = carteira original, até o dono entrar.
    create table if not exists usuarios (
      id            serial primary key,
      google_sub    text not null unique,
      email         text not null,
      nome          text,
      foto          text,
      admin         boolean not null default false,
      criado_em     timestamptz not null default now(),
      ultimo_acesso timestamptz
    );
    create table if not exists sessoes (
      token_hash  text primary key,
      usuario_id  int not null references usuarios (id) on delete cascade,
      criado_em   timestamptz not null default now(),
      expira_em   timestamptz not null
    );
    alter table carteira add column if not exists usuario_id int references usuarios (id) on delete cascade;
    alter table carteira drop constraint if exists carteira_pkey;
    create unique index if not exists carteira_usuario_ticker on carteira (usuario_id, ticker) nulls not distinct;
    alter table operacoes add column if not exists usuario_id int references usuarios (id) on delete cascade;
    create index if not exists operacoes_usuario on operacoes (usuario_id, data desc);
    alter table patrimonio_diario add column if not exists usuario_id int references usuarios (id) on delete cascade;
    alter table patrimonio_diario drop constraint if exists patrimonio_diario_pkey;
    create unique index if not exists patrimonio_usuario_data on patrimonio_diario (usuario_id, data) nulls not distinct;
    create table if not exists config_usuario (
      usuario_id  int references usuarios (id) on delete cascade,
      chave       text not null,
      valor       text not null
    );
    create unique index if not exists config_usuario_chave on config_usuario (usuario_id, chave) nulls not distinct;
    -- Renda fixa e outros bens: rendem uma fração do CDI desde a data da aplicação
    alter table carteira add column if not exists taxa_cdi numeric;
    alter table carteira add column if not exists data_aplicacao date;
    -- Renda fixa prefixada e IPCA+, vencimento e isenção de IR (LCI/LCA)
    alter table carteira add column if not exists indexador text;
    alter table carteira add column if not exists taxa_anual numeric;
    alter table carteira add column if not exists vencimento date;
    alter table carteira add column if not exists isento_ir boolean;
    -- Desdobramento, grupamento e bonificação (Yahoo ou lançados à mão). fator = cotas novas por cota antiga
    -- (2 = desdobramento 1:2, 0,1 = grupamento 10:1, 1,1 = bonificação de 10%). custo: R$ por cota bonificada (IR).
    create table if not exists eventos_societarios (
      ticker    text not null,
      data_com  date not null,
      tipo      text not null,
      fator     numeric not null check (fator > 0),
      custo     numeric,
      origem    text not null default 'yahoo',
      primary key (ticker, data_com)
    );
    -- Ajustes já feitos na carteira de cada pessoa (para não aplicar duas vezes e poder desfazer)
    create table if not exists eventos_aplicados (
      usuario_id   int references usuarios (id) on delete cascade,
      ticker       text not null,
      data_com     date not null,
      qtd_antes    numeric not null,
      pm_antes     numeric not null,
      qtd_depois   numeric not null,
      pm_depois    numeric not null,
      desfeito     boolean not null default false,
      aplicado_em  timestamptz not null default now()
    );
    create unique index if not exists eventos_aplicados_chave on eventos_aplicados (usuario_id, ticker, data_com) nulls not distinct;
    -- A estratégia e o início da carteira passam a ser de cada usuário (uma vez: os atuais ficam com a carteira original)
    with marca as (insert into config (chave, valor) values ('config_usuario_migrada', '1') on conflict (chave) do nothing returning 1)
    insert into config_usuario (usuario_id, chave, valor)
    select null, chave, valor from config where chave in ('estrategia', 'inicio_carteira') and exists (select 1 from marca)
    on conflict do nothing;
  `);
  migrado = true;
}
