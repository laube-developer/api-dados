import { chamarNotionAPI, queryNotionTodasPaginas } from "../../notion.js";
import { obterTabelaConfirmacoesIndependentesId } from "./buscarTableConfirmacoesIndependentes.js";
import type { AlteracaoCronAdmin, ColunaCronAdmin, LinhaCronAdmin, ResultadoGravacaoCronAdmin, TabelaCronAdmin, TipoCronAdmin, ValorCronAdmin } from "../../../utils/interfaces.js";

export const dependenciasAdminCrons = { chamarNotionAPI, queryNotionTodasPaginas, obterTabelaConfirmacoesIndependentesId };
const tabelas = {
    confirmacoes: { id: "3ca46144576980ae9ec4e4d6451e04ef", campos: ["name", "clinica", "integracao", "cron", "tipo_antecedencia", "antecedencia", "tipo_dia", "unidades", "medicos", "pacientes", "ativo"] },
    independentes: { id: "", campos: ["name", "clinica", "integracao", "cron", "tipo_antecedencia", "antecedencia", "tipo_dia", "unidades", "medicos", "ativo", "webhook", "onconfirmarwebhook"] },
    medicos: { id: "3e8461445769803f952efb86c3403bec", campos: ["nome", "id_unico", "clinica", "telefone", "cron", "ativo", "tipo_antecedencia", "antecedencia", "unidades", "botconversa_webhook"] },
    finalizadas: { id: "3df46144576980f6b498cd7a75b7bbb7", campos: ["nome", "clinica", "cron", "ativo", "unidades", "webhookurl"] },
};
export function tipoCronAdmin(value: unknown): TipoCronAdmin {
    if (typeof value !== "string" || !Object.hasOwn(tabelas, value)) throw new Error("Categoria de cron inválida.");
    return value as TipoCronAdmin;
}
const normalizar = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, "_");
const uuid = (s: string) => /^[0-9a-f]{32}$/i.test(s.replaceAll("-", ""));
const mesmoId = (a: string, b: string) => a.replaceAll("-", "") === b.replaceAll("-", "");
const tiposEditaveis = new Set(["title", "rich_text", "url", "phone_number", "number", "checkbox", "select", "multi_select", "relation"]);

async function contexto(tipo: TipoCronAdmin) {
    const databaseId = tipo === "independentes" ? await dependenciasAdminCrons.obterTabelaConfirmacoesIndependentesId() : tabelas[tipo].id;
    const schema = await dependenciasAdminCrons.chamarNotionAPI(`databases/${databaseId}`, "GET");
    const campos = Object.entries(schema.properties ?? {}).filter(([nome, p]: [string, any]) =>
        tabelas[tipo].campos.includes(normalizar(nome)) && tiposEditaveis.has(p.type));
    if (!campos.length) throw new Error("Tabela sem colunas editáveis.");
    return { databaseId, campos };
}
function texto(p: any): string {
    return (p?.title ?? p?.rich_text ?? []).map((t: any) => t.text?.content ?? t.plain_text ?? "").join("");
}
function valor(p: any): ValorCronAdmin {
    switch (p?.type) {
        case "checkbox": return p.checkbox === true;
        case "number": return p.number ?? null;
        case "select": return p.select?.name ?? "";
        case "multi_select": return (p.multi_select ?? []).map((v: any) => v.name).join(", ");
        case "relation": return (p.relation ?? []).map((v: any) => v.id).join(",");
        case "url": return p.url ?? "";
        case "phone_number": return p.phone_number ?? "";
        default: return texto(p);
    }
}
async function coluna(chave: string, p: any): Promise<ColunaCronAdmin> {
    const tipo = p.type === "checkbox" ? "booleano" : p.type === "number" ? "numero"
        : p.type === "select" ? "opcao" : p.type === "relation" ? "relacao" : "texto";
    const c: ColunaCronAdmin = { chave, titulo: chave, tipo };
    if (tipo === "opcao") c.opcoes = (p.select?.options ?? []).map((o: any) => ({ valor: o.name, titulo: o.name }));
    if (tipo === "relacao" && p.relation?.database_id) {
        const pages = await dependenciasAdminCrons.queryNotionTodasPaginas(p.relation.database_id, {}, { validarPaginacao: true });
        c.opcoes = pages.filter(p => !p.archived && !p.in_trash).map(page => {
            const prop = Object.values(page.properties ?? {}).find((v: any) => v.type === "title");
            return { valor: page.id, titulo: texto(prop) || page.id };
        });
    }
    return c;
}
export async function listarCronsAdmin(tipo: TipoCronAdmin): Promise<TabelaCronAdmin> {
    const { databaseId, campos } = await contexto(tipo);
    const pages = await dependenciasAdminCrons.queryNotionTodasPaginas(databaseId, {}, { validarPaginacao: true });
    const colunas: ColunaCronAdmin[] = [];
    for (const [nome, prop] of campos) colunas.push(await coluna(nome, prop));
    const linhas: LinhaCronAdmin[] = pages.filter(p => !p.archived && !p.in_trash).map(page => ({
        id: page.id, valores: Object.fromEntries(campos.map(([nome]) => [nome, valor(page.properties?.[nome])])),
    }));
    return { tipo, colunas, linhas };
}
function propriedade(p: any, value: unknown): Record<string, unknown> {
    if (p.type === "checkbox") {
        if (typeof value !== "boolean") throw new Error("Valor booleano inválido.");
        return { checkbox: value };
    }
    if (p.type === "number") {
        if (value !== null && (typeof value !== "number" || !Number.isFinite(value) || value < 0)) throw new Error("Número inválido.");
        return { number: value };
    }
    if (typeof value !== "string" || value.length > 2000) throw new Error("Texto inválido ou muito longo.");
    if (p.type === "relation") {
        if (value && !uuid(value)) throw new Error("Relação inválida: selecione uma página.");
        return { relation: value ? [{ id: value }] : [] };
    }
    if (p.type === "select") {
        if (value && !p.select?.options?.some((o: any) => o.name === value)) throw new Error("Opção inválida.");
        return { select: value ? { name: value } : null };
    }
    if (p.type === "multi_select") return { multi_select: [...new Set(value.split(",").map(s => s.trim()).filter(Boolean))].map(name => ({ name })) };
    if (p.type === "url" || p.type === "phone_number") return { [p.type]: value || null };
    return { [p.type]: value ? [{ text: { content: value } }] : [] };
}

export async function salvarCronsAdmin(tipo: TipoCronAdmin, alteracoes: unknown): Promise<ResultadoGravacaoCronAdmin> {
    if (!Array.isArray(alteracoes) || alteracoes.length > 50) throw new Error("Envie até 50 linhas por vez.");
    if (!alteracoes.length) return { salvas: [], erros: [] };
    const { databaseId, campos } = await contexto(tipo);
    const permitidos = new Map(campos);
    const preparados: { id: string; properties: Record<string, unknown> }[] = [];
    const vistos = new Set<string>();
    // Valida o lote antes de escrever; sem comparar valores nem recalcular diff no servidor.
    for (const row of alteracoes as AlteracaoCronAdmin[]) {
        if (!row || typeof row.id !== "string" || !uuid(row.id) || vistos.has(row.id)
            || !row.campos || typeof row.campos !== "object" || Array.isArray(row.campos) || !Object.keys(row.campos).length) throw new Error("Linha inválida ou duplicada.");
        vistos.add(row.id);
        const properties: Record<string, unknown> = {};
        for (const [nome, value] of Object.entries(row.campos)) {
            const p = permitidos.get(nome);
            if (!p) throw new Error("Coluna não permitida.");
            properties[nome] = propriedade(p, value);
        }
        const pagina = await dependenciasAdminCrons.chamarNotionAPI(`pages/${row.id}`, "GET");
        if (pagina.archived || pagina.in_trash || !mesmoId(String(pagina.parent?.database_id ?? ""), databaseId)) throw new Error("Linha não pertence à tabela selecionada.");
        preparados.push({ id: row.id, properties });
    }
    const resultado: ResultadoGravacaoCronAdmin = { salvas: [], erros: [] };
    for (const row of preparados) {
        try {
            await dependenciasAdminCrons.chamarNotionAPI(`pages/${row.id}`, "PATCH", { properties: row.properties });
            resultado.salvas.push(row.id);
        } catch {
            resultado.erros.push({ id: row.id, erro: "Não foi possível salvar esta linha. Confira os dados e tente novamente." });
        }
    }
    return resultado;
}
