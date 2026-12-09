import { beforeEach, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { buscarTableConfirmacoesIndependentes } from "../../src/database/config/cron/buscarTableConfirmacoesIndependentes";
const env = { ...process.env };
const texto = (content: string) => ({ rich_text: [{ text: { content } }] });
beforeEach(t => {
  process.env.NOTION_CONFIRMACOES_INDEPENDENTES_DATABASE_ID = "tabela";
  process.env.NOTION_API_URL = "https://example.invalid/v1";
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Transporte externo proibido"); });
});
afterEach(() => {
  for (const key of ["NOTION_CONFIRMACOES_INDEPENDENTES_DATABASE_ID", "NOTION_API_URL"]) {
    if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key];
  }
});
test("lê colunas, relação de integração, callback opcional e páginas sem cache", async t => {
  let query = 0;
  t.mock.method(globalThis, "fetch", async (url: any, init?: RequestInit) => {
    if (String(url).endsWith("pages/integracao")) return Response.json({ properties: { nome: { type: "title", title: [{ text: { content: "AmigoApp" } }] } } });
    assert.equal(String(url), "https://example.invalid/v1/databases/tabela/query");
    assert.equal(init?.method, "POST"); query++;
    return Response.json({ results: [{ id: "row", properties: {
      name: texto("Sete dias"), clinica: { relation: [{ id: "clinica" }] }, integracao: { relation: [{ id: "integracao" }] },
      cron: texto("0 8 * * *"), tipo_antecedencia: { select: { name: "dias_antecedencia" } }, antecedencia: { number: 7 },
      tipo_dia: texto("corrido"), unidades: texto("10"), medicos: { multi_select: [{ name: "20" }] }, ativo: { checkbox: query === 1 },
      webhook: { url: "https://example.invalid/envio" }, onCOnfirmarWebhook: query === 1 ? texto("https://example.invalid/confirmar") : undefined,
    } }], has_more: false });
  });
  const [row] = await buscarTableConfirmacoesIndependentes();
  assert.deepEqual(row, { id: "row", name: "Sete dias", clinicaId: "clinica", integracao: "AmigoApp", cron: "0 8 * * *", tipo_antecedencia: "dias_antecedencia", antecedencia: 7, tipo_dia: "corrido", unidades: "10", medicos: "20", ativo: true, webhook: "https://example.invalid/envio", onConfirmarWebhook: "https://example.invalid/confirmar" });
  const [atualizado] = await buscarTableConfirmacoesIndependentes();
  assert.equal(atualizado?.ativo, false); assert.equal(atualizado?.onConfirmarWebhook, "");
});
test("pagina a tabela e não habilita linha sem checkbox", async t => {
  let count = 0;
  t.mock.method(globalThis, "fetch", async () => Response.json(++count === 1
    ? { results: [{ id: "a", properties: {} }], has_more: true, next_cursor: "cursor" }
    : { results: [{ id: "b", archived: true }], has_more: false }));
  const rows = await buscarTableConfirmacoesIndependentes();
  assert.equal(count, 2); assert.equal(rows.length, 1); assert.equal(rows[0]?.ativo, false);
});
