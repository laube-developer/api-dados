import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { AsyncLocalStorage } from "node:async_hooks";
import ts from "typescript";

// Transporte e relógio simulados: nenhuma credencial, servidor ou rede real.
function preparar(responder) {
    let agora = 0;
    const chamadas = [];
    let invalidacoes = 0;
    const exports = {};
    const fonte = readFileSync(new URL("../src/database/notion.ts", import.meta.url), "utf8");
    const codigo = ts.transpileModule(fonte, { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    } }).outputText;
    runInNewContext(codigo, {
        exports, process: { env: { NOTION_API_URL: "https://notion.invalid/v1" } },
        console: { error() {}, warn() {} },
        Date: class extends Date { static now() { return agora; } },
        setTimeout(fn, ms) { agora += ms; queueMicrotask(fn); },
        async fetch(url, init) {
            chamadas.push({ url, init, instante: agora });
            return responder(chamadas.length, url, init);
        },
        require(nome) {
            if (nome === "./estoque/cacheRelatorio") return { invalidarLeiturasRelatorio: async () => { invalidacoes++; } };
            if (nome === "node:async_hooks") return { AsyncLocalStorage };
            if (nome === "./redisCache.js") return { comCache: () => { throw new Error("Cache inesperado"); } };
            throw new Error(`Dependência inesperada: ${nome}`);
        },
    });
    return { chamar: exports.chamarNotionAPI, chamadas, invalidacoes: () => invalidacoes };
}
const sucesso = () => Response.json({ id: "ok" });
const limitado = (segundos = "2") => Response.json({ code: "rate_limited" }, {
    status: 429, headers: { "Retry-After": segundos },
});

test("consultas concorrentes respeitam intervalo global", async () => {
    const h = preparar(sucesso);
    await Promise.all(Array.from({ length: 10 }, (_, i) => h.chamar(`pages/${i}`)));
    assert.equal(h.chamadas.length, 10);
    for (let i = 1; i < 10; i++) assert.ok(h.chamadas[i].instante - h.chamadas[i - 1].instante >= 350);
});

test("429 pausa inclusive outras chamadas pelo Retry-After completo", async () => {
    const h = preparar(n => n === 1 ? limitado("75") : sucesso());
    await Promise.all([h.chamar("pages/a"), h.chamar("pages/b")]);
    assert.equal(h.chamadas.length, 3);
    assert.ok(h.chamadas[1].instante >= 75_000);
    assert.ok(h.chamadas[2].instante >= 75_350);
});

test("429 informado pelo usuário respeita retry_after no corpo sem cabeçalho", async () => {
    const h = preparar(n => n === 1 ? Response.json({
        object: "error", status: 429, code: "rate_limited",
        message: "You have been rate limited. Please try again later.",
        additional_data: { rate_limit_reason: "public_api_request_rate_limit", retry_after: "15" },
    }, { status: 429 }) : sucesso());
    await Promise.all([h.chamar("pages/a"), h.chamar("pages/b")]);
    assert.equal(h.chamadas.length, 3);
    assert.ok(h.chamadas[1].instante >= 15_000);
    assert.ok(h.chamadas[2].instante >= 15_350);
});

test("esgotar tentativas preserva erro e libera fila após cooldown", async () => {
    const h = preparar(n => n <= 5 ? limitado() : sucesso());
    const resultados = await Promise.allSettled([h.chamar("pages/a"), h.chamar("pages/b")]);
    assert.equal(resultados[0].status, "rejected");
    assert.match(resultados[0].reason.message, /\[429\]/);
    assert.equal(resultados[1].status, "fulfilled");
    assert.equal(h.chamadas.length, 6);
    assert.ok(h.chamadas[5].instante - h.chamadas[4].instante >= 2000);
});

test("sem Retry-After usa espera crescente", async () => {
    const h = preparar(n => n < 3 ? Response.json({}, { status: 429 }) : sucesso());
    await h.chamar("pages/a");
    assert.ok(h.chamadas[1].instante >= 1000);
    assert.ok(h.chamadas[2].instante - h.chamadas[1].instante >= 2000);
});

test("não repete bloqueio permanente, erro comum ou escrita com resultado incerto", async () => {
    for (const [status, corpo] of [
        [429, { additional_data: { rate_limit_reason: "public_api_request_blocked" } }],
        [400, {}], [500, {}], [529, {}],
    ]) {
        const h = preparar(() => Response.json(corpo, { status }));
        await assert.rejects(h.chamar("pages", "POST", { properties: {} }));
        assert.equal(h.chamadas.length, 1);
    }
});

test("consulta POST pode repetir sobrecarga; escrita rejeitada por 429 também", async () => {
    for (const [endpoint, status] of [["databases/db/query", 529], ["pages", 429]]) {
        const h = preparar(n => n === 1 ? Response.json({}, { status }) : sucesso());
        await h.chamar(endpoint, "POST", {});
        assert.equal(h.chamadas.length, 2);
    }
});

test("falha de rede não bloqueia fila nem repete escrita; permitir404 preservado", async () => {
    const h = preparar(n => { if (n === 1) throw new Error("rede"); return new Response(null, { status: 404 }); });
    const resultados = await Promise.allSettled([
        h.chamar("pages", "POST", {}), h.chamar("pages/ausente", "GET", undefined, { permitir404: true }),
    ]);
    assert.equal(resultados[0].status, "rejected");
    assert.equal(resultados[1].value, null);
    assert.equal(h.chamadas.length, 2);
});

test("leituras não invalidam cache; escritas invalidam antes/depois mesmo com falha", async () => {
    const h = preparar(sucesso);
    await h.chamar("pages/a");
    await h.chamar("databases/db/query", "POST", {});
    assert.equal(h.invalidacoes(), 0);
    await h.chamar("pages/a", "PATCH", {});
    assert.equal(h.invalidacoes(), 2);
    const erro = preparar(() => { throw new Error("rede"); });
    await assert.rejects(erro.chamar("pages", "POST", {}));
    assert.equal(erro.invalidacoes(), 2);
});
