import { buscarTableConfirmacoesIndependentes } from "../../database/config/cron/buscarTableConfirmacoesIndependentes.js";
import express from "express";
import { LogClass } from "../../utils/log.js";
import { buscarConvenios } from "../../database/convenios/buscarConvenios.js";
import { criarNps, buscarUltimoNps, verificarNpsEmLote } from "../../database/nps/registrosNps.js";
import { buscarTabelasBanco, runWithBaseDeDadosId } from "../../database/notion";
import { buscarPaciente } from "../../database/pacientes/buscarPaciente";
import { buscarPacientes } from "../../database/pacientes/buscarPacientes";
import { adicionarPaciente, ErroValidacao as ErroValidacaoPaciente } from "../../database/pacientes/adicionarPaciente";
import {
    atualizarPacientes,
    ErroValidacao as ErroValidacaoAtualizacaoPacientes,
    ErroNaoEncontrado as ErroNaoEncontradoPacientes
} from "../../database/pacientes/atualizarPacientes";
import {
    patientsExists,
    ErroValidacao as ErroValidacaoPatientsExists
} from "../../database/pacientes/patientsExists";
import {
    doctorsExists,
    ErroValidacao as ErroValidacaoDoctorsExists
} from "../../database/medicos/doctorsExists";
import { buscarAgendamento, ErroValidacao as ErroValidacaoBusca } from "../../database/agendamentos/buscarAgendamento";
import { buscarAgendamentos, ErroValidacao as ErroValidacaoBuscaAgendamentos } from "../../database/agendamentos/buscarAgendamentos";
import {
    buscarAgendamentoPorId,
    ErroValidacao as ErroValidacaoBuscaAgendamentoPorId
} from "../../database/agendamentos/buscarAgendamentoPorId";
import {
    reverterSincronizacao,
    ErroValidacao as ErroValidacaoReversao
} from "../../database/sincronizacao/reverterSincronizacao";
import { adicionarAgendamento, ErroValidacao } from "../../database/agendamentos/adicionarAgendamento";
import { adicionarAgendamentos } from "../../database/agendamentos/adicionarAgendamentos";
import {
    atualizarStatusAgendamento,
    ErroValidacao as ErroValidacaoAtualizacao,
    ErroNaoEncontrado
} from "../../database/agendamentos/atualizarStatusAgendamento";
import {
    atualizarAgendamentos,
    ErroValidacao as ErroValidacaoAtualizacaoAgendamentos,
    ErroNaoEncontrado as ErroNaoEncontradoAgendamentos
} from "../../database/agendamentos/atualizarAgendamentos";
import { adicionarMedico, ErroValidacao as ErroValidacaoMedico } from "../../database/medicos/adicionarMedico";
import { adicionarMedicos, ErroValidacao as ErroValidacaoMedicos } from "../../database/medicos/adicionarMedicos";
import {
    atualizarMedicos,
    ErroValidacao as ErroValidacaoAtualizacaoMedicos,
    ErroNaoEncontrado as ErroNaoEncontradoMedicos
} from "../../database/medicos/atualizarMedicos";
import { buscarMedicos } from "../../database/medicos/buscarMedicos";
import { adicionarAgenda, ErroValidacao as ErroValidacaoAgenda } from "../../database/agendas/adicionarAgenda";
import {
    atualizarAgendas,
    ErroValidacao as ErroValidacaoAtualizacaoAgendas,
    ErroNaoEncontrado as ErroNaoEncontradoAgendas
} from "../../database/agendas/atualizarAgendas";
import { buscarAgendas } from "../../database/agendas/buscarAgendas";
import { responderErro, responderSucesso } from "../../utils/respostas";
import { buscarTableCron } from "../../database/config/cron/buscarTableCron";
import { buscarTableCronMedicos } from "../../database/config/cron/buscarTableCronMedicos.js";
import { buscarTableCronConsultasFinalizadas } from "../../database/config/cron/buscarTableCronConsultasFinalizadas.js";
import {
    buscarClinicaPorId,
    ErroValidacaoClinica,
    listarClinicas,
} from "../../database/config/clinicas/buscarClinica";
import { buscarClinicaPorDominio } from "../../database/config/clinicas/buscarDominioConfirmacao";
import { buscarIntegracaoClinica } from "../../database/config/clinicas/buscarIntegracaoClinica";
import { buscarConfigEstoquePorDominio } from "../../database/config/estoque/buscarEstoquePorDominio";

export const dependenciasDados = {
    buscarConvenios,
    verificarNpsEmLote,
    criarNps,
    buscarUltimoNps,
    buscarTabelasBanco,
    buscarPacientes,
    buscarPaciente,
    patientsExists,
    doctorsExists,
    adicionarPaciente,
    atualizarPacientes,
    buscarAgendamentoPorId,
    buscarAgendamentos,
    buscarAgendamento,
    atualizarStatusAgendamento,
    adicionarAgendamentos,
    adicionarAgendamento,
    atualizarAgendamentos,
    adicionarMedico,
    adicionarMedicos,
    atualizarMedicos,
    buscarMedicos,
    adicionarAgenda,
    buscarAgendas,
    atualizarAgendas,
    reverterSincronizacao,
    buscarTableCron,
    buscarTableConfirmacoesIndependentes,
    buscarTableCronMedicos,
    buscarTableCronConsultasFinalizadas,
    listarClinicas,
    buscarClinicaPorId,
    buscarClinicaPorDominio,
    buscarIntegracaoClinica,
    buscarConfigEstoquePorDominio,
};

export const rotasDados = express.Router();

rotasDados.get("/convenios", async (req: express.Request, res: express.Response) => {
    const identificador = req.query.clinica_id ?? req.get("X-Clinica-Id");
    if (typeof identificador !== "string" || !identificador.trim()) {
        return responderErro(res, "Informe clinica_id.", 400);
    }
    try {
        const clinica = await dependenciasDados.buscarClinicaPorId(identificador.trim());
        if (!clinica) return responderErro(res, "Clínica não encontrada.", 404);
        if (!clinica.base_de_dados_id) return responderErro(res, "Clínica sem base_de_dados_id configurada.", 422);
        const dados = await runWithBaseDeDadosId(clinica.base_de_dados_id, () => dependenciasDados.buscarConvenios());
        LogClass.log(`Convênios consultados para clínica ${clinica.id} na base ${clinica.base_de_dados_id}.`, "GET /convenios");
        return responderSucesso(res, dados);
    } catch {
        LogClass.error("Falha ao buscar convênios da clínica.", "GET /convenios");
        return responderErro(res, "Erro ao buscar convênios da clínica", 500);
    }
});

rotasDados.post("/nps/verify/lote", async (req: express.Request, res: express.Response) => {
    if (!req.get("X-Clinica-Id") || !req.get("X-Base-De-Dados-Id")) {
        return responderErro(res, "Informe o contexto da clínica nos headers.", 400);
    }
    try {
        return responderSucesso(res, await dependenciasDados.verificarNpsEmLote(req.body));
    } catch (error) {
        if (error instanceof ErroValidacaoAtualizacaoPacientes) return responderErro(res, error.message, 400);
        console.error("Falha ao verificar NPS em lote.");
        return responderErro(res, "Erro ao verificar NPS em lote", 500);
    }
});

rotasDados.post("/nps", async (req: express.Request, res: express.Response) => {
    if (!req.get("X-Clinica-Id") || !req.get("X-Base-De-Dados-Id")) {
        return responderErro(res, "Informe o contexto da clínica nos headers.", 400);
    }
    try {
        return responderSucesso(res, await dependenciasDados.criarNps(req.body), 201);
    } catch (error) {
        if (error instanceof ErroValidacaoAtualizacaoPacientes) return responderErro(res, error.message, 400);
        console.error("Falha ao criar NPS:", error instanceof Error ? error.message : "Erro desconhecido");
        return responderErro(res, "Erro ao criar registro NPS", 500);
    }
});

rotasDados.get("/nps", async (req: express.Request, res: express.Response) => {
    if (!req.get("X-Clinica-Id") || !req.get("X-Base-De-Dados-Id")) {
        return responderErro(res, "Informe o contexto da clínica nos headers.", 400);
    }
    try {
        return responderSucesso(res, await dependenciasDados.buscarUltimoNps(req.query.paciente_id));
    } catch (error) {
        if (error instanceof ErroValidacaoAtualizacaoPacientes) return responderErro(res, error.message, 400);
        console.error("Falha ao consultar NPS:", error instanceof Error ? error.message : "Erro desconhecido");
        return responderErro(res, "Erro ao buscar último registro NPS", 500);
    }
});

rotasDados.get("/tabelas", async (req: express.Request, res: express.Response) => {
    try {
        const tabelas = await dependenciasDados.buscarTabelasBanco();
        return responderSucesso(res, tabelas);
    } catch (error) {
        const mensagem = error instanceof Error ? error.message : "Erro ao buscar tabelas";
        console.error(error);
        return responderErro(res, mensagem);
    }
});

rotasDados.get("/pacientes", async (req: express.Request, res: express.Response) => {
    try {
        const pacientes = await dependenciasDados.buscarPacientes();
        return responderSucesso(res, pacientes);
    } catch (error) {
        const mensagem = error instanceof Error ? error.message : "Erro ao buscar pacientes";
        console.error(error);
        return responderErro(res, mensagem);
    }
});

rotasDados.get("/paciente", async (req: express.Request, res: express.Response) => {
    try {
        const cpfOrName = req.query.cpf_or_name as string;
        const pacientes = await dependenciasDados.buscarPaciente(cpfOrName);

        if (!pacientes || pacientes.length === 0) {
            return responderErro(res, "Paciente não encontrado", 404);
        }

        return responderSucesso(res, pacientes);
    } catch (error) {
        const mensagem = error instanceof Error ? error.message : "Erro ao buscar paciente";
        console.error(error);
        return responderErro(res, mensagem);
    }
});

/**
 * Verifica quais id_unico de pacientes já estão cadastrados.
 * Body: [12345, 12346] ou { "id_unicos": [12345, 12346] }
 * Resposta: lista dos id_unico encontrados na base.
 */
rotasDados.post("/patients_exists", async (req: express.Request, res: express.Response) => {
    try {
        const idsCadastrados = await dependenciasDados.patientsExists(req.body);
        return responderSucesso(res, idsCadastrados);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoPatientsExists) {
            return responderErro(res, error.message, 400);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao verificar pacientes existentes";
        return responderErro(res, mensagem);
    }
});

/**
 * Verifica quais id_unico de médicos já estão cadastrados.
 * Body: [12345, 12346] ou { "id_unicos": [12345, 12346] }
 * Resposta: lista dos id_unico encontrados na base.
 */
rotasDados.post("/doctors_exists", async (req: express.Request, res: express.Response) => {
    try {
        const idsCadastrados = await dependenciasDados.doctorsExists(req.body);
        return responderSucesso(res, idsCadastrados);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoDoctorsExists) {
            return responderErro(res, error.message, 400);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao verificar médicos existentes";
        return responderErro(res, mensagem);
    }
});

rotasDados.post("/adicionarPaciente", async (req: express.Request, res: express.Response) => {
    try {
        const paciente = await dependenciasDados.adicionarPaciente(req.body);
        return responderSucesso(res, paciente, 201);
    } catch (error) {
        if (error instanceof ErroValidacaoPaciente) {
            console.error(error);
            return responderErro(res, error.message, 400);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao adicionar paciente";
        console.error(error);
        return responderErro(res, mensagem);
    }
});

rotasDados.patch("/atualizarPacientes", async (req: express.Request, res: express.Response) => {
    try {
        const pacientes = await dependenciasDados.atualizarPacientes(req.body.pacientes);
        return responderSucesso(res, pacientes);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoAtualizacaoPacientes) {
            return responderErro(res, error.message, 400);
        }

        if (error instanceof ErroNaoEncontradoPacientes) {
            return responderErro(res, error.message, 404);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao atualizar pacientes";
        return responderErro(res, mensagem);
    }
});

rotasDados.get("/agendamentoPorId", async (req: express.Request, res: express.Response) => {
    try {
        const id_unico = req.query.id_unico as string;
        const agendamento = await dependenciasDados.buscarAgendamentoPorId(id_unico);

        if (!agendamento) {
            return responderErro(res, "Agendamento não encontrado", 404);
        }

        return responderSucesso(res, agendamento);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoBuscaAgendamentoPorId) {
            return responderErro(res, error.message, 400);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao buscar agendamento";
        return responderErro(res, mensagem);
    }
});

rotasDados.get("/agendamentos", async (req: express.Request, res: express.Response) => {
    try {
        const start_date = req.query.start_date as string;
        const end_date = req.query.end_date as string;
        const agendamentos = await dependenciasDados.buscarAgendamentos(start_date, end_date);
        return responderSucesso(res, agendamentos);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoBuscaAgendamentos) {
            return responderErro(res, error.message, 400);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao buscar agendamentos";
        return responderErro(res, mensagem);
    }
});

rotasDados.get("/agendamento", async (req: express.Request, res: express.Response) => {
    try {
        // Preferência: id_paciente (id_unico do paciente). cpf mantido só por compatibilidade legada.
        const id_paciente = (req.query.id_paciente as string) || "";
        const start_date = req.query.start_date as string;
        const end_date = req.query.end_date as string;
        const agendamentos = await dependenciasDados.buscarAgendamento(id_paciente, start_date, end_date);

        if (!agendamentos || agendamentos.length === 0) {
            return responderErro(res, "Agendamento não encontrado", 404);
        }

        return responderSucesso(res, agendamentos);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoBusca) {
            return responderErro(res, error.message, 400);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao buscar agendamentos";
        return responderErro(res, mensagem);
    }
});

rotasDados.patch("/atualizarStatusAgendamento", async (req: express.Request, res: express.Response) => {
    try {
        const { id_unico, status } = req.body;
        const agendamento = await dependenciasDados.atualizarStatusAgendamento(id_unico, status);
        return responderSucesso(res, agendamento);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoAtualizacao) {
            return responderErro(res, error.message, 400);
        }

        if (error instanceof ErroNaoEncontrado) {
            return responderErro(res, error.message, 404);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao atualizar status do agendamento";
        return responderErro(res, mensagem);
    }
});

rotasDados.post("/adicionarAgendamentos", async (req: express.Request, res: express.Response) => {
    try {
        const agendamentos = await dependenciasDados.adicionarAgendamentos(req.body.agendamentos);
        return responderSucesso(res, agendamentos, 201);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacao) {
            return responderErro(res, error.message, 400);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao adicionar agendamentos";
        return responderErro(res, mensagem);
    }
});

rotasDados.post("/adicionarAgendamento", async (req: express.Request, res: express.Response) => {
    try {
        const agendamento = await dependenciasDados.adicionarAgendamento(req.body);
        return responderSucesso(res, agendamento, 201);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacao) {
            return responderErro(res, error.message, 400);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao adicionar agendamento";
        return responderErro(res, mensagem);
    }
});

rotasDados.patch("/atualizarAgendamentos", async (req: express.Request, res: express.Response) => {
    try {
        const agendamentos = await dependenciasDados.atualizarAgendamentos(req.body.agendamentos);
        return responderSucesso(res, agendamentos);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoAtualizacaoAgendamentos) {
            return responderErro(res, error.message, 400);
        }

        if (error instanceof ErroNaoEncontradoAgendamentos) {
            return responderErro(res, error.message, 404);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao atualizar agendamentos";
        return responderErro(res, mensagem);
    }
});

rotasDados.post("/adicionarMedico", async (req: express.Request, res: express.Response) => {
    try {
        const medico = await dependenciasDados.adicionarMedico(req.body);
        return responderSucesso(res, medico, 201);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoMedico) {
            return responderErro(res, error.message, 400);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao adicionar médico";
        return responderErro(res, mensagem);
    }
});

rotasDados.post("/adicionarMedicos", async (req: express.Request, res: express.Response) => {
    try {
        const medicos = await dependenciasDados.adicionarMedicos(req.body.medicos);
        return responderSucesso(res, medicos, 201);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoMedicos) {
            return responderErro(res, error.message, 400);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao adicionar médicos";
        return responderErro(res, mensagem);
    }
});

rotasDados.patch("/atualizarMedicos", async (req: express.Request, res: express.Response) => {
    try {
        const medicos = await dependenciasDados.atualizarMedicos(req.body.medicos);
        return responderSucesso(res, medicos);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoAtualizacaoMedicos) {
            return responderErro(res, error.message, 400);
        }

        if (error instanceof ErroNaoEncontradoMedicos) {
            return responderErro(res, error.message, 404);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao atualizar médicos";
        return responderErro(res, mensagem);
    }
});

rotasDados.get("/medicos", async (req: express.Request, res: express.Response) => {
    try {
        const medicos = await dependenciasDados.buscarMedicos();
        return responderSucesso(res, medicos);
    } catch (error) {
        console.error(error);
        const mensagem = error instanceof Error ? error.message : "Erro ao buscar médicos";
        return responderErro(res, mensagem);
    }
});

rotasDados.post("/adicionarAgenda", async (req: express.Request, res: express.Response) => {
    try {
        const agenda = await dependenciasDados.adicionarAgenda(req.body);
        return responderSucesso(res, agenda, 201);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoAgenda) {
            return responderErro(res, error.message, 400);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao adicionar agenda";
        return responderErro(res, mensagem);
    }
});

rotasDados.get("/agendas", async (req: express.Request, res: express.Response) => {
    try {
        const agendas = await dependenciasDados.buscarAgendas();
        return responderSucesso(res, agendas);
    } catch (error) {
        console.error(error);
        const mensagem = error instanceof Error ? error.message : "Erro ao buscar agendas";
        return responderErro(res, mensagem);
    }
});

rotasDados.patch("/atualizarAgendas", async (req: express.Request, res: express.Response) => {
    try {
        const agendas = await dependenciasDados.atualizarAgendas(req.body.agendas);
        return responderSucesso(res, agendas);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoAtualizacaoAgendas) {
            return responderErro(res, error.message, 400);
        }

        if (error instanceof ErroNaoEncontradoAgendas) {
            return responderErro(res, error.message, 404);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao atualizar agendas";
        return responderErro(res, mensagem);
    }
});

rotasDados.post("/reverterSincronizacao", async (req: express.Request, res: express.Response) => {
    try {
        await dependenciasDados.reverterSincronizacao(req.body);
        return responderSucesso(res, { revertido: true });
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoReversao) {
            return responderErro(res, error.message, 400);
        }

        const mensagem = error instanceof Error ? error.message : "Erro ao reverter sincronização";
        return responderErro(res, mensagem);
    }
});

rotasDados.get("/buscarTableConfirmacoesIndependentes", async (_req: express.Request, res: express.Response) => {
    try {
        return responderSucesso(res, await dependenciasDados.buscarTableConfirmacoesIndependentes());
    } catch {
        return res.status(500).json({ sucesso: false, erro: "Erro ao buscar confirmações independentes" });
    }
});

rotasDados.get("/buscarTableCronMedicos", async (_req: express.Request, res: express.Response) => {
    try {
        return responderSucesso(res, await dependenciasDados.buscarTableCronMedicos());
    } catch (error) {
        return responderErro(res, error instanceof Error ? error.message : "Erro ao buscar cron de médicos");
    }
});

rotasDados.get("/buscarTableCronConsultasFinalizadas", async (_req: express.Request, res: express.Response) => {
    try {
        return responderSucesso(res, await dependenciasDados.buscarTableCronConsultasFinalizadas());
    } catch {
        return responderErro(res, "Erro ao buscar cron de consultas finalizadas");
    }
});

rotasDados.get("/buscarTableCron", async (req: express.Request, res: express.Response) => {
    try {
        const cronTables = await dependenciasDados.buscarTableCron();

        return responderSucesso(res, cronTables);
    } catch (error) {
        console.error(error);
        const mensagem = error instanceof Error ? error.message : "Erro ao buscar cron tables";
        return responderErro(res, mensagem);
    }
});

rotasDados.get("/clinicas", async (_req: express.Request, res: express.Response) => {
    try {
        const clinicas = await dependenciasDados.listarClinicas();
        return responderSucesso(res, clinicas);
    } catch (error) {
        console.error(error);
        const mensagem = error instanceof Error ? error.message : "Erro ao listar clínicas";
        return responderErro(res, mensagem);
    }
});

rotasDados.get("/clinica", async (req: express.Request, res: express.Response) => {
    try {
        const id = String(req.query.id ?? "").trim();
        const clinica = await dependenciasDados.buscarClinicaPorId(id);

        if (!clinica) {
            return responderErro(res, "Clínica não encontrada", 404);
        }

        return responderSucesso(res, clinica);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoClinica) {
            return responderErro(res, error.message, 400);
        }
        const mensagem = error instanceof Error ? error.message : "Erro ao buscar clínica";
        return responderErro(res, mensagem);
    }
});

rotasDados.get("/clinicaPorDominio", async (req: express.Request, res: express.Response) => {
    try {
        const dominio = String(req.query.dominio ?? "").trim();
        const dados = await dependenciasDados.buscarClinicaPorDominio(dominio);

        if (!dados) {
            return responderErro(res, "Domínio de confirmação não encontrado", 404);
        }

        return responderSucesso(res, dados);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoClinica) {
            return responderErro(res, error.message, 400);
        }
        const mensagem = error instanceof Error ? error.message : "Erro ao buscar clínica por domínio";
        return responderErro(res, mensagem);
    }
});

rotasDados.get("/integracaoClinica", async (req: express.Request, res: express.Response) => {
    try {
        const clinicaId = String(
            req.query.clinicaId ?? req.query.clinica_id ?? ""
        ).trim();
        const integracaoNome = String(
            req.query.integracao ?? req.query.integracao_nome ?? ""
        ).trim();
        const dados = await dependenciasDados.buscarIntegracaoClinica(
            clinicaId,
            integracaoNome
        );

        if (!dados) {
            return responderErro(res, "Integração da clínica não encontrada", 404);
        }

        return responderSucesso(res, dados);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoClinica) {
            return responderErro(res, error.message, 400);
        }
        const mensagem = error instanceof Error ? error.message : "Erro ao buscar integração da clínica";
        return responderErro(res, mensagem);
    }
});

rotasDados.get("/estoquePorDominio", async (req: express.Request, res: express.Response) => {
    try {
        const dominio = String(req.query.dominio ?? "").trim();
        const dados = await dependenciasDados.buscarConfigEstoquePorDominio(dominio);

        if (!dados) {
            return responderErro(res, "Domínio de estoque não encontrado", 404);
        }

        return responderSucesso(res, dados);
    } catch (error) {
        console.error(error);
        if (error instanceof ErroValidacaoClinica) {
            return responderErro(res, error.message, 400);
        }
        const mensagem = error instanceof Error ? error.message : "Erro ao buscar estoque por domínio";
        return responderErro(res, mensagem);
    }
});
