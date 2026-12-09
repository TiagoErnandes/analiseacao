import type { RelatorioBusca } from "@/lib/ai";

type Tom = "ok" | "aviso" | "erro" | "neutro";
const PESO: Record<Tom, number> = { neutro: 0, ok: 1, aviso: 2, erro: 3 };
const COR: Record<Tom, string> = { ok: "text-alta", aviso: "text-amber-300", erro: "text-baixa", neutro: "text-suave" };
const ICONE: Record<Tom, string> = { ok: "✓", aviso: "!", erro: "✕", neutro: "•" };

const reais = (v: number) => `R$ ${v.toFixed(2).replace(".", ",")}`;
const mil = (n: number) => n.toLocaleString("pt-BR");
const SEM_NOTICIAS = "sem notícias da internet (só números, CVM e B3), igual ao modo grátis";

/**
 * Traduz o relatório da última análise em linhas curtas para o painel: se a Busca Google paga funcionou,
 * quantas fontes trouxe, se as notas usaram a chave paga ou caíram para a grátis (e por quê), e o custo estimado.
 */
export function linhasBusca(b: RelatorioBusca, custoBrl: number | null): { tom: Tom; texto: string; titulo?: string }[] {
  const linhas: { tom: Tom; texto: string; titulo?: string }[] = [];
  const comBusca = b.modo === "gemini_busca";
  const nomeBusca = b.pesquisa_chave === "gratis" ? "Busca Google (chave grátis)" : "Busca Google paga";

  if (b.modo === "sem_ia") return [{ tom: "neutro", texto: "Só cálculo: sem IA e sem Busca Google." }];
  if (b.pesquisa === "ia_falhou")
    return [{ tom: "erro", texto: `A IA não respondeu (${b.erro ?? "erro"}): análise feita só pelo cálculo, mantendo as últimas notas.` }];
  if (b.pesquisa === "nada_mudou")
    return [{ tom: "neutro", texto: "Nenhum ativo mudou: notas reaproveitadas, sem chamar o Gemini nem a Busca Google (sem custo)." }];

  // 1) Pesquisa de notícias
  if (b.modo === "gratis") {
    linhas.push({ tom: "neutro", texto: "Modo grátis: sem Busca Google. As notas usam só números, CVM e B3." });
  } else if (b.pesquisa === "sem_chave") {
    linhas.push({ tom: "erro", texto: `Busca Google não rodou: GEMINI_API_KEY_PAGO não está configurada. Seguiu ${SEM_NOTICIAS}.` });
  } else if (b.pesquisa === "guardada") {
    linhas.push({ tom: "ok", texto: "Notícias reaproveitadas da Busca Google já feita hoje (sem pesquisar de novo)." });
  } else if (b.pesquisa === "feita" || b.pesquisa === "parcial") {
    const numeros = `${mil(b.fontes ?? 0)} fontes, ${mil(b.consultas ?? 0)} pesquisas no Google`;
    if (b.pesquisa === "feita") {
      linhas.push({ tom: comBusca && b.pesquisa_chave === "paga" ? "ok" : "neutro", texto: `${nomeBusca} funcionou: ${numeros}, em ${b.partes} de ${b.partes} partes.` });
    } else {
      linhas.push({
        tom: "aviso",
        texto: `${nomeBusca} funcionou em parte: ${b.partes_ok} de ${b.partes} partes (${numeros}). Falhou: ${b.erro_pesquisa ?? "erro"}.`,
      });
    }
    if (!(b.fontes ?? 0) && !(b.consultas ?? 0))
      linhas.push({ tom: "aviso", texto: "O Gemini respondeu, mas não citou fontes da Busca Google: as notícias podem não ter vindo da internet." });
  } else if (b.pesquisa === "falhou") {
    linhas.push({
      tom: comBusca ? "erro" : "aviso",
      texto: `${nomeBusca} falhou: ${b.erro_pesquisa ?? "erro"}. Seguiu ${SEM_NOTICIAS}.`,
    });
  }

  // 2) Notas (decisão do Gemini): qual chave respondeu
  const n = b.notas_partes ?? 0;
  if (n && b.modo === "gemini_busca") {
    const gratis = b.notas_gratis ?? 0;
    const falharam = b.notas_falharam ?? 0;
    if (gratis === 0 && falharam === 0) linhas.push({ tom: "ok", texto: `Notas com a chave paga (${n} de ${n} partes).` });
    else {
      const partes = [gratis ? `${gratis} de ${n} partes caíram para a chave grátis` : "", falharam ? `${falharam} sem resposta` : ""].filter(Boolean).join(" e ");
      linhas.push({ tom: falharam === n ? "erro" : "aviso", texto: `Notas: ${partes}${b.erro_paga ? ` (${b.erro_paga === b.erro_pesquisa ? "mesmo motivo" : b.erro_paga})` : ""}.` });
    }
  } else if (n && (b.notas_falharam ?? 0)) {
    linhas.push({ tom: "aviso", texto: `Notas: ${b.notas_falharam} de ${n} partes sem resposta do Gemini.` });
  }

  // 3) Custo estimado da chave paga
  const tokens = b.tokens_pagos;
  if (tokens && (tokens.entrada || tokens.saida)) {
    linhas.push({
      tom: "neutro",
      texto: `Custo estimado na chave paga: ≈ ${custoBrl != null ? reais(custoBrl) : `US$ ${(b.custo_estimado_usd ?? 0).toFixed(3)}`} (${mil(tokens.entrada)} tokens de entrada, ${mil(tokens.saida)} de saída). As pesquisas no Google são grátis até 5.000 por mês.`,
      titulo: "Estimativa pelo preço de tabela do Google. O valor cobrado aparece no AI Studio, em Gasto, com algumas horas de atraso.",
    });
  }
  return linhas;
}

export function StatusBusca({ busca, custoBrl }: { busca: RelatorioBusca; custoBrl: number | null }) {
  const linhas = linhasBusca(busca, custoBrl);
  if (!linhas.length) return null;
  const pior = linhas.reduce<Tom>((t, l) => (PESO[l.tom] > PESO[t] ? l.tom : t), "neutro");
  const borda = pior === "erro" ? "border-baixa/40" : pior === "aviso" ? "border-amber-300/40" : pior === "ok" ? "border-alta/30" : "border-borda";
  return (
    <ul className={`w-full max-w-96 space-y-0.5 rounded-lg border ${borda} px-2.5 py-1.5 text-xs sm:text-right`} aria-label="Como foi a Busca Google na última análise">
      {linhas.map((l, i) => (
        <li key={i} title={l.titulo} className={l.tom === "neutro" ? "text-suave" : "text-texto"}>
          <span className={`mr-1 font-semibold ${COR[l.tom]}`}>{ICONE[l.tom]}</span>
          {l.texto}
        </li>
      ))}
    </ul>
  );
}
