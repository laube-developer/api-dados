export interface DetalhesRegistroConsumo {
    obs: string;
    materiais: { id: string; nome: string; quantidade: number }[];
    kits: { id: string; nome: string; quantidade: number }[];
}

export interface Paciente {
    nome: string;
    cpf?: string;
    id_unico: string;
    data_nascimento: string;
    email: string;
    telefone: string;
}

export type StatusAgendamento =
    | "CONFIRMED"
    | "SCHEDULED"
    | "IN_ATTENDANCE"
    | "ARRIVED"
    | "MISSED"
    | "DONE"
    | "CANCELED";

export const STATUS_AGENDAMENTO_VALIDOS: StatusAgendamento[] = [
    "CONFIRMED",
    "SCHEDULED",
    "IN_ATTENDANCE",
    "ARRIVED",
    "MISSED",
    "DONE",
    "CANCELED"
];

export interface Agendamento {
    id_agenda: string;
    id_unico: string;
    data_hora_inicio: string;
    data_hora_fim: string;
    id_medico: string;
    /** id_unico do paciente (plataforma / tabela pacientes). */
    id_paciente: string;
    nome_paciente: string;
    cpf_paciente?: string;
    id_tipo_procedimento: string;
    status: StatusAgendamento;
    guia_assinada: boolean;
    insurance_id: string;
}

export interface Tabela {
    id: string;
    nome: string;
}

export interface Medico {
    id_unico: string;
    nome: string;
}

export interface Convenio {
    id: string;
    nome: string;
}

export type AtualizacaoMedico = Partial<Medico> & { id_unico: string };

export interface Agenda {
    id_unico: string;
    nome: string;
}

export type AtualizacaoAgenda = Partial<Agenda> & { id_unico: string };

export type AtualizacaoPaciente = Partial<Paciente> & { cpf: string };

/** Atualização parcial; `guia_assinada` pode ser alterada pela recepção. */
export type AtualizacaoAgendamento = Partial<Agendamento> & { id_unico: string };

export interface PaginacaoLista {
    page: number;
    limit: number;
    has_more: boolean;
}

export interface RespostaSucesso<T> {
    sucesso: true;
    dados: T;
    paginacao?: PaginacaoLista;
}

export interface RespostaErro {
    sucesso: false;
    erro: string;
}

export type RespostaApi<T> = RespostaSucesso<T> | RespostaErro;

export interface CronClinica {
    id: string;
    name: string;
    base_de_dados_id: string;
}

export interface CronIntegracao {
    name: string;
}

export interface CronTable {
    name: string;
    clinica: CronClinica;
    integracao: CronIntegracao;
    chave_segura: string;
    botconversa_msg_url: string;
    cron: string;
    tipo_antecedencia: string;
    antecedencia: number;
    tipo_dia: string;
    unidades: string;
    medicos: string;
    pacientes: string;
    ativo: boolean;
}

/** Página da tabela `clinicas` no Notion. `id` = id da page. */
export interface Clinica {
    id: string;
    nome: string;
    base_de_dados_id: string;
    whatsapp: string;
}

/** Linha da tabela Notion `dominios_confirmacao`. */
export interface DominioConfirmacao {
    dominio: string;
    clinica: Clinica;
}

/** Linha da tabela Notion `gestao > estoque`. */
export interface ConfigEstoquePorDominio {
    dominio: string;
    clinica: Clinica | null;
    estoque_database_page_id: string;
    medicos_database_id: string;
    pacientes_database_id: string;
}

export interface EstoqueTipoProcedimento { id: string; nome: string; }
export interface EstoqueMaterial { id: string; nome: string; codigo: string; }
export interface EstoqueFornecedor {
    id: string;
    nome: string;
    contato: string;
    whatsapp: string;
    email: string;
    obs: string;
    ativo: boolean;
}
export interface EstoqueCompra { id: string; data_hora: string; obs: string; }
export interface EstoqueItemCompra {
    id: string;
    compra: string;
    material: string;
    fornecedor: string;
    quantidade: number;
}
export interface EstoqueKit { id: string; nome: string; tipo_procedimento: string; }
export interface EstoqueKitMaterial {
    id: string;
    kit: string;
    material: string;
    quantidade: number;
}
export interface EstoqueMedico { id: string; nome: string; especialidade: string; }
export interface EstoquePaciente {
    id: string;
    nome: string;
    cpf: string;
    id_unico: string;
    telefone: string;
}
export interface EstoqueRegistro {
    id: string;
    data_hora: string;
    tipo_procedimento: string;
    paciente: string;
    medico: string;
    obs: string;
}
export interface EstoqueKitRegistro {
    id: string;
    registro: string;
    kit: string;
    quantidade: number;
}
export interface EstoqueMaterialRegistro {
    id: string;
    registro: string;
    material: string;
    quantidade: number;
}
export interface EstoqueSaldo {
    id: string;
    material: string;
    quantidade: number;
    nome: string;
}
export interface CronMedicoTable {
    id: string;
    nome: string;
    id_unico: string;
    clinicaId: string;
    telefone: string;
    cron: string;
    ativo: boolean;
    tipo_antecedencia: string;
    antecedencia: number | null;
    unidades: string;
    botconversa_webhook: string;
}

/** Configuração global; clinicaId é o UUID da página relacionada, não a base de pacientes. */
export interface CronConsultaFinalizadaTable {
    id: string;
    nome: string;
    clinicaId: string;
    cron: string;
    ativo: boolean;
    unidades: string;
    webhookurl: string;
}

export interface RegistroNps {
    id: string;
    paciente_id: string;
    nps: number;
    data_registro: string;
}

export interface VerificacaoNpsPaciente {
    paciente_id: string;
    avaliacao_valida: boolean;
}

/** Contrato de coleta independente do provedor; a interface formata datas e moeda. */
export interface ColetaConsumoMedico {
    registros: (Record<string, unknown> & { id: string })[];
    materiais: (Record<string, unknown> & { id: string })[];
    kits: (Record<string, unknown> & { id: string })[];
    referencias: Record<string, Record<string, unknown> & { id: string }>;
}
export type EstadoConsumoMedico =
    | { status: "processando" }
    | { status: "pronto"; dados: ColetaConsumoMedico }
    | { status: "erro"; erro: string };

export interface ConfirmacaoIndependenteTable {
    id: string;
    name: string;
    clinicaId: string;
    integracao: string;
    cron: string;
    tipo_antecedencia: string;
    antecedencia: number | null;
    tipo_dia: string;
    unidades: string;
    medicos: string;
    ativo: boolean;
    webhook: string;
    onConfirmarWebhook: string;
}

/** Contrato da edição administrativa dos agendamentos cron. */
export type TipoCronAdmin = "confirmacoes" | "independentes" | "medicos" | "finalizadas";
export type ValorCronAdmin = string | number | boolean | null;
export type ColunaCronAdmin = {
    chave: string; titulo: string; tipo: "texto" | "numero" | "booleano" | "opcao" | "relacao";
    opcoes?: { valor: string; titulo: string }[];
};
export type LinhaCronAdmin = { id: string; valores: Record<string, ValorCronAdmin> };
export type TabelaCronAdmin = { tipo: TipoCronAdmin; colunas: ColunaCronAdmin[]; linhas: LinhaCronAdmin[] };
export type AlteracaoCronAdmin = { id: string; campos: Record<string, ValorCronAdmin> };
export type ResultadoGravacaoCronAdmin = { salvas: string[]; erros: { id: string; erro: string }[] };
export type ResultadoSalvarCronAdmin = ResultadoGravacaoCronAdmin & { recarregado: boolean; erroRecarga?: string };
