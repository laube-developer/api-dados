import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { randomUUID } from "node:crypto";
import ts from "typescript";

function preparar() {
    let agora = 0, cliente = null;
    const exports = {};
    const source = readFileSync(new URL("../../src/database/estoque/cacheRelatorio.ts", import.meta.url), "utf8");
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    runInNewContext(code, { exports, Date: class extends Date { static now() { return agora; } }, require(nome) {
        if (nome === "node:crypto") return { randomUUID };
        if (nome === "../redisCache") return { obterCliente: async () => cliente };
        throw new Error(`Dependência não simulada: ${nome}`);
    } });
    return { ...exports, avancar: ms => { agora += ms; }, usarRedis: valor => { cliente = valor; } };
}

test("fallback sem Redis respeita TTL e reserva única; conclusão antiga não sobrescreve nova", async () => {
    const h = preparar(), c = h.cacheRelatorio;
    assert.deepEqual(await Promise.all([c.reservar("job", { token: "a" }, 10), c.reservar("job", { token: "b" }, 10)]), [true, false]);
    await c.finalizar("job", "errado", { status: "pronto" }, 10);
    assert.equal((await c.ler("job")).token, "a");
    h.avancar(10_001);
    assert.equal(await c.reservar("job", { token: "b" }, 10), true);
    await c.finalizar("job", "a", { status: "pronto" }, 10);
    assert.equal((await c.ler("job")).token, "b");
    await c.finalizar("job", "b", { status: "pronto" }, 3);
    assert.equal((await c.ler("job")).status, "pronto");
    h.avancar(3001);
    assert.equal(await c.ler("job"), null);
});

test("limite de memória não remove geração ativa", async () => {
    const { cacheRelatorio: c } = preparar();
    await c.reservar("job", { token: "a" }, 300);
    for (let i = 0; i < 2005; i++) await c.salvar(`referencia:${i}`, { id: i }, 180);
    assert.equal((await c.ler("job")).token, "a");
    assert.equal(await c.ler("referencia:0"), null);
});

test("invalidação muda versão e limpa fallback; recuperação do Redis publica versão pendente", async () => {
    const h = preparar(), c = h.cacheRelatorio;
    const v1 = await c.versao();
    await c.salvar("dado", { nome: "antigo" }, 180);
    await h.invalidarLeiturasRelatorio();
    assert.notEqual(await c.versao(), v1);
    assert.equal(await c.ler("dado"), null);
    let versao = "redis-antigo";
    h.usarRedis({
        async set(_chave, valor, opcoes) { if (!opcoes?.NX) versao = valor; },
        async get() { return versao; },
    });
    assert.notEqual(await c.versao(), "redis-antigo");
});

test("Redis recebe reserva NX com TTL e finalização condicional por token", async () => {
    const h = preparar(), chamadas = [];
    h.usarRedis({
        async set(...args) { chamadas.push(args); return "OK"; },
        async eval(script, options) { chamadas.push({ script, options }); },
    });
    await h.cacheRelatorio.reservar("job", { token: "dono" }, 310);
    assert.equal(chamadas[0][2].NX, true);
    assert.equal(chamadas[0][2].EX, 310);
    await h.cacheRelatorio.finalizar("job", "dono", { status: "pronto" }, 180);
    assert.equal(chamadas[1].options.keys[0], chamadas[0][0]);
    assert.equal(chamadas[1].options.arguments[0], "dono");
    assert.equal(chamadas[1].options.arguments[2], "180");
});
