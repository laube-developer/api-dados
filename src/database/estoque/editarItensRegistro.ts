import { createHash } from "node:crypto";
import { idTabela, listar } from "./crud";
import { dependenciasEstoque } from "./deps";
import { ErroCompensacaoPendente, ErroNaoEncontrado, ErroOperacaoNaoConcluida, ErroValidacao } from "./erros";
import { alocarFifo, carregarLotesDisponiveis, custoProporcional } from "./lotes";
import { jsonParaProperties, type RegistroEstoque } from "./mapear";
import { recursoPorTabela } from "./schema";
import { executarOperacaoRegistro } from "./operacoesRegistro";
import { comRetry } from "./transacao";

type Item = { id?: string; material: string; quantidade: number };
type Escrita = { id: string; antes: Record<string, unknown>; depois: Record<string, unknown> };
const normalizar = (id: string) => id.replaceAll("-", "").toLowerCase();
function validarId(id: unknown): asserts id is string {
    if (typeof id !== "string" || !/^[a-f\d]{8}-?(?:[a-f\d]{4}-?){3}[a-f\d]{12}$/i.test(id)) throw new ErroValidacao("Identificador inválido.");
}
async function conferirPagina(tabela: string, id: string) {
    const banco = await idTabela(tabela);
    const pagina = await dependenciasEstoque.chamarNotionAPI(`pages/${id}`, "GET", undefined, { permitir404: true });
    if (!pagina || pagina.archived || pagina.in_trash || normalizar(String(pagina.parent?.database_id ?? "")) !== normalizar(banco)) {
        throw new ErroNaoEncontrado("Registro ou material não encontrado nesta clínica.");
    }
}
function versao(itens: RegistroEstoque[]) {
    return createHash("sha256").update(JSON.stringify(itens.map(i => [i.id, i.material, i.quantidade, i.item_compra, i.custo]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))))).digest("hex");
}
export async function carregarItensRegistro(id: string) {
    validarId(id);
    await conferirPagina("registros", id);
    const itens = await listar("materiais_registro", { registro: id });
    return { itens, versao: versao(itens) };
}
function validarItens(valor: unknown): Item[] {
    if (!Array.isArray(valor)) throw new ErroValidacao("Informe os materiais do registro.");
    const ids = new Set<string>();
    return valor.map(item => {
        validarId(item?.material);
        if (item.id !== undefined) {
            validarId(item.id);
            if (ids.has(normalizar(item.id))) throw new ErroValidacao("Item duplicado.");
            ids.add(normalizar(item.id));
        }
        if (!Number.isSafeInteger(item.quantidade) || item.quantidade <= 0) throw new ErroValidacao("Informe quantidades inteiras maiores que zero.");
        return { id: item.id, material: normalizar(item.material), quantidade: item.quantidade };
    });
}
const properties = (tabela: string, dados: Record<string, unknown>) => jsonParaProperties(recursoPorTabela(tabela), dados, "alterar");

async function preparar(id: string, antigos: RegistroEstoque[], novos: Item[]) {
    const anteriores = new Map(antigos.map(i => [normalizar(i.id), i]));
    for (const novo of novos) {
        if (novo.id && !anteriores.has(normalizar(novo.id))) throw new ErroValidacao("Item não pertence ao registro.");
    }
    for (const antigo of antigos) {
        if (normalizar(String(antigo.registro)) !== normalizar(id) || !Number.isSafeInteger(antigo.quantidade) || Number(antigo.quantidade) < 0) throw new ErroValidacao("Consumo anterior inconsistente.");
    }
    const materiais = new Set([...antigos.map(i => normalizar(String(i.material))), ...novos.map(i => i.material)]);
    const escritas: Escrita[] = [];
    const criacoes: Record<string, unknown>[] = [];
    const mantidos = new Set<string>();
    for (const material of materiais) {
        await conferirPagina("materiais", material);
        const antes = antigos.filter(i => normalizar(String(i.material)) === material);
        const depois = novos.filter(i => i.material === material);
        const delta = antes.reduce((s, i) => s + Number(i.quantidade), 0) - depois.reduce((s, i) => s + i.quantidade, 0);
        const saldos = await listar("estoque", { material });
        const saldo = saldos[0];
        const quantidade = Number(saldo?.quantidade) + delta;
        if (saldos.length !== 1 || !Number.isSafeInteger(saldo?.quantidade) || Number(saldo?.quantidade) < 0 || !Number.isSafeInteger(quantidade) || quantidade < 0) throw new ErroValidacao("Saldo insuficiente ou inconsistente para alterar os materiais.");
        if (delta) escritas.push({ id: saldo!.id, antes: { properties: properties("estoque", { quantidade: saldo!.quantidade }) }, depois: { properties: properties("estoque", { quantidade }) } });
        const lotes = await carregarLotesDisponiveis(material);
        // Libera virtualmente o consumo anterior antes de reservar a composição final.
        for (const lote of lotes) lote.restante += antes.filter(i => normalizar(String(i.item_compra ?? "")) === normalizar(lote.id)).reduce((s, i) => s + Number(i.quantidade), 0);
        for (const novo of depois.filter(i => i.id && normalizar(String(anteriores.get(normalizar(i.id))?.material)) === material)) {
            const antigo = anteriores.get(normalizar(novo.id!))!;
            const lote = lotes.find(l => normalizar(l.id) === normalizar(String(antigo.item_compra ?? "")));
            if (antigo.item_compra && (!lote || lote.restante < novo.quantidade)) throw new ErroValidacao("Saldo insuficiente no lote do item. Reduza a quantidade ou adicione outra linha para utilizar os demais lotes.");
            if (lote) lote.restante -= novo.quantidade;
            mantidos.add(normalizar(antigo.id));
            if (novo.quantidade !== antigo.quantidade) escritas.push({ id: antigo.id,
                antes: { properties: properties("materiais_registro", { quantidade: antigo.quantidade, custo: antigo.custo ?? 0 }) },
                depois: { properties: properties("materiais_registro", { quantidade: novo.quantidade, custo: lote ? custoProporcional(lote.custo, lote.quantidade, novo.quantidade) : 0 }) } });
        }
        for (const novo of depois.filter(i => !i.id || normalizar(String(anteriores.get(normalizar(i.id))?.material)) !== material)) {
            for (const fatia of alocarFifo(lotes, novo.quantidade)) {
                criacoes.push({ registro: id, material, quantidade: fatia.quantidade, custo: fatia.custo, ...(fatia.item_compra ? { item_compra: fatia.item_compra } : {}) });
                const lote = lotes.find(l => l.id === fatia.item_compra);
                if (lote) lote.restante -= fatia.quantidade;
            }
        }
    }
    for (const antigo of antigos) if (!mantidos.has(normalizar(antigo.id))) escritas.push({ id: antigo.id, antes: { archived: false }, depois: { archived: true } });
    return { escritas, criacoes };
}

async function executar(id: string, body: Record<string, unknown>) {
    const novos = validarItens(body.materiais);
    const atual = await carregarItensRegistro(id);
    if (typeof body.versao !== "string" || body.versao !== atual.versao) throw new ErroValidacao("Os itens foram alterados. Feche e reabra o registro antes de editar novamente.");
    const { escritas, criacoes } = await preparar(id, atual.itens, novos);
    const tentadas: Escrita[] = [];
    let criacaoIncerta = false;
    try {
        for (const escrita of escritas) {
            tentadas.push(escrita);
            await comRetry(() => dependenciasEstoque.chamarNotionAPI(`pages/${escrita.id}`, "PATCH", escrita.depois));
        }
        const banco = criacoes.length ? await idTabela("materiais_registro") : "";
        for (const dados of criacoes) {
            // POST não pode ser repetido: resposta perdida pode ter criado uma linha.
            criacaoIncerta = true;
            const criada = await dependenciasEstoque.chamarNotionAPI("pages", "POST", { parent: { database_id: banco }, properties: jsonParaProperties(recursoPorTabela("materiais_registro"), dados, "criar") });
            if (!criada?.id) throw new Error("Criação sem identificador.");
            tentadas.push({ id: criada.id, antes: { archived: true }, depois: {} });
            criacaoIncerta = false;
        }
        return { id, alterado: true };
    } catch {
        let falhou = criacaoIncerta;
        for (const escrita of tentadas.reverse()) {
            try { await comRetry(() => dependenciasEstoque.chamarNotionAPI(`pages/${escrita.id}`, "PATCH", escrita.antes)); }
            catch { falhou = true; }
        }
        if (falhou) {
            throw new ErroCompensacaoPendente([{ tabela: "registros", id }], "A edição precisa de revisão do estoque antes de tentar novamente.");
        }
        throw new ErroOperacaoNaoConcluida("Não foi possível salvar. As alterações foram revertidas.");
    }
}
export async function editarItensRegistro(id: string, body: Record<string, unknown>) {
    validarId(id);
    const banco = await idTabela("registros");
    return executarOperacaoRegistro(banco, id, () => executar(id, body));
}
