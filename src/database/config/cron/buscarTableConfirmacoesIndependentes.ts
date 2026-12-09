import type { ConfirmacaoIndependenteTable } from "../../../utils/interfaces.js";
import { buscarTabelasBanco, chamarNotionAPI, queryNotionTodasPaginas } from "../../notion.js";

function texto(prop: any): string {
    const itens = prop?.title ?? prop?.rich_text;
    if (itens?.[0]) return itens.map((i: any) => i.text?.content ?? i.plain_text ?? "").join("").trim();
    if (prop?.multi_select) return prop.multi_select.map((i: any) => i.name).join(",");
    return String(prop?.url ?? prop?.select?.name ?? prop?.number ?? "").trim();
}

function relacaoUnica(prop: any): string {
    return !prop?.has_more && prop?.relation?.length === 1 ? String(prop.relation[0]?.id ?? "") : "";
}

export async function obterTabelaConfirmacoesIndependentesId(): Promise<string> {
    let databaseId = process.env.NOTION_CONFIRMACOES_INDEPENDENTES_DATABASE_ID?.trim();
    if (!databaseId) {
        const tabelas = await buscarTabelasBanco({ semCache: true });
        const correspondencias = tabelas.filter((t: { nome: string }) => t.nome === "confirmacoes independentes");
        if (correspondencias.length !== 1) throw new Error("Tabela confirmacoes independentes ausente ou ambígua");
        databaseId = correspondencias[0]!.id;
    }
    return databaseId!;
}

/** Sem cache: desativações e alterações precisam aparecer na recarga. */
export async function buscarTableConfirmacoesIndependentes(): Promise<ConfirmacaoIndependenteTable[]> {
    const databaseId = await obterTabelaConfirmacoesIndependentesId();
    const pages = await queryNotionTodasPaginas(databaseId!, {}, { validarPaginacao: true });
    const integracoes = new Map<string, string>();
    const rows: ConfirmacaoIndependenteTable[] = [];
    for (const page of pages) {
        if (!page || page.archived || page.in_trash) continue;
        const p = page.properties ?? {};
        const integracaoId = relacaoUnica(p.integracao);
        let integracao = texto(p.integracao);
        if (integracaoId) {
            if (!integracoes.has(integracaoId)) {
                const pagina = await chamarNotionAPI(`pages/${integracaoId}`, "GET");
                const titulo = Object.values(pagina?.properties ?? {}).find((v: any) => v.type === "title");
                integracoes.set(integracaoId, texto(titulo));
            }
            integracao = integracoes.get(integracaoId) ?? "";
        }
        const callback = Object.entries(p).find(([nome]) => nome.toLowerCase() === "onconfirmarwebhook")?.[1];
        rows.push({
            id: String(page.id ?? ""), name: texto(p.name), clinicaId: relacaoUnica(p.clinica), integracao,
            cron: texto(p.cron), tipo_antecedencia: texto(p.tipo_antecedencia),
            antecedencia: texto(p.antecedencia) === "" ? null : Number(texto(p.antecedencia)),
            tipo_dia: texto(p.tipo_dia), unidades: texto(p.unidades), medicos: texto(p.medicos),
            ativo: p.ativo?.checkbox === true, webhook: texto(p.webhook), onConfirmarWebhook: texto(callback),
        });
    }
    return rows;
}
