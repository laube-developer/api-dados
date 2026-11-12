import type { Router } from "express";
import { ErroValidacao } from "../../database/estoque/erros";
import type { RegistroEstoque } from "../../database/estoque/mapear";
import { servicosEstoque } from "../../database/estoque/servicos";
import { responderSucesso } from "../../utils/respostas";
import { tratar } from "./errosHttp";

function validarKits(kits: unknown): { kit: string; quantidade: number }[] {
    if (kits === undefined) {
        return [];
    }
    if (!Array.isArray(kits)) {
        throw new ErroValidacao("O campo 'kits' deve ser um array.");
    }
    return kits.map((item, indice) => {
        const kit = String((item as any)?.kit ?? "").trim();
        const quantidade = (item as any)?.quantidade;
        if (!kit) {
            throw new ErroValidacao(`O kit na posição ${indice} precisa do campo 'kit'.`);
        }
        if (typeof quantidade !== "number" || !Number.isInteger(quantidade) || quantidade < 0) {
            throw new ErroValidacao(`O kit na posição ${indice} precisa de 'quantidade' inteiro ≥ 0.`);
        }
        return { kit, quantidade };
    });
}

function validarMateriais(materiais: unknown): { material: string; quantidade: number }[] {
    if (materiais === undefined) {
        return [];
    }
    if (!Array.isArray(materiais)) {
        throw new ErroValidacao("O campo 'materiais' deve ser um array.");
    }
    return materiais.map((item, indice) => {
        const material = String((item as any)?.material ?? "").trim();
        const quantidade = (item as any)?.quantidade;
        if (!material) {
            throw new ErroValidacao(`O material na posição ${indice} precisa do campo 'material'.`);
        }
        if (typeof quantidade !== "number" || !Number.isInteger(quantidade) || quantidade < 0) {
            throw new ErroValidacao(`O material na posição ${indice} precisa de 'quantidade' inteiro ≥ 0.`);
        }
        return { material, quantidade };
    });
}

async function baixarConsumo(consumo: { material: string; quantidade: number }[]) {
    for (const item of consumo) {
        await servicosEstoque.comRetry(() => servicosEstoque.decrementarSaldo(item.material, item.quantidade));
    }
}

async function gravarMateriaisPorLote(
    registroId: string,
    consumo: { material: string; quantidade: number }[],
    criados: { tabela: string; id: string }[]
): Promise<RegistroEstoque[]> {
    const alocacoes = await servicosEstoque.alocarConsumoPorLotes(consumo);
    const linhas: RegistroEstoque[] = [];
    for (const fatia of alocacoes) {
        if (fatia.quantidade <= 0) continue;
        const dados: Record<string, unknown> = {
            registro: registroId,
            material: fatia.material,
            quantidade: fatia.quantidade,
            custo: fatia.custo,
        };
        if (fatia.item_compra) {
            dados.item_compra = fatia.item_compra;
        }
        const linha = await servicosEstoque.adicionar("materiais_registro", dados);
        criados.push({ tabela: "materiais_registro", id: String(linha.id) });
        linhas.push(linha);
    }
    return linhas;
}

async function custoDoLote(itemCompra: string, quantidade: number): Promise<number> {
    const loteId = itemCompra.trim();
    if (!loteId || quantidade <= 0) return 0;
    try {
        const lote = await servicosEstoque.buscarPorId("itens_compra", loteId);
        const qtdLote = typeof lote.quantidade === "number" ? lote.quantidade : 0;
        const custoLote = typeof lote.custo === "number" ? lote.custo : 0;
        if (qtdLote <= 0) return 0;
        return Math.round((custoLote / qtdLote) * quantidade * 100) / 100;
    } catch {
        return 0;
    }
}

async function reporConsumo(consumo: { material: string; quantidade: number }[]) {
    for (const item of [...consumo].reverse()) {
        await servicosEstoque.aplicarDeltaSaldo(item.material, item.quantidade);
    }
}

export function registrarRegistros(router: Router) {
    router.get("/registros/:id/materiais", tratar(async (req, res) => {
        const dados = await servicosEstoque.carregarItensRegistro(String(req.params.id ?? ""));
        return responderSucesso(res, dados);
    }));

    router.patch("/registros/:id/materiais", tratar(async (req, res) => {
        const dados = await servicosEstoque.editarItensRegistro(String(req.params.id ?? ""), req.body ?? {});
        return responderSucesso(res, dados);
    }));

    router.get("/registros/:id/detalhes", tratar(async (req, res) => {
        const dados = await servicosEstoque.carregarDetalhesRegistro(String(req.params.id ?? ""));
        return responderSucesso(res, dados);
    }));

    router.delete("/registros/:id", tratar(async (req, res) => {
        const resultado = await servicosEstoque.removerRegistro(String(req.params.id ?? ""));
        return responderSucesso(res, resultado);
    }));

    router.post("/registros", tratar(async (req, res) => {
        const body = req.body ?? {};
        const { kits, materiais, ...restante } = body;
        const dados = {
            nome: `registros ${String(restante.data_hora ?? "").replace("T", " ").replace(/(?:Z|[+-]\d{2}:\d{2})$/, "")}`,
            data_hora: restante.data_hora,
            procedimento: restante.procedimento,
            paciente: restante.paciente,
            medico: restante.medico,
        };
        const kitsValidos = validarKits(kits);
        const materiaisValidos = validarMateriais(materiais);

        if (kitsValidos.length === 0 && materiaisValidos.length === 0) {
            const registro = await servicosEstoque.adicionar("registros", dados);
            return responderSucesso(res, registro, 201);
        }

        const consumo = await servicosEstoque.calcularConsumo(kitsValidos, materiaisValidos);
        await servicosEstoque.garantirSaldos(consumo);

        const criados: { tabela: string; id: string }[] = [];
        const baixados: { material: string; quantidade: number }[] = [];

        const resultado = await servicosEstoque.executarComCompensacao({
            executar: async () => {
                const registro = await servicosEstoque.adicionar("registros", dados);
                criados.push({ tabela: "registros", id: String(registro.id) });
                const kitsCriados: RegistroEstoque[] = [];
                const materiaisCriados: RegistroEstoque[] = [];
                for (const kit of kitsValidos) {
                    const linha = await servicosEstoque.adicionar("kits_registro", { ...kit, registro: registro.id });
                    criados.push({ tabela: "kits_registro", id: String(linha.id) });
                    kitsCriados.push(linha);
                }
                materiaisCriados.push(
                    ...(await gravarMateriaisPorLote(String(registro.id), consumo, criados))
                );
                await baixarConsumo(consumo);
                baixados.push(...consumo);
                return { ...registro, kits: kitsCriados, materiais: materiaisCriados };
            },
            compensar: async () => {
                await reporConsumo(baixados);
                await servicosEstoque.compensarPaginas([...criados].reverse().map((c) => c.id));
            },
            pendencias: () => criados,
        });

        return responderSucesso(res, resultado, 201);
    }));

    router.post("/kits-registro", tratar(async (req, res) => {
        const dados = req.body ?? {};
        const kit = String(dados.kit ?? "").trim();
        const quantidade = dados.quantidade;
        const kits = validarKits([{ kit, quantidade }]);
        const consumo = await servicosEstoque.calcularConsumo(kits, []);
        await servicosEstoque.garantirSaldos(consumo);

        const criados: { tabela: string; id: string }[] = [];
        const baixados: { material: string; quantidade: number }[] = [];

        const resultado = await servicosEstoque.executarComCompensacao({
            executar: async () => {
                const linha = await servicosEstoque.adicionar("kits_registro", dados);
                criados.push({ tabela: "kits_registro", id: String(linha.id) });
                const registroId = String(dados.registro ?? linha.registro ?? "");
                if (registroId) {
                    await gravarMateriaisPorLote(registroId, consumo, criados);
                }
                await baixarConsumo(consumo);
                baixados.push(...consumo);
                return linha;
            },
            compensar: async () => {
                await reporConsumo(baixados);
                await servicosEstoque.compensarPaginas([...criados].reverse().map((c) => c.id));
            },
            pendencias: () => criados,
        });

        return responderSucesso(res, resultado, 201);
    }));

    router.post("/materiais-registro", tratar(async (req, res) => {
        const dados = req.body ?? {};
        const materiais = validarMateriais([{ material: dados.material, quantidade: dados.quantidade }]);
        const consumo = await servicosEstoque.calcularConsumo([], materiais);
        await servicosEstoque.garantirSaldos(consumo);

        const criados: { tabela: string; id: string }[] = [];
        const baixados: { material: string; quantidade: number }[] = [];

        const registroId = String(dados.registro ?? "").trim();
        if (!registroId) {
            throw new ErroValidacao("O campo 'registro' é obrigatório.");
        }

        const resultado = await servicosEstoque.executarComCompensacao({
            executar: async () => {
                const linhas = await gravarMateriaisPorLote(registroId, consumo, criados);
                await baixarConsumo(consumo);
                baixados.push(...consumo);
                return linhas.length === 1 ? linhas[0] : linhas;
            },
            compensar: async () => {
                await reporConsumo(baixados);
                await servicosEstoque.compensarPaginas([...criados].reverse().map((c) => c.id));
            },
            pendencias: () => criados,
        });

        return responderSucesso(res, resultado, 201);
    }));

    router.patch("/kits-registro/:id", tratar(async (req, res) => {
        const id = String(req.params.id ?? "");
        const atual = await servicosEstoque.buscarPorId("kits_registro", id);
        const patch = req.body ?? {};
        const qtdAntiga = typeof atual.quantidade === "number" ? atual.quantidade : 0;
        const qtdNova = "quantidade" in patch ? patch.quantidade : qtdAntiga;
        const kit = String(("kit" in patch ? patch.kit : atual.kit) ?? "");

        if (qtdNova === qtdAntiga && !("kit" in patch)) {
            const linha = await servicosEstoque.alterar("kits_registro", id, patch);
            return responderSucesso(res, linha);
        }

        const consumoAntigo = await servicosEstoque.calcularConsumo(
            [{ kit: String(atual.kit ?? ""), quantidade: qtdAntiga }],
            []
        );
        const consumoNovo = await servicosEstoque.calcularConsumo(
            [{ kit, quantidade: typeof qtdNova === "number" ? qtdNova : qtdAntiga }],
            []
        );
        const deltaPorMaterial = new Map<string, number>();
        for (const item of consumoNovo) {
            deltaPorMaterial.set(item.material, (deltaPorMaterial.get(item.material) ?? 0) + item.quantidade);
        }
        for (const item of consumoAntigo) {
            deltaPorMaterial.set(item.material, (deltaPorMaterial.get(item.material) ?? 0) - item.quantidade);
        }
        const aBaixar = [...deltaPorMaterial.entries()]
            .filter(([, qtd]) => qtd > 0)
            .map(([material, quantidade]) => ({ material, quantidade }));
        await servicosEstoque.garantirSaldos(aBaixar);

        const aplicados: { material: string; quantidade: number }[] = [];
        let alterouLinha = false;

        const resultado = await servicosEstoque.executarComCompensacao({
            executar: async () => {
                for (const [material, delta] of deltaPorMaterial) {
                    if (delta === 0) continue;
                    await servicosEstoque.comRetry(() => servicosEstoque.aplicarDeltaSaldo(material, -delta));
                    aplicados.push({ material, quantidade: delta });
                }
                const linha = await servicosEstoque.alterar("kits_registro", id, patch);
                alterouLinha = true;
                return linha;
            },
            compensar: async () => {
                if (alterouLinha) {
                    await servicosEstoque.alterar("kits_registro", id, {
                        quantidade: qtdAntiga,
                        kit: atual.kit,
                    });
                }
                for (const item of [...aplicados].reverse()) {
                    await servicosEstoque.aplicarDeltaSaldo(item.material, item.quantidade);
                }
            },
            pendencias: () => [{ tabela: "kits_registro", id }],
        });

        return responderSucesso(res, resultado);
    }));

    router.patch("/materiais-registro/:id", tratar(async (req, res) => {
        const id = String(req.params.id ?? "");
        const atual = await servicosEstoque.buscarPorId("materiais_registro", id);
        const patch = req.body ?? {};
        const qtdAntiga = typeof atual.quantidade === "number" ? atual.quantidade : 0;
        const qtdNova = "quantidade" in patch ? Number(patch.quantidade) : qtdAntiga;
        const materialAntigo = String(atual.material ?? "");
        const materialNovo = String(("material" in patch ? patch.material : materialAntigo) ?? "");

        if (materialNovo === materialAntigo && qtdNova === qtdAntiga) {
            const linha = await servicosEstoque.alterar("materiais_registro", id, patch);
            return responderSucesso(res, linha);
        }

        if (materialNovo === materialAntigo) {
            const delta = qtdNova - qtdAntiga;
            if (delta > 0) {
                await servicosEstoque.garantirSaldos([{ material: materialNovo, quantidade: delta }]);
            }
        } else {
            await servicosEstoque.garantirSaldos([{ material: materialNovo, quantidade: qtdNova }]);
        }

        const aplicados: { material: string; quantidade: number }[] = [];
        let alterouLinha = false;

        const resultado = await servicosEstoque.executarComCompensacao({
            executar: async () => {
                if (materialNovo === materialAntigo) {
                    const delta = qtdNova - qtdAntiga;
                    await servicosEstoque.comRetry(() => servicosEstoque.aplicarDeltaSaldo(materialNovo, -delta));
                    aplicados.push({ material: materialNovo, quantidade: delta });
                } else {
                    await servicosEstoque.comRetry(() => servicosEstoque.aplicarDeltaSaldo(materialAntigo, qtdAntiga));
                    aplicados.push({ material: materialAntigo, quantidade: -qtdAntiga });
                    await servicosEstoque.comRetry(() => servicosEstoque.aplicarDeltaSaldo(materialNovo, -qtdNova));
                    aplicados.push({ material: materialNovo, quantidade: qtdNova });
                }
                const itemCompra = String(
                    ("item_compra" in patch ? patch.item_compra : atual.item_compra) ?? ""
                );
                const patchFinal = { ...patch };
                if (!("custo" in patchFinal)) {
                    patchFinal.custo = await custoDoLote(itemCompra, qtdNova);
                }
                const linha = await servicosEstoque.alterar("materiais_registro", id, patchFinal);
                alterouLinha = true;
                return linha;
            },
            compensar: async () => {
                if (alterouLinha) {
                    await servicosEstoque.alterar("materiais_registro", id, {
                        quantidade: qtdAntiga,
                        material: materialAntigo,
                    });
                }
                for (const item of [...aplicados].reverse()) {
                    await servicosEstoque.aplicarDeltaSaldo(item.material, item.quantidade);
                }
            },
            pendencias: () => [{ tabela: "materiais_registro", id }],
        });

        return responderSucesso(res, resultado);
    }));
}
