import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Request, Response, Router, RequestHandler } from "express";
import { registrarRegistros } from "../../src/routes/estoque/registros";
import { servicosEstoque } from "../../src/database/estoque/servicos";

const originais = { ...servicosEstoque };
const fetchOriginal = globalThis.fetch;
const handlers = new Map<string, RequestHandler>();
const router = Object.fromEntries(["get", "patch", "post", "delete"].map(method => [
    method, (path: string, handler: RequestHandler) => handlers.set(`${method} ${path}`, handler),
])) as unknown as Router;
registrarRegistros(router);

beforeEach(() => {
    globalThis.fetch = async () => { throw new Error("Rede bloqueada no teste"); };
});
afterEach(() => {
    Object.assign(servicosEstoque, originais);
    globalThis.fetch = fetchOriginal;
});

async function chamar(method: string, id: string, body?: unknown) {
    const handler = handlers.get(`${method} /registros/:id/materiais`);
    assert.ok(handler, `Rota ${method} de materiais precisa estar registrada`);
    let status = 200;
    let resposta: unknown;
    const res = {
        status(code: number) { status = code; return this; },
        json(value: unknown) { resposta = value; return this; },
    } as Response;
    await handler({ params: { id }, body } as Request, res, error => { throw error; });
    return { status, resposta };
}

test("GET materiais entrega itens e versão no contrato usado pelo editor", async () => {
    const dados = { itens: [{ id: "item", material: "material", quantidade: 2 }], versao: "a".repeat(64) };
    servicosEstoque.carregarItensRegistro = async id => {
        assert.equal(id, "registro");
        return dados;
    };
    assert.deepEqual(await chamar("get", "registro"), { status: 200, resposta: { sucesso: true, dados } });
});

test("PATCH materiais encaminha composição e versão e confirma salvamento", async () => {
    const body = { materiais: [], versao: "a".repeat(64) };
    servicosEstoque.editarItensRegistro = async (id, recebido) => {
        assert.equal(id, "registro");
        assert.deepEqual(recebido, body);
        return { id, alterado: true };
    };
    assert.deepEqual(await chamar("patch", "registro", body), {
        status: 200, resposta: { sucesso: true, dados: { id: "registro", alterado: true } },
    });
});
