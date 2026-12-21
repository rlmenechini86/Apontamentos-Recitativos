import { Request, Response } from 'express';
import { auxiliarJovensService } from '../services/auxiliarJovensService.js';
import { supabase } from '../config/supabase.js';
import { resolveCallerScope, isComumAllowedForCaller } from '../middleware/authorizationHelper.js';

export class AuxiliarJovensController {
  async list(req: Request, res: Response) {
    try {
      const caller = await resolveCallerScope(req);
      if (!caller) {
        return res.status(401).json({ success: false, message: 'Usuário não autenticado ou inativo.' });
      }

      const page = req.query.page ? parseInt(req.query.page as string, 10) : undefined;
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
      const search = req.query.search as string | undefined;
      let setor_id = req.query.setor_id as string | undefined;
      let comum_id = req.query.comum_id as string | undefined;
      const sexo = req.query.sexo as string | undefined;

      // Forca isolamento de dados pessoais (incl. menores) pelo escopo do usuario
      if (caller.isSetorAdmin) {
        if (comum_id) {
          const allowed = await isComumAllowedForCaller(caller, comum_id);
          if (!allowed) {
            return res.json({ success: true, total: 0, page: page || 1, limit: limit || 0, totalPages: 1, source: 'supabase', data: [] });
          }
        } else {
          setor_id = caller.setorId || undefined;
          if (!setor_id && caller.comumId) comum_id = caller.comumId;
        }
      } else if (!caller.isGlobalAdmin) {
        // CJM / Apontamento: restrito exclusivamente a sua propria comum
        if (!caller.comumId) {
          return res.json({ success: true, total: 0, page: page || 1, limit: limit || 0, totalPages: 1, source: 'supabase', data: [] });
        }
        setor_id = undefined;
        comum_id = caller.comumId;
      }

      let is_auxiliar: boolean | undefined = undefined;
      if (req.query.auxiliar === 'sim') is_auxiliar = true;
      if (req.query.auxiliar === 'nao') is_auxiliar = false;

      let is_musico: boolean | undefined = undefined;
      if (req.query.musico === 'sim') is_musico = true;
      if (req.query.musico === 'nao') is_musico = false;

      const instrumento = req.query.instrumento as string | undefined;
      const familia = req.query.familia as string | undefined;
      const sort_by = req.query.sort_by as string | undefined;
      const sort_direction = req.query.sort_direction as 'asc' | 'desc' | undefined;

      const result = await auxiliarJovensService.list({
        page,
        limit,
        search,
        setor_id,
        comum_id,
        sexo,
        is_auxiliar,
        is_musico,
        instrumento,
        familia,
        sort_by,
        sort_direction,
      });

      res.json({
        success: true,
        total: result.total,
        page: page || 1,
        limit: limit || result.total,
        totalPages: limit ? Math.ceil(result.total / limit) : 1,
        source: 'supabase',
        data: result.data
      });
    } catch (error: any) {
      res.status(500).json({ success: false, error: error.message });
    }
  }

  async create(req: Request, res: Response) {
    try {
      const caller = await resolveCallerScope(req);
      if (!caller) {
        return res.status(401).json({ success: false, message: 'Usuário não autenticado ou inativo.' });
      }
      const isCjm = caller.perfilNome.toLowerCase().includes('cjm');
      if (!caller.isAdminAny && !isCjm) {
        return res.status(403).json({ success: false, message: 'Acesso negado: você não tem permissão para cadastrar auxiliares/músicos.' });
      }

      const targetComumId = req.body?.comum_id || caller.comumId;
      if (!(await isComumAllowedForCaller(caller, targetComumId))) {
        return res.status(403).json({ success: false, message: 'Acesso negado: congregação fora do seu escopo.' });
      }

      const data = await auxiliarJovensService.create({ ...req.body, comum_id: targetComumId });
      res.status(201).json({ success: true, data });
    } catch (error: any) {
      res.status(500).json({ success: false, error: error.message });
    }
  }

  async update(req: Request, res: Response) {
    try {
      const caller = await resolveCallerScope(req);
      if (!caller) {
        return res.status(401).json({ success: false, message: 'Usuário não autenticado ou inativo.' });
      }
      const isCjm = caller.perfilNome.toLowerCase().includes('cjm');
      if (!caller.isAdminAny && !isCjm) {
        return res.status(403).json({ success: false, message: 'Acesso negado: você não tem permissão para editar auxiliares/músicos.' });
      }

      const { data: existing } = await supabase.from('mocidade').select('id, comum_id').eq('id', req.params.id).single();
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Registro não encontrado.' });
      }
      if (!(await isComumAllowedForCaller(caller, existing.comum_id))) {
        return res.status(403).json({ success: false, message: 'Acesso negado: registro fora do seu escopo.' });
      }
      if (req.body?.comum_id && !(await isComumAllowedForCaller(caller, req.body.comum_id))) {
        return res.status(403).json({ success: false, message: 'Acesso negado: congregação de destino fora do seu escopo.' });
      }

      const data = await auxiliarJovensService.update(req.params.id, req.body);
      res.json({ success: true, data });
    } catch (error: any) {
      res.status(500).json({ success: false, error: error.message });
    }
  }

  async delete(req: Request, res: Response) {
    try {
      const caller = await resolveCallerScope(req);
      if (!caller) {
        return res.status(401).json({ success: false, message: 'Usuário não autenticado ou inativo.' });
      }
      const isCjm = caller.perfilNome.toLowerCase().includes('cjm');
      if (!caller.isAdminAny && !isCjm) {
        return res.status(403).json({ success: false, message: 'Acesso negado: você não tem permissão para excluir auxiliares/músicos.' });
      }

      const { data: existing } = await supabase.from('mocidade').select('id, comum_id').eq('id', req.params.id).single();
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Registro não encontrado.' });
      }
      if (!(await isComumAllowedForCaller(caller, existing.comum_id))) {
        return res.status(403).json({ success: false, message: 'Acesso negado: registro fora do seu escopo.' });
      }

      await auxiliarJovensService.delete(req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ success: false, error: error.message });
    }
  }
}

export const auxiliarJovensController = new AuxiliarJovensController();
