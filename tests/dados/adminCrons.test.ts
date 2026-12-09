import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { dependenciasAdminCrons as deps, listarCronsAdmin, salvarCronsAdmin, tipoCronAdmin } from "../../src/database/config/cron/adminCrons";
const id = "11111111-1111-1111-1111-111111111111";
const id2 = "22222222-2222-2222-2222-222222222222";
const databaseId = "3ca46144576980ae9ec4e4d6451e04ef";
const schema = { properties: {
  name: { type: "title" }, cron: { type: "rich_text" }, ativo: { type: "checkbox" },
  antecedencia: { type: "number" }, chave_segura: { type: "rich_text" },
  tipo_dia: { type: "select", select: { options: [{ name: "corrido" }] } },
} };
beforeEach(t => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Transporte externo proibido"); });
  t.mock.method(deps, "chamarNotionAPI", async (url: string) => url.startsWith("databases/") ? schema : { parent: { database_id: databaseId } });
  t.mock.method(deps, "queryNotionTodasPaginas", async () => [{ id, properties: {
    name: { type: "title", title: [{ text: { content: "Cron" } }] }, ativo: { type: "checkbox", checkbox: false },
    cron: { type: "rich_text", rich_text: [{ text: { content: "0 8 * * *" } }] },
    chave_segura: { type: "rich_text", rich_text: [{ text: { content: "SEGREDO" } }] },
  } }]);
});
test("lista inativos e só propriedades permitidas, sem credenciais", async () => {
  const tabela = await listarCronsAdmin("confirmacoes");
  assert.equal(tabela.linhas[0]?.valores.ativo, false);
  assert.equal(tabela.linhas[0]?.valores.name, "Cron");
  assert.ok(!JSON.stringify(tabela).includes("SEGREDO"));
  assert.ok(!tabela.colunas.some(c => c.chave === "chave_segura"));
});
test("grava somente os campos enviados, sem calcular diff no servidor", async t => {
  const escritas: unknown[] = [];
  t.mock.method(deps, "chamarNotionAPI", async (url: string, method?: string, body?: unknown) => {
    if (method === "PATCH") { escritas.push({ url, body }); return {}; }
    return url.startsWith("databases/") ? schema : { parent: { database_id: databaseId } };
  });
  const result = await salvarCronsAdmin("confirmacoes", [{ id, campos: { cron: "0 9 * * *", ativo: false } }]);
  assert.deepEqual(result, { salvas: [id], erros: [] });
  assert.deepEqual(escritas, [{ url: `pages/${id}`, body: { properties: {
    cron: { rich_text: [{ text: { content: "0 9 * * *" } }] }, ativo: { checkbox: false },
  } } }]);
});
test("rejeita linha de outra tabela sem escrever", async t => {
  let escritas = 0;
  t.mock.method(deps, "chamarNotionAPI", async (url: string, method?: string) => {
    if (method === "PATCH") escritas++;
    return url.startsWith("databases/") ? schema : { parent: { database_id: "outra-tabela" } };
  });
  await assert.rejects(salvarCronsAdmin("confirmacoes", [{ id, campos: { ativo: true } }]), /não pertence/);
  assert.equal(escritas, 0);
});
test("valida o lote inteiro antes de iniciar escritas", async t => {
  let escritas = 0;
  t.mock.method(deps, "chamarNotionAPI", async (url: string, method?: string) => {
    if (method === "PATCH") escritas++;
    return url.startsWith("databases/") ? schema : { parent: { database_id: databaseId } };
  });
  await assert.rejects(salvarCronsAdmin("confirmacoes", [{ id, campos: { ativo: true } }, { id: id2, campos: { chave_segura: "invasao" } }]), /não permitida/);
  assert.equal(escritas, 0);
});
test("retorna salvas e falhas separadas quando o Notion falha parcialmente", async t => {
  t.mock.method(deps, "chamarNotionAPI", async (url: string, method?: string) => {
    if (method === "PATCH" && url.endsWith(id2)) throw new Error("token-secreto");
    return url.startsWith("databases/") ? schema : { parent: { database_id: databaseId } };
  });
  const result = await salvarCronsAdmin("confirmacoes", [{ id, campos: { ativo: true } }, { id: id2, campos: { ativo: true } }]);
  assert.deepEqual(result.salvas, [id]); assert.equal(result.erros[0]?.id, id2);
  assert.ok(!JSON.stringify(result).includes("token-secreto"));
});
test("vazio não acessa o Notion; categorias, IDs, opções e tipos inválidos são rejeitados", async t => {
  assert.throws(() => tipoCronAdmin("__proto__"));
  for (const campos of [{ ativo: "sim" }, { antecedencia: -1 }, { tipo_dia: "inexistente" }]) {
    await assert.rejects(salvarCronsAdmin("confirmacoes", [{ id, campos }]));
  }
  await assert.rejects(salvarCronsAdmin("confirmacoes", [{ id: "../outra", campos: { ativo: true } }]));
  const mock = t.mock.method(deps, "chamarNotionAPI", async () => { throw new Error("não deve chamar"); });
  assert.deepEqual(await salvarCronsAdmin("confirmacoes", []), { salvas: [], erros: [] });
  assert.equal(mock.mock.callCount(), 0);
});

test("coluna de clínica oferece nomes e grava a relação; callback independente continua texto", async t => {
  const clinica = "33333333-3333-3333-3333-333333333333";
  const chamadas: { url: string; method: string | undefined; body: any }[] = [];
  t.mock.method(deps, "obterTabelaConfirmacoesIndependentesId", async () => databaseId);
  t.mock.method(deps, "chamarNotionAPI", async (url: string, method?: string, body?: any) => {
    chamadas.push({ url, method, body });
    if (url.startsWith("databases/")) return { properties: {
      clinica: { type: "relation", relation: { database_id: "clinicas" } }, onConfirmarWebhook: { type: "rich_text" },
    } };
    return { parent: { database_id: databaseId } };
  });
  t.mock.method(deps, "queryNotionTodasPaginas", async (idTabela: string) => idTabela === "clinicas"
    ? [{ id: clinica, properties: { nome: { type: "title", title: [{ text: { content: "Clínica A" } }] } } }]
    : [{ id, properties: { clinica: { type: "relation", relation: [{ id: clinica }] }, onConfirmarWebhook: { type: "rich_text", rich_text: [] } } }]);
  const tabela = await listarCronsAdmin("independentes");
  assert.deepEqual(tabela.colunas[0]?.opcoes, [{ valor: clinica, titulo: "Clínica A" }]);
  assert.equal(tabela.colunas[1]?.tipo, "texto");
  await salvarCronsAdmin("independentes", [{ id, campos: { clinica, onConfirmarWebhook: "https://example.invalid/hook" } }]);
  assert.deepEqual(chamadas.find(c => c.method === "PATCH")?.body, { properties: {
    clinica: { relation: [{ id: clinica }] }, onConfirmarWebhook: { rich_text: [{ text: { content: "https://example.invalid/hook" } }] },
  } });
});
