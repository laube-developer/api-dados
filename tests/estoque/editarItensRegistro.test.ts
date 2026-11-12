import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { carregarItensRegistro, editarItensRegistro } from '../../src/database/estoque/editarItensRegistro';
import { removerRegistro } from '../../src/database/estoque/removerRegistro';
import { dependenciasEstoque } from '../../src/database/estoque/deps';
import { transacaoConfig } from '../../src/database/estoque/transacao';
const deps = { ...dependenciasEstoque }, config = { ...transacaoConfig };
const fetchOriginal = globalThis.fetch;
const uuid = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const id = uuid(1), material = uuid(2), lote = uuid(3), linha = uuid(4), saldo = uuid(5), compra = uuid(6), kit = uuid(7);
const rel = (id: string) => ({ relation: [{ id }] });
let paginas: Map<string, any>, banco: string, seq = 0, escritas: string[], falhar: (id: string, body: any) => boolean;
function pagina(id: string, tabela: string, properties = {}) { return { id, parent: { database_id: `${banco}-${tabela}` }, archived: false, properties }; }
function filtrar(p: any, f: any): boolean {
    if (!f) return true;
    if (f.or) return f.or.some((i: any) => filtrar(p, i));
    if (f.and) return f.and.every((i: any) => filtrar(p, i));
    return p.properties[f.property]?.relation?.some((r: any) => r.id.replaceAll('-', '') === f.relation.contains.replaceAll('-', '')) ?? false;
}
beforeEach(() => {
    globalThis.fetch = async () => { throw Error('Rede bloqueada no teste'); };
    banco = `base-${++seq}`; escritas = []; falhar = () => false;
    paginas = new Map([
        [id, pagina(id, 'registros')],
        [material, pagina(material, 'materiais')],
        [compra, pagina(compra, 'compras', { data_hora: { date: { start: '2026-10-01' } } })],
        [lote, pagina(lote, 'itens_compra', { material: rel(material), compra: rel(compra), quantidade: { number: 20 }, custo: { number: 100 } })],
        [linha, pagina(linha, 'materiais_registro', { registro: rel(id), material: rel(material), item_compra: rel(lote), quantidade: { number: 5 }, custo: { number: 25 } })],
        [saldo, pagina(saldo, 'estoque', { material: rel(material), quantidade: { number: 15 } })],
        [kit, pagina(kit, 'kits_registro', { registro: rel(id), quantidade: { number: 1 } })],
    ]);
    dependenciasEstoque.buscarTabelasBanco = async () => ['registros', 'materiais', 'compras', 'itens_compra', 'materiais_registro', 'estoque', 'kits_registro'].map(nome => ({ nome, id: `${banco}-${nome}` }));
    transacaoConfig.delaysMs = [0, 0];
    dependenciasEstoque.chamarNotionAPI = async (endpoint, method, body) => {
        if (endpoint.startsWith('databases/')) {
            const rows = [...paginas.values()].filter(p => p.parent.database_id === endpoint.split('/')[1] && !p.archived && filtrar(p, body.filter));
            const inicio = Number(body.start_cursor ?? 0), fim = inicio + 100;
            return { results: rows.slice(inicio, fim), has_more: fim < rows.length, next_cursor: fim < rows.length ? String(fim) : null };
        }
        if (method === 'POST') {
            const novoId = uuid(1000 + paginas.size);
            const nova = { id: novoId, ...body, archived: false };
            paginas.set(novoId, nova); escritas.push(novoId);
            if (falhar(novoId, body)) throw Error('Resposta perdida');
            return nova;
        }
        const pageId = endpoint.slice(6);
        const p = paginas.get(pageId) ?? [...paginas.values()].find(p => p.id.replaceAll('-', '') === pageId);
        if (method === 'GET') return p;
        escritas.push(pageId);
        if ('archived' in body) p.archived = body.archived;
        if (body.properties) Object.assign(p.properties, body.properties);
        if (falhar(pageId, body)) throw Error('Resposta perdida');
        return p;
    };
});
afterEach(() => { Object.assign(dependenciasEstoque, deps); Object.assign(transacaoConfig, config); globalThis.fetch = fetchOriginal; });
async function salvar(materiais: unknown[]) { const { versao } = await carregarItensRegistro(id); return editarItensRegistro(id, { materiais, versao }); }
const quantidade = () => paginas.get(saldo).properties.quantidade.number;
const ativos = () => [...paginas.values()].filter(p => p.parent.database_id === `${banco}-materiais_registro` && !p.archived);

test('remove último material e estorna sem apagar atendimento nem kit histórico', async () => {
    await salvar([]);
    assert.equal(quantidade(), 20); assert.equal(ativos().length, 0);
    assert.equal(paginas.get(id).archived, false); assert.equal(paginas.get(kit).archived, false);
});
test('reduz e aumenta quantidade mantendo lote e recalculando custo', async () => {
    await salvar([{ id: linha, material, quantidade: 2 }]);
    assert.equal(quantidade(), 18); assert.equal(paginas.get(linha).properties.custo.number, 10);
    await salvar([{ id: linha, material, quantidade: 7 }]);
    assert.equal(quantidade(), 13); assert.equal(paginas.get(linha).properties.custo.number, 35);
    assert.equal(paginas.get(linha).properties.item_compra.relation[0].id, lote);
});
test('adiciona múltiplas linhas sem reutilizar disponibilidade do lote', async () => {
    await salvar([{ id: linha, material, quantidade: 5 }, { material, quantidade: 3 }, { material, quantidade: 4 }]);
    assert.equal(quantidade(), 8); assert.equal(ativos().length, 3);
    assert.equal(ativos().reduce((s, p) => s + p.properties.quantidade.number, 0), 12);
});
test('troca material estornando lote original e alocando o novo', async () => {
    const m2 = uuid(8), l2 = uuid(9), s2 = uuid(10);
    paginas.set(m2, pagina(m2, 'materiais'));
    paginas.set(l2, pagina(l2, 'itens_compra', { material: rel(m2), compra: rel(compra), quantidade: { number: 10 }, custo: { number: 20 } }));
    paginas.set(s2, pagina(s2, 'estoque', { material: rel(m2), quantidade: { number: 10 } }));
    await salvar([{ id: linha, material: m2, quantidade: 3 }]);
    assert.equal(quantidade(), 20); assert.equal(paginas.get(s2).properties.quantidade.number, 7);
    assert.equal(paginas.get(linha).archived, true);
    assert.equal(ativos()[0].properties.item_compra.relation[0].id, l2);
});
test('rejeita saldo insuficiente, item estranho e duplicação sem escrita', async () => {
    await assert.rejects(salvar([{ id: linha, material, quantidade: 21 }]), /Saldo insuficiente/);
    await assert.rejects(salvar([{ id: uuid(99), material, quantidade: 1 }]), /pertence/);
    await assert.rejects(salvar([{ id: linha, material, quantidade: 1 }, { id: linha, material, quantidade: 1 }]), /duplicado/);
    assert.equal(escritas.length, 0);
});
test('estoque geral suficiente não permite ultrapassar saldo do lote original', async () => {
    paginas.get(saldo).properties.quantidade.number = 100;
    await assert.rejects(salvar([{ id: linha, material, quantidade: 21 }]), /lote/);
    assert.equal(escritas.length, 0);
});
test('versão antiga bloqueia repetição e sobrescrita por outro editor', async () => {
    const { versao } = await carregarItensRegistro(id);
    await editarItensRegistro(id, { versao, materiais: [] });
    await assert.rejects(editarItensRegistro(id, { versao, materiais: [] }), /alterados/);
    assert.equal(quantidade(), 20);
});
test('recusa registro de outra clínica antes de gravar', async () => {
    paginas.get(id).parent.database_id = 'outra-clinica';
    await assert.rejects(salvar([]), /nesta clínica/); assert.equal(escritas.length, 0);
});
test('falha após PATCH restaura saldo e linha inclusive chamada que perdeu resposta', async () => {
    falhar = (id, body) => id === linha && body.archived === true;
    await assert.rejects(salvar([]), /revertidas/);
    assert.equal(quantidade(), 15); assert.equal(paginas.get(linha).archived, false);
});
test('POST com resposta perdida sinaliza revisão e bloqueia novo envio', async () => {
    falhar = (_id, body) => !!body.parent;
    await assert.rejects(salvar([{ id: linha, material, quantidade: 5 }, { material, quantidade: 1 }]), /revisão/);
    const antes = escritas.length;
    await assert.rejects(salvar([]), /pendente/); assert.equal(escritas.length, antes);
});
test('carrega todas as páginas para remover todos os consumos', async () => {
    for (let i = 0; i < 110; i++) paginas.set(uuid(100 + i), pagina(uuid(100 + i), 'materiais_registro', { registro: rel(id), material: rel(material), quantidade: { number: 1 } }));
    await salvar([]); assert.equal(ativos().length, 0); assert.equal(quantidade(), 130);
});

test('edição e remoção simultâneas estornam apenas o consumo restante', async () => {
    const { versao } = await carregarItensRegistro(id);
    await Promise.all([editarItensRegistro(id, { versao, materiais: [{ id: linha, material, quantidade: 2 }] }), removerRegistro(id)]);
    assert.equal(quantidade(), 20); assert.equal(paginas.get(id).archived, true);
});
test('pendência na edição também impede exclusão do atendimento', async () => {
    falhar = (_id, body) => !!body.parent;
    await assert.rejects(salvar([{ material, quantidade: 1 }]), /revisão/);
    await assert.rejects(removerRegistro(id), /pendente/);
    assert.equal(paginas.get(id).archived, false);
});
