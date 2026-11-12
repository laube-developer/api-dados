import { ErroCompensacaoPendente } from "./erros";

const filas = new Map<string, Promise<unknown>>();
const pendentes = new Set<string>();

// Edições de itens e exclusões de registros compartilham a fila nesta instância.
export async function executarOperacaoRegistro<T>(banco: string, id: string, executar: () => Promise<T>): Promise<T> {
    const chave = `${banco}:${id.replaceAll("-", "").toLowerCase()}`;
    const anterior = filas.get(banco) ?? Promise.resolve();
    const atual = anterior.catch(() => undefined).then(async () => {
        if (pendentes.has(chave)) throw new ErroCompensacaoPendente([{ tabela: "registros", id }]);
        try { return await executar(); }
        catch (error) {
            if (error instanceof ErroCompensacaoPendente) pendentes.add(chave);
            throw error;
        }
    });
    filas.set(banco, atual);
    try { return await atual; }
    finally { if (filas.get(banco) === atual) filas.delete(banco); }
}
