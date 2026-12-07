import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { consultarConsumoMedico } from "../../src/database/estoque/relatorioConsumoMedico";
import { cacheRelatorio } from "../../src/database/estoque/cacheRelatorio";
import { dependenciasEstoque } from "../../src/database/estoque/deps";
import { runWithEstoqueTenant } from "../../src/database/config/estoque/estoqueTenant";
import { CONFIG_ESTOQUE_TESTE } from "../helpers/http";

const medico = "00000000-0000-0000-0000-000000000001";
const originais = { ...dependenciasEstoque };
const cacheOriginal = { ...cacheRelatorio };
let versao: string, agora: number;
let tabelas: Record<string, any[]>;
let calls: { endpoint: string; body: any }[];
let salvo: Map<string, { dados: any; expira: number }>;
let falha: string, cursorInvalido: boolean;
const rel = (id: string) => ({ relation: [{ id }] });
const texto = (s: string) => ({ title: [{ text: { content: s } }] });
const pagina = (tabela: string, id: string, properties: any) => ({ id, parent: { database_id: `db-${tabela}` }, properties });
const tenant = { ...CONFIG_ESTOQUE_TESTE, pacientes_database_id: "db-pacientes" };
const executar = (mes = 10, cfg = tenant) => runWithEstoqueTenant(cfg, () => consultarConsumoMedico(medico, 2026, mes));

beforeEach(() => {
    versao = "v1"; agora = 0; calls = []; falha = ""; cursorInvalido = false; salvo = new Map();
    tabelas = { registros: [], materiais_registro: [], kits_registro: [], pacientes: [], tipos_procedimentos: [], materiais: [], kits: [], itens_compra: [], compras: [] };
    Object.assign(cacheRelatorio, {
        versao: async () => versao,
        ler: async (chave: string) => {
            const entrada = salvo.get(chave);
            if (!entrada || entrada.expira <= agora) { salvo.delete(chave); return null; }
            return structuredClone(entrada.dados);
        },
        salvar: async (chave: string, dados: any, ttl: number) => { salvo.set(chave, { dados: structuredClone(dados), expira: agora + ttl }); },
        reservar: async (chave: string, dados: any, ttl: number) => {
            if (await cacheRelatorio.ler(chave)) return false;
            // Simula SET NX atômico mesmo quando chamadas chegam simultaneamente.
            if (salvo.has(chave)) return false;
            salvo.set(chave, { dados, expira: agora + ttl }); return true;
        },
        finalizar: async (chave: string, token: string, dados: any, ttl: number) => {
            if (salvo.get(chave)?.dados.token === token) await cacheRelatorio.salvar(chave, dados, ttl);
        },
    });
    dependenciasEstoque.buscarTabelasBanco = async () => Object.keys(tabelas).map(nome => ({ nome, id: `db-${nome}` }));
    dependenciasEstoque.chamarNotionAPI = async (endpoint, method, body) => {
        calls.push({ endpoint, body });
        if (endpoint.includes(falha) && falha) throw Error("segredo do backend");
        if (endpoint.startsWith("pages/")) {
            assert.equal(method, "GET");
            const id = endpoint.slice(6);
            const page = Object.values(tabelas).flat().find(p => p.id === id);
            assert.ok(page, `Página inexistente no mock: ${id}`);
            return structuredClone(page);
        }
        assert.equal(method, "POST");
        const tabela = endpoint.split("/")[1]!.slice(3);
        let itens = tabelas[tabela]!;
        if (tabela === "registros") {
            assert.ok(body.filter.and.some((f: any) => f.property === "medico" && f.relation.contains === medico));
            const mes = body.filter.and.find((f: any) => f.date?.on_or_after).date.on_or_after.slice(5, 7);
            itens = itens.filter(p => p.properties.data_hora.date.start.slice(5, 7) === mes);
        }
        if (tabela.endsWith("_registro")) {
            const ids = (body.filter.or ?? [body.filter]).map((f: any) => f.relation.contains);
            assert.ok(ids.length <= 20);
            itens = itens.filter(p => ids.includes(p.properties.registro.relation[0].id));
        }
        const inicio = Number(body.start_cursor ?? 0), fim = inicio + body.page_size;
        return { results: structuredClone(itens.slice(inicio, fim)), has_more: fim < itens.length, next_cursor: cursorInvalido ? null : String(fim) };
    };
});
afterEach(() => { Object.assign(dependenciasEstoque, originais); Object.assign(cacheRelatorio, cacheOriginal); });

function montar(n = 25, mes = 10) {
    for (let i = 0; i < n; i++) {
        const id = `r${mes}-${i}`;
        tabelas.registros!.push(pagina("registros", id, { medico: rel(medico), paciente: rel(`p${i}`), procedimento: rel("tipo"), data_hora: { date: { start: `2026-${mes}-15T12:00:00-03:00` } } }));
        tabelas.materiais_registro!.push(pagina("materiais_registro", `linha${mes}-${i}`, {
            registro: rel(id), material: rel(`m${i % 20}`), item_compra: rel(`lote${i % 2}`), quantidade: { number: 2 }, custo: { number: 7.5 },
        }));
        if (!tabelas.pacientes!.some(p => p.id === `p${i}`)) tabelas.pacientes!.push(pagina("pacientes", `p${i}`, { nome: texto(`Paciente ${i}`), cpf: { rich_text: [{ text: { content: "não deve ir ao cache" } }] } }));
    }
    tabelas.tipos_procedimentos = [pagina("tipos_procedimentos", "tipo", { nome: texto("Procedimento") })];
    tabelas.materiais = Array.from({ length: 20 }, (_, i) => pagina("materiais", `m${i}`, { nome: texto(`Material ${i}`) }));
    tabelas.itens_compra = [0, 1].map(i => pagina("itens_compra", `lote${i}`, { compra: rel("compra"), quantidade: { number: 10 }, custo: { number: 40 } }));
    tabelas.compras = [pagina("compras", "compra", { data_hora: { date: { start: "2025-01-01T10:00:00-03:00" } } })];
}

async function concluir(mes = 10, cfg = tenant) {
    for (let i = 0; i < 100; i++) {
        const r = await executar(mes, cfg);
        if (r.status !== "processando") return r;
        await new Promise(resolve => setImmediate(resolve));
    }
    assert.fail("Geração não terminou");
}

test("coleta filtrada reduz 54 chamadas a 35; cache elimina repetição e reutiliza dados em outro mês", async () => {
    montar(); montar(25, 11);
    assert.equal((await executar()).status, "processando");
    const r = await concluir();
    assert.equal(r.status, "pronto");
    if (r.status !== "pronto") return;
    assert.equal(r.dados.registros.length, 25);
    assert.equal(r.dados.materiais.length, 25);
    assert.equal(r.dados.materiais[0]!.custo, 7.5);
    assert.equal(r.dados.referencias["compras:compra"]!.data_hora, "2025-01-01T10:00:00-03:00", "lote pode vir de ano anterior");
    assert.equal("cpf" in r.dados.referencias["pacientes:p0"]!, false);
    assert.equal(calls.length, 35);
    assert.equal(calls.filter(c => c.endpoint.includes("db-materiais/")).length, 1);
    await concluir();
    assert.equal(calls.length, 35);
    await concluir(11);
    assert.equal(calls.length, 40, "outro mês repete apenas registros e linhas filtradas");
});

test("10 solicitações simultâneas compartilham uma geração", async () => {
    montar();
    const respostas = await Promise.all(Array.from({ length: 10 }, () => executar()));
    assert.ok(respostas.every(r => r.status === "processando"));
    assert.equal((await concluir()).status, "pronto");
    assert.equal(calls.length, 35);
});

test("cache não mistura clínicas e mudança de versão invalida resultados e referências", async () => {
    montar(); await concluir();
    const antes = calls.length;
    await concluir(10, { ...tenant, dominio: "outra.teste.com.br" });
    assert.equal(calls.length, antes * 2);
    versao = "v2";
    await concluir();
    assert.equal(calls.length, antes * 3);
    agora += 181;
    await concluir();
    assert.equal(calls.length, antes * 4, "TTL contempla alterações externas ao app");
});

test("catálogo grande para após duas páginas; pacientes e compras nunca são varridos", async () => {
    montar(3);
    tabelas.materiais = Array.from({ length: 260 }, (_, i) => pagina("materiais", `m${i}`, { nome: texto(`M${i}`) }));
    tabelas.materiais_registro!.forEach((p, i) => { p.properties.material = rel(`m${250 + i}`); });
    const r = await concluir(); assert.equal(r.status, "pronto");
    assert.equal(calls.filter(c => c.endpoint.includes("db-materiais/")).length, 2);
    assert.equal(calls.filter(c => /^pages\/m25/.test(c.endpoint)).length, 3);
    assert.ok(!calls.some(c => /databases\/db-(pacientes|compras|itens_compra)\//.test(c.endpoint)));
});

test("mês vazio faz uma consulta; fevereiro bissexto e limite de ano preservados", async () => {
    assert.equal((await concluir()).status, "pronto");
    assert.equal(calls.length, 1);
    await runWithEstoqueTenant(tenant, () => consultarConsumoMedico(medico, 2024, 2));
    await new Promise(resolve => setImmediate(resolve));
    const filtro = calls[1]!.body.filter;
    assert.equal(filtro.and.find((f: any) => f.date?.on_or_before).date.on_or_before, "2024-02-29T23:59:59.999-03:00");
});

test("falha ou vínculo de outra clínica não entrega relatório parcial nem segredo", async () => {
    montar(); falha = "pages/p0";
    let r = await concluir(); assert.equal(r.status, "erro");
    assert.doesNotMatch(JSON.stringify(r), /segredo/);
    falha = ""; agora += 11;
    tabelas.pacientes![0].parent.database_id = "outra-clinica";
    r = await concluir(); assert.equal(r.status, "erro");
});

test("paginação acima de 100 preserva registros e rejeita cursor inválido", async () => {
    montar(105);
    assert.equal((await concluir()).status, "pronto");
    assert.equal(calls.filter(c => c.endpoint.includes("db-registros/")).length, 2);
    versao = "v2"; cursorInvalido = true;
    assert.equal((await concluir()).status, "erro");
});

test("sem clínica ou com filtro inválido não acessa Notion", async () => {
    await assert.rejects(consultarConsumoMedico(medico, 2026, 10));
    await assert.rejects(runWithEstoqueTenant(tenant, () => consultarConsumoMedico("invalido", 2026, 10)));
    await assert.rejects(runWithEstoqueTenant(tenant, () => consultarConsumoMedico(medico, 2026, 13)));
    assert.equal(calls.length, 0);
});

test("consultar andamento não bloqueia na coleta nem inicia outra geração", async () => {
    const original = dependenciasEstoque.chamarNotionAPI;
    let liberar!: () => void;
    const bloqueio = new Promise<void>(resolve => { liberar = resolve; });
    dependenciasEstoque.chamarNotionAPI = async (...args) => { await bloqueio; return original(...args); };
    const inicio = await executar();
    assert.equal(inicio.status, "processando");
    for (let i = 0; i < 5; i++) assert.equal((await executar()).status, "processando");
    assert.equal(calls.length, 0);
    liberar();
    assert.equal((await concluir()).status, "pronto");
    assert.equal(calls.length, 1);
});

test("alteração durante geração impede publicação do resultado antigo", async () => {
    montar();
    const original = dependenciasEstoque.chamarNotionAPI;
    let alterou = false;
    dependenciasEstoque.chamarNotionAPI = async (...args) => {
        const r = await original(...args);
        if (!alterou) { alterou = true; versao = "v2"; }
        return r;
    };
    await executar();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(![...salvo].some(([chave, entrada]) => chave.includes('"v1"') && entrada.dados.status === "pronto"));
    assert.equal((await concluir()).status, "pronto");
});

test("limite de quatro gerações distintas é respeitado mesmo com solicitações simultâneas", async () => {
    const original = dependenciasEstoque.chamarNotionAPI;
    let liberar!: () => void;
    const bloqueio = new Promise<void>(resolve => { liberar = resolve; });
    dependenciasEstoque.chamarNotionAPI = async (...args) => { await bloqueio; return original(...args); };
    const respostas = await Promise.all([1, 2, 3, 4, 5, 6].map(mes => executar(mes)));
    assert.equal(respostas.filter(r => r.status === "processando").length, 4);
    assert.equal(respostas.filter(r => r.status === "erro").length, 2);
    liberar();
    for (let i = 0; i < respostas.length; i++) if (respostas[i]!.status === "processando") await concluir(i + 1);
});
