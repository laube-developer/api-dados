import { AsyncLocalStorage } from "node:async_hooks";
import { comCache } from "./redisCache.js";
import { invalidarLeiturasRelatorio } from "./estoque/cacheRelatorio";

const NOTION_API_TOKEN = process.env.NOTION_API_TOKEN || "";
const NOTION_DATABASE_PAGE_ID = process.env.NOTION_DATABASE_PAGE_ID || "";

const baseDeDadosStore = new AsyncLocalStorage<{ pageId: string }>();

// Todas as chamadas deste processo compartilham o mesmo token e orçamento.
let filaNotion: Promise<void> = Promise.resolve();
let proximaChamadaEm = 0;
const INTERVALO_NOTION_MS = 350;
const MAX_TENTATIVAS = 5;

async function fetchNotion(url: string, init: RequestInit): Promise<Response> {
    for (let tentativa = 0; ; tentativa++) {
        while (Date.now() < proximaChamadaEm) {
            await new Promise(resolve => setTimeout(resolve, Math.min(proximaChamadaEm - Date.now(), 60_000)));
        }
        proximaChamadaEm = Date.now() + INTERVALO_NOTION_MS;
        const resposta = await fetch(url, init);
        if (resposta.status !== 429 && resposta.status !== 529) return resposta;

        const erro = await resposta.clone().json().catch(() => null);
        if (erro?.additional_data?.rate_limit_reason === "public_api_request_blocked") return resposta;
        const bruto = resposta.headers.get("Retry-After") ?? erro?.additional_data?.retry_after;
        const segundos = bruto == null || bruto === "" ? NaN : Number(bruto);
        const espera = Number.isFinite(segundos) && segundos >= 0
            ? segundos * 1000
            : Math.min(2 ** tentativa * 1000, 30_000) + Math.random() * 250;
        proximaChamadaEm = Math.max(proximaChamadaEm, Date.now() + espera);
        // Não repetir escritas em caso de sobrecarga: a gravação pode ter ocorrido.
        const leitura = init.method === "GET" || /\/(?:databases|data_sources)\/[^/]+\/query$/.test(url);
        if (tentativa + 1 >= MAX_TENTATIVAS || (resposta.status === 529 && !leitura)) return resposta;
        await resposta.body?.cancel();
    }
}

export function runWithBaseDeDadosId<T>(pageId: string, fn: () => T): T {
    return baseDeDadosStore.run({ pageId }, fn);
}

// Função auxiliar para fazer chamadas HTTP seguras para o Notion
export async function chamarNotionAPI(
    endpoint: string,
    método: string = "GET",
    corpo?: any,
    opcoes?: { permitir404?: boolean }
) {
    const anterior = filaNotion;
    let liberar!: () => void;
    filaNotion = new Promise<void>(resolve => { liberar = resolve; });
    await anterior;
    const escrita = método !== "GET" && !/^(?:databases|data_sources)\/[^/]+\/query$/.test(endpoint);
    try {
        if (escrita) await invalidarLeiturasRelatorio();
        return await executarChamadaNotion(endpoint, método, corpo, opcoes);
    } finally {
        if (escrita) await invalidarLeiturasRelatorio();
        liberar();
    }
}

async function executarChamadaNotion(
    endpoint: string,
    método: string,
    corpo?: any,
    opcoes?: { permitir404?: boolean }
) {
    const url = `${process.env.NOTION_API_URL}/${endpoint}`;
    const inicio = Date.now();

    let resposta: Response;
    try {
        resposta = await fetchNotion(url, {
            method: método,
            headers: {
                "Authorization": `Bearer ${NOTION_API_TOKEN}`,
                "Notion-Version": "2022-06-28",
                "Content-Type": "application/json"
            },
            body: corpo ? JSON.stringify(corpo) : null
        });
    } catch (erro) {
        const ms = Date.now() - inicio;
        console.error(
            `[${new Date().toISOString()}] Notion ${método} ${endpoint} falhou após ${ms}ms`,
            erro
        );
        throw erro;
    }

    const ms = Date.now() - inicio;

    if (!resposta.ok) {
        const erroTexto = await resposta.text();
        const trecho = erroTexto.slice(0, 500);
        if (resposta.status === 404 && opcoes?.permitir404) {
            console.warn(
                `[${new Date().toISOString()}] Notion ${método} ${endpoint} → 404 ${ms}ms (ignorado)`
            );
            return null;
        }
        console.error(
            `[${new Date().toISOString()}] Notion ${método} ${endpoint} → ${resposta.status} ${ms}ms ${trecho}`
        );
        throw new Error(`Falha na API do Notion [${resposta.status}]: ${erroTexto}`);
    }

    return resposta.json();
}

/** Query a database Notion até `has_more` ser falso (100 por página). */
export async function queryNotionTodasPaginas(
    databaseId: string,
    corpo: Record<string, unknown> = {},
    opcoes?: { validarPaginacao?: boolean }
): Promise<any[]> {
    const paginas: any[] = [];
    let cursor: string | undefined;
    const cursoresVisitados = new Set<string>();

    do {
        const payload: Record<string, unknown> = { ...corpo, page_size: 100 };
        if (cursor) {
            payload.start_cursor = cursor;
        }
        const resultado = await chamarNotionAPI(`databases/${databaseId}/query`, "POST", payload);
        // Recargas de cron não podem confundir resposta inválida ou parcial com tabela vazia.
        if (opcoes?.validarPaginacao) {
            if (!Array.isArray(resultado?.results) || typeof resultado.has_more !== "boolean") {
                throw new Error("Resposta inválida ao consultar tabela do Notion.");
            }
            if (resultado.has_more) {
                const proximo = resultado.next_cursor;
                if (typeof proximo !== "string" || !proximo.trim() || cursoresVisitados.has(proximo)) {
                    throw new Error("Paginação inválida ao consultar tabela do Notion.");
                }
                cursoresVisitados.add(proximo);
            }
        }
        const lote = Array.isArray(resultado?.results) ? resultado.results : [];
        paginas.push(...lote);
        cursor = resultado?.has_more ? String(resultado.next_cursor ?? "") : undefined;
        if (!cursor) {
            cursor = undefined;
        }
    } while (cursor);

    return paginas;
}

/** Lista children de um bloco Notion até acabar. */
export async function listarTodosBlocosFilhos(blockId: string): Promise<any[]> {
    const blocos: any[] = [];
    let cursor: string | undefined;

    do {
        const qs = new URLSearchParams({ page_size: "100" });
        if (cursor) {
            qs.set("start_cursor", cursor);
        }
        const dados = await chamarNotionAPI(`blocks/${blockId}/children?${qs.toString()}`, "GET");
        const lote = Array.isArray(dados?.results) ? dados.results : [];
        blocos.push(...lote);
        cursor = dados?.has_more ? String(dados.next_cursor ?? "") : undefined;
        if (!cursor) {
            cursor = undefined;
        }
    } while (cursor);

    return blocos;
}

export async function buscarTabelasBanco(opcoes?: { semCache?: boolean }) {
    const pageId =
        baseDeDadosStore.getStore()?.pageId || NOTION_DATABASE_PAGE_ID;

    if (!pageId) {
        throw new Error("NOTION_DATABASE_PAGE_ID não configurado.");
    }

    const carregar = async () => {
        const blocos = await listarTodosBlocosFilhos(pageId);
        return blocos
            .filter((block: any) => block.type === "child_database")
            .map((block: any) => ({
                id: block.id,
                nome: block.child_database?.title?.toLowerCase().trim() || "",
            }));
    };
    return opcoes?.semCache ? carregar() : comCache(`api-dados:tabelas:${pageId}`, carregar);
}
