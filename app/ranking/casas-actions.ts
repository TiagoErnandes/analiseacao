"use server";

import { revalidatePath } from "next/cache";
import { adminOuErro } from "@/lib/auth";
import { apagarCasa, casaPeloArquivo, lerPlanilhaCasa, salvarValoresCasa } from "@/lib/casasAnalise";

const TAMANHO_MAXIMO = 8 * 1024 * 1024;

export async function importarPlanilhaCasa(form: FormData): Promise<{ ok: boolean; mensagem: string }> {
  try {
    await adminOuErro();
    const arquivo = form.get("arquivo");
    if (!(arquivo instanceof File) || arquivo.size === 0) return { ok: false, mensagem: "Escolha a planilha." };
    if (arquivo.size > TAMANHO_MAXIMO) return { ok: false, mensagem: "Arquivo grande demais (máximo 8 MB)." };
    if (!/\.xlsx$/i.test(arquivo.name)) return { ok: false, mensagem: "Use a planilha em Excel (.xlsx), do botão Exportar Excel." };
    const casa = String(form.get("casa") ?? "").trim().slice(0, 60) || casaPeloArquivo(arquivo.name);
    const linhas = lerPlanilhaCasa(new Uint8Array(await arquivo.arrayBuffer()));
    const n = await salvarValoresCasa(casa, linhas);
    revalidatePath("/ranking");
    revalidatePath("/acao/[ticker]", "page");
    return { ok: true, mensagem: `${n} ações da ${casa} importadas. Os valores antigos dessa casa foram trocados.` };
  } catch (e) {
    return { ok: false, mensagem: (e as Error).message };
  }
}

export async function removerCasa(casa: string): Promise<{ ok: boolean; mensagem: string }> {
  try {
    await adminOuErro();
    await apagarCasa(casa);
    revalidatePath("/ranking");
    return { ok: true, mensagem: `${casa} removida.` };
  } catch (e) {
    return { ok: false, mensagem: (e as Error).message };
  }
}
