import { randomUUID } from "node:crypto";
import { obterCliente } from "../redisCache";

const PREFIXO = "api-dados:relatorios:v1:";
const memoria = new Map<string, { valor: string; expira: number; reserva: boolean }>();
let versaoLocal = randomUUID();
let versaoPendente = false;

function local(chave: string): string | null {
    const item = memoria.get(chave);
    if (!item || item.expira <= Date.now()) { memoria.delete(chave); return null; }
    return item.valor;
}

function guardar(chave: string, valor: string, segundos: number, reserva = false) {
    for (const [id, item] of memoria) if (item.expira <= Date.now()) memoria.delete(id);
    // Cache limitado também quando Redis estiver indisponível.
    if (memoria.size >= 2000 && !memoria.has(chave)) {
        const removivel = [...memoria].find(([, item]) => !item.reserva);
        if (removivel) memoria.delete(removivel[0]);
        else throw new Error("Capacidade de relatórios atingida.");
    }
    memoria.set(chave, { valor, expira: Date.now() + segundos * 1000, reserva });
}

async function ler<T>(chave: string): Promise<T | null> {
    const redis = await obterCliente();
    const valor = redis ? await redis.get(PREFIXO + chave) : local(chave);
    return valor === null ? null : JSON.parse(valor) as T;
}

async function salvar(chave: string, dados: unknown, segundos: number) {
    const valor = JSON.stringify(dados);
    const redis = await obterCliente();
    if (redis) await redis.set(PREFIXO + chave, valor, { EX: segundos });
    else guardar(chave, valor, segundos);
}

async function reservar(chave: string, dados: unknown, segundos: number) {
    const redis = await obterCliente();
    const valor = JSON.stringify(dados);
    if (redis) return (await redis.set(PREFIXO + chave, valor, { EX: segundos, NX: true })) === "OK";
    if (local(chave) !== null) return false;
    guardar(chave, valor, segundos, true);
    return true;
}

async function finalizar(chave: string, token: string, dados: unknown, segundos: number) {
    const redis = await obterCliente();
    const valor = JSON.stringify(dados);
    if (redis) {
        await redis.eval(`local atual = redis.call('GET', KEYS[1])
            if atual and cjson.decode(atual).token == ARGV[1] then
                return redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
            end
            return nil`, { keys: [PREFIXO + chave], arguments: [token, valor, String(segundos)] });
    } else {
        const atual = local(chave);
        if (atual && JSON.parse(atual).token === token) guardar(chave, valor, segundos);
    }
}

async function versao() {
    const redis = await obterCliente();
    if (!redis) return versaoLocal;
    if (versaoPendente) {
        await redis.set(PREFIXO + "versao", versaoLocal);
        versaoPendente = false;
    } else await redis.set(PREFIXO + "versao", versaoLocal, { NX: true });
    return (await redis.get(PREFIXO + "versao"))!;
}

/** Chamado antes/depois de escrita Notion: versões antigas não são mais reutilizadas. */
export async function invalidarLeiturasRelatorio() {
    versaoLocal = randomUUID();
    versaoPendente = true;
    memoria.clear();
    try {
        const redis = await obterCliente();
        if (redis) { await redis.set(PREFIXO + "versao", versaoLocal); versaoPendente = false; }
    } catch {
        // Não transformar uma gravação já efetuada em erro por indisponibilidade do cache.
        // Antes de reutilizar Redis recuperado, versao() publica a invalidação pendente.
    }
}

export const cacheRelatorio = { ler, salvar, reservar, finalizar, versao };
