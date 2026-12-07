import { randomUUID } from "node:crypto";
import { LogClass } from "../../utils/log";
import { estoqueTenantAtual } from "../config/estoque/estoqueTenant";
import { idTabela, montarFiltroLista } from "./crud";
import { dependenciasEstoque } from "./deps";
import { ErroValidacao } from "./erros";
import { paginaParaJson, type RegistroEstoque } from "./mapear";
import { recursoPorTabela } from "./schema";
import { cacheRelatorio } from "./cacheRelatorio";
import type { ColetaConsumoMedico, EstadoConsumoMedico } from "../../utils/interfaces";

const TTL = 180;
const PRAZO_MS = 5 * 60_000;
let geracoesAtivas = 0;
const emAndamento = new Map<string, Promise<unknown>>();
type Contexto = { prefixo: string; versao: string; prazo: number };

async function verificar(ctx: Contexto) {
    if (Date.now() >= ctx.prazo) throw new Error("Prazo do relatório excedido.");
    if (await cacheRelatorio.versao() !== ctx.versao) throw new Error("Dados alterados durante a geração.");
}

async function reutilizar<T>(ctx: Contexto, chave: string, carregar: () => Promise<T>): Promise<T> {
    await verificar(ctx);
    const id = `${ctx.prefixo}:${chave}`;
    const existente = await cacheRelatorio.ler<T>(id);
    if (existente !== null) return existente;
    const pendente = emAndamento.get(id);
    if (pendente) return pendente as Promise<T>;
    const promessa = (async () => {
        const dados = await carregar();
        await cacheRelatorio.salvar(id, dados, TTL);
        return dados;
    })();
    emAndamento.set(id, promessa);
    try { return await promessa; }
    finally { emAndamento.delete(id); }
}

function resumir(tabela: string, registro: RegistroEstoque): RegistroEstoque {
    // O cache de nomes não precisa guardar CPF, telefone ou outros dados do paciente.
    if (["pacientes", "materiais", "tipos_procedimentos", "kits"].includes(tabela)) {
        return { id: registro.id, nome: registro.nome };
    }
    return registro;
}

async function pagina(ctx: Contexto, tabela: string, query: Record<string, unknown>, cursor?: string) {
    await verificar(ctx);
    const recurso = recursoPorTabela(tabela);
    const databaseId = await idTabela(tabela);
    const filter = montarFiltroLista(recurso, query);
    const resposta = await dependenciasEstoque.chamarNotionAPI(`databases/${databaseId}/query`, "POST", {
        page_size: 100, ...(filter ? { filter } : {}), ...(cursor ? { start_cursor: cursor } : {}),
    });
    if (!Array.isArray(resposta?.results) || typeof resposta.has_more !== "boolean" ||
        (resposta.has_more && (typeof resposta.next_cursor !== "string" || !resposta.next_cursor))) {
        throw new Error("Resposta incompleta do Notion.");
    }
    return {
        itens: resposta.results.filter((p: any) => !p.archived && !p.in_trash)
            .map((p: any) => resumir(tabela, paginaParaJson(recurso, p))) as RegistroEstoque[],
        cursor: resposta.has_more ? resposta.next_cursor as string : null,
    };
}

async function listar(ctx: Contexto, tabela: string, query: Record<string, unknown>) {
    const itens: RegistroEstoque[] = [];
    const vistos = new Set<string>();
    let cursor: string | undefined;
    do {
        const resposta = await pagina(ctx, tabela, query, cursor);
        itens.push(...resposta.itens);
        if (!resposta.cursor) break;
        if (vistos.has(resposta.cursor)) throw new Error("Cursor repetido no relatório.");
        vistos.add(resposta.cursor);
        cursor = resposta.cursor;
    } while (true);
    return itens;
}

async function linhas(ctx: Contexto, tabela: string, registros: RegistroEstoque[]) {
    const ids = [...new Set(registros.map(r => r.id))];
    const itens: RegistroEstoque[] = [];
    for (let inicio = 0; inicio < ids.length; inicio += 20) {
        itens.push(...await listar(ctx, tabela, { registro: ids.slice(inicio, inicio + 20).join(",") }));
    }
    const permitidos = new Set(ids);
    return itens.filter(item => permitidos.has(String(item.registro)));
}

async function referencias(ctx: Contexto, tabela: string, valores: unknown[], destino: Record<string, RegistroEstoque>) {
    const ids = [...new Set(valores.filter((id): id is string => typeof id === "string" && Boolean(id)))];
    if (!ids.length) return;
    const chave = (id: string) => `referencia:${tabela}:${id}`;
    const faltantes = new Set<string>();
    for (const id of ids) {
        const salvo = await cacheRelatorio.ler<RegistroEstoque>(`${ctx.prefixo}:${chave(id)}`);
        if (salvo) destino[`${tabela.replaceAll("_", "-")}:${id}`] = salvo;
        else faltantes.add(id);
    }
    // Apenas catálogos pequenos: no máximo 2 páginas, nunca varrer pacientes/compras.
    if (faltantes.size >= 3 && ["materiais", "tipos_procedimentos", "kits"].includes(tabela)) {
        let cursor: string | undefined;
        for (let n = 0; n < 2 && faltantes.size; n++) {
            const lote = await reutilizar(ctx, `catalogo:${tabela}:${cursor ?? "inicio"}`, () => pagina(ctx, tabela, {}, cursor));
            for (const item of lote.itens) {
                await cacheRelatorio.salvar(`${ctx.prefixo}:${chave(item.id)}`, item, TTL);
                if (faltantes.delete(item.id)) destino[`${tabela.replaceAll("_", "-")}:${item.id}`] = item;
            }
            if (!lote.cursor) break;
            if (lote.cursor === cursor) throw new Error("Cursor repetido no catálogo.");
            cursor = lote.cursor;
        }
    }
    for (const id of faltantes) {
        const item = await reutilizar(ctx, chave(id), async () => {
            const databaseId = await idTabela(tabela);
            await verificar(ctx);
            const p = await dependenciasEstoque.chamarNotionAPI(`pages/${id}`, "GET");
            const normalizar = (valor: string) => valor.replaceAll("-", "").toLowerCase();
            if (!p || p.archived || p.in_trash || normalizar(String(p.parent?.database_id ?? "")) !== normalizar(databaseId)) {
                throw new Error("Referência indisponível nesta clínica.");
            }
            return resumir(tabela, paginaParaJson(recursoPorTabela(tabela), p));
        });
        destino[`${tabela.replaceAll("_", "-")}:${id}`] = item;
    }
}

async function coletar(ctx: Contexto, medico: string, ano: number, mes: number): Promise<ColetaConsumoMedico> {
    const pad = (n: number) => String(n).padStart(2, "0");
    const fim = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
    const registros = await listar(ctx, "registros", {
        medico, data_hora_de: `${ano}-${pad(mes)}-01T00:00:00-03:00`,
        data_hora_ate: `${ano}-${pad(mes)}-${pad(fim)}T23:59:59.999-03:00`,
    });
    const materiais = await linhas(ctx, "materiais_registro", registros);
    const kits = await linhas(ctx, "kits_registro", registros);
    const dados: Record<string, RegistroEstoque> = {};
    for (const [tabela, ids] of [
        ["pacientes", registros.map(r => r.paciente)], ["tipos_procedimentos", registros.map(r => r.procedimento)],
        ["materiais", materiais.map(r => r.material)], ["kits", kits.map(r => r.kit)],
        ["itens_compra", materiais.map(r => r.item_compra)],
    ] as const) await referencias(ctx, tabela, ids, dados);
    const compras = Object.entries(dados).filter(([id]) => id.startsWith("itens-compra:")).map(([, item]) => item.compra);
    await referencias(ctx, "compras", compras, dados);
    await verificar(ctx);
    return { registros, materiais, kits, referencias: dados };
}

async function gerar(chave: string, token: string, ctx: Contexto, medico: string, ano: number, mes: number) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const dados = await Promise.race([
            coletar(ctx, medico, ano, mes),
            new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Prazo excedido")), PRAZO_MS); }),
        ]);
        await cacheRelatorio.finalizar(chave, token, { status: "pronto", dados }, TTL);
    } catch (error) {
        LogClass.error(`RELATORIO_CONSUMO_FALHOU: geração ${token} encerrada (${error instanceof Error ? error.name : "erro"}).`, "database/estoque/relatorioConsumoMedico/gerar");
        await cacheRelatorio.finalizar(chave, token, {
            status: "erro", erro: "Não foi possível concluir o relatório. Aguarde alguns segundos e tente novamente.",
        }, 10);
    } finally { clearTimeout(timer); geracoesAtivas--; }
}

export async function consultarConsumoMedico(medico: string, ano: number, mes: number): Promise<EstadoConsumoMedico> {
    if (!/^[a-f\d]{8}-?(?:[a-f\d]{4}-?){3}[a-f\d]{12}$/i.test(medico) ||
        !Number.isInteger(ano) || ano < 1900 || ano > 9999 || !Number.isInteger(mes) || mes < 1 || mes > 12) {
        throw new ErroValidacao("Informe médico, mês e ano válidos.");
    }
    const tenant = estoqueTenantAtual();
    if (!tenant) throw new ErroValidacao("Clínica não identificada.");
    const versao = await cacheRelatorio.versao();
    const prefixo = JSON.stringify([tenant.dominio, tenant.estoque_database_page_id, tenant.pacientes_database_id, versao]);
    const chave = `${prefixo}:relatorio:${medico}:${ano}:${mes}`;
    const salvo = await cacheRelatorio.ler<EstadoConsumoMedico>(chave);
    if (salvo) return salvo.status === "processando" ? { status: "processando" } : salvo;
    const token = randomUUID();
    const pendente = { status: "processando" as const, token, iniciadoEm: Date.now() };
    if (await cacheRelatorio.reservar(chave, pendente, PRAZO_MS / 1000 + 10)) {
        if (geracoesAtivas >= 4) {
            const ocupado = { status: "erro" as const, erro: "Há outros relatórios sendo preparados. Tente novamente em alguns instantes." };
            await cacheRelatorio.finalizar(chave, token, ocupado, 5);
            return ocupado;
        }
        geracoesAtivas++;
        void gerar(chave, token, { prefixo, versao, prazo: Date.now() + PRAZO_MS }, medico, ano, mes).catch(() => {
            LogClass.error(`RELATORIO_CACHE_FALHOU: geração ${token}; reserva expira automaticamente.`, "database/estoque/relatorioConsumoMedico/gerar");
        });
    }
    return { status: "processando" };
}
