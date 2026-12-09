import { Router } from "express";
import { listarCronsAdmin, salvarCronsAdmin, tipoCronAdmin } from "../database/config/cron/adminCrons.js";
export const dependenciasRotasAdminCrons = { listarCronsAdmin, salvarCronsAdmin };
export const rotasAdminCrons = Router();
rotasAdminCrons.get("/admin/crons/:tipo", async (req, res) => {
    try {
        const tipo = tipoCronAdmin(req.params.tipo);
        res.json({ sucesso: true, dados: await dependenciasRotasAdminCrons.listarCronsAdmin(tipo) });
    } catch {
        res.status(400).json({ sucesso: false, erro: "Não foi possível carregar os agendamentos cron." });
    }
});
rotasAdminCrons.patch("/admin/crons/:tipo", async (req, res) => {
    try {
        const tipo = tipoCronAdmin(req.params.tipo);
        res.json({ sucesso: true, dados: await dependenciasRotasAdminCrons.salvarCronsAdmin(tipo, req.body?.alteracoes) });
    } catch {
        res.status(400).json({ sucesso: false, erro: "Não foi possível salvar. Confira a categoria, as linhas e os campos enviados." });
    }
});
