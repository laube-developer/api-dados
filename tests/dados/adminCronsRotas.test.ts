import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import type express from "express";
import { criarApp } from "../../src/app";
import { dependenciasRotasAdminCrons as deps } from "../../src/routes/adminCrons";
let tokenAnterior: string | undefined;
beforeEach(t => { tokenAnterior = process.env.AUTH_TOKEN; process.env.AUTH_TOKEN = "test-token"; t.mock.method(globalThis, "fetch", async () => { throw new Error("Transporte externo proibido"); }); });
afterEach(() => { if (tokenAnterior === undefined) delete process.env.AUTH_TOKEN; else process.env.AUTH_TOKEN = tokenAnterior; });
function request(token?: string, method = "GET", tipo = "confirmacoes", body?: unknown) {
  const req = new IncomingMessage(new Socket()); req.method = method; req.url = `/admin/crons/${tipo}`;
  if (token) req.headers.authorization = token;
  (req as unknown as express.Request).body = body;
  const res = new ServerResponse(req);
  return new Promise<{ status: number; body: any }>((resolve, reject) => {
    (res as unknown as express.Response).json = body => { resolve({ status: res.statusCode, body }); return res as unknown as express.Response; };
    (criarApp() as any).handle(req, res, reject);
  });
}
test("rotas internas exigem token de serviço antes de ler/escrever", async t => {
  const ler = t.mock.method(deps, "listarCronsAdmin", async () => { throw new Error("não deve chamar"); });
  const gravar = t.mock.method(deps, "salvarCronsAdmin", async () => { throw new Error("não deve chamar"); });
  assert.equal((await request()).status, 401);
  assert.equal((await request("Bearer errado", "PATCH")).status, 403);
  assert.equal(ler.mock.callCount(), 0); assert.equal(gravar.mock.callCount(), 0);
});

test("encaminha leitura e somente as alterações recebidas, com envelope correto", async t => {
  const tabela = { tipo: "confirmacoes" as const, colunas: [], linhas: [] };
  const ler = t.mock.method(deps, "listarCronsAdmin", async () => tabela);
  assert.deepEqual(await request("Bearer test-token"), { status: 200, body: { sucesso: true, dados: tabela } });
  assert.equal(ler.mock.calls[0]?.arguments[0], "confirmacoes");
  const alteracoes = [{ id: "11111111-1111-1111-1111-111111111111", campos: { ativo: false } }];
  const gravar = t.mock.method(deps, "salvarCronsAdmin", async () => ({ salvas: [alteracoes[0]!.id], erros: [] }));
  const response = await request("Bearer test-token", "PATCH", "confirmacoes", { alteracoes });
  assert.equal(response.status, 200);
  assert.strictEqual(gravar.mock.calls[0]?.arguments[1], alteracoes);
});
test("categoria inválida é rejeitada antes de acessar dados", async t => {
  const ler = t.mock.method(deps, "listarCronsAdmin", async () => { throw new Error("não deve chamar"); });
  assert.equal((await request("Bearer test-token", "GET", "inexistente")).status, 400);
  assert.equal(ler.mock.callCount(), 0);
});
