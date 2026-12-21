import { Request, Response } from 'express';
import { usuarioService } from '../services/usuarioService.js';
import { perfilService } from '../services/perfilService.js';
import { Usuario, UsuarioFilterOptions } from '../types/index.js';
import { resolveCallerScope, CallerScope } from '../middleware/authorizationHelper.js';

function isUserInCallerSector(caller: CallerScope, target: any): boolean {
  if (caller.isGlobalAdmin) return true;
  if (!caller.isSetorAdmin) return false;
  const targetComum = target?.comum_congregacao;
  if (caller.setorId && targetComum?.setor_id && targetComum.setor_id === caller.setorId) return true;
  if (caller.setorNome && targetComum?.setor_pertencente &&
    targetComum.setor_pertencente.toLowerCase() === caller.setorNome.toLowerCase()) return true;
  if (caller.comumId && target?.comum_congregacao_id === caller.comumId) return true;
  return false;
}

/**
 * Minimiza dados pessoais (LGPD) de outros usuarios quando o solicitante nao e administrador.
 * Mantem apenas identificadores necessarios para exibicao de nome do CJM / comum na interface.
 */
function toMinimalDirectoryUser(u: Usuario): Partial<Usuario> {
  return {
    id: u.id,
    nome_completo: u.nome_completo,
    cargo_ministerio: u.cargo_ministerio,
    perfil_id: u.perfil_id,
    comum_congregacao_id: u.comum_congregacao_id,
    ativo: u.ativo,
    perfis: u.perfis,
    comum_congregacao: u.comum_congregacao,
  };
}

export class UsuarioController {
  /**
   * GET /api/usuarios
   * Lista usuários respeitando estritamente o escopo e nivel de acesso do solicitante
   */
  async list(req: Request, res: Response): Promise<void> {
    try {
      const caller = await resolveCallerScope(req);
      if (!caller) {
        res.status(401).json({ success: false, message: 'Usuário não autenticado ou inativo.' });
        return;
      }

      const filters: UsuarioFilterOptions = {};
      if (req.query.perfil_id) filters.perfil_id = String(req.query.perfil_id);
      if (req.query.comum_congregacao_id) filters.comum_congregacao_id = String(req.query.comum_congregacao_id);
      if (req.query.search) filters.search = String(req.query.search);
      if (req.query.ativo !== undefined) {
        filters.ativo = req.query.ativo === 'true' || req.query.ativo === '1';
      }

      // Perfil de nivel comum so pode consultar sua propria comum
      if (!caller.isAdminAny && caller.comumId) {
        filters.comum_congregacao_id = caller.comumId;
      }

      const result = await usuarioService.list(filters);
      let filteredData: any[] = result.data;

      if (caller.isGlobalAdmin) {
        // Admin Global ve todos os usuarios (sem senha_hash)
        filteredData = result.data;
      } else if (caller.isSetorAdmin) {
        // Admin Setor ve apenas usuarios do seu proprio setor
        filteredData = result.data.filter(u => u.id === caller.userId || isUserInCallerSector(caller, u));
      } else {
        // CJM / Apontamento: ve seu proprio registro completo (sem senha_hash)
        // e apenas dados minimos nao-sensiveis (sem email/celular/nascimento) dos demais da mesma comum
        filteredData = result.data
          .filter(u => u.id === caller.userId || (caller.comumId && u.comum_congregacao_id === caller.comumId))
          .map(u => (u.id === caller.userId ? u : toMinimalDirectoryUser(u)));
      }

      res.status(200).json({
        success: true,
        total: filteredData.length,
        source: result.source,
        data: filteredData,
      });
    } catch (error: any) {
      console.error('[UsuarioController.list] Erro:', error);
      res.status(500).json({
        success: false,
        message: 'Erro interno ao consultar usuários.',
      });
    }
  }

  /**
   * GET /api/usuarios/:id
   * Obtém detalhes de um usuário por ID (apenas proprio usuario ou admin do escopo)
   */
  async getById(req: Request, res: Response): Promise<void> {
    try {
      const caller = await resolveCallerScope(req);
      if (!caller) {
        res.status(401).json({ success: false, message: 'Usuário não autenticado ou inativo.' });
        return;
      }

      const { id } = req.params;
      const usuario = await usuarioService.getById(id);

      if (!usuario) {
        res.status(404).json({
          success: false,
          message: `Usuário com ID '${id}' não encontrado.`,
        });
        return;
      }

      const canRead =
        caller.isGlobalAdmin ||
        caller.userId === id ||
        (caller.isSetorAdmin && isUserInCallerSector(caller, usuario));

      if (!canRead) {
        res.status(403).json({
          success: false,
          message: 'Acesso negado: você não tem permissão para visualizar os dados deste usuário.',
        });
        return;
      }

      res.status(200).json({
        success: true,
        data: usuario,
      });
    } catch (error: any) {
      console.error('[UsuarioController.getById] Erro:', error);
      res.status(500).json({
        success: false,
        message: 'Erro interno ao buscar usuário.',
      });
    }
  }

  /**
   * POST /api/usuarios
   * Cadastra novo usuário (apenas administradores)
   */
  async create(req: Request, res: Response): Promise<void> {
    try {
      const caller = await resolveCallerScope(req);
      if (!caller || !caller.isAdminAny) {
        res.status(403).json({
          success: false,
          message: 'Acesso negado: apenas administradores podem cadastrar usuários.',
        });
        return;
      }

      const {
        nome_completo,
        email,
        celular,
        cargo_ministerio,
        data_apresentacao,
        data_nascimento,
        ano_casamento,
        selado_promessa,
        ano_batismo,
        perfil_id,
        comum_congregacao_id,
        ativo,
      } = req.body;

      if (!nome_completo || !email || !celular || !perfil_id) {
        res.status(400).json({
          success: false,
          message: 'Campos obrigatórios ausentes: Nome Completo, E-mail, Celular e Perfil de Acesso são obrigatórios.',
        });
        return;
      }

      // Admin de setor nao pode criar usuarios com perfil global
      if (caller.isSetorAdmin) {
        const targetPerfil = await perfilService.getById(perfil_id);
        if (targetPerfil?.nivel_acesso === 'global') {
          res.status(403).json({
            success: false,
            message: 'Acesso negado: administrador setorial não pode atribuir perfil de nível global.',
          });
          return;
        }
      }

      const created = await usuarioService.create({
        nome_completo,
        email,
        celular,
        cargo_ministerio: cargo_ministerio || null,
        data_apresentacao: data_apresentacao || null,
        data_nascimento: data_nascimento || null,
        ano_casamento: ano_casamento !== undefined && ano_casamento !== '' && ano_casamento !== null ? Number(ano_casamento) : null,
        selado_promessa: selado_promessa !== undefined ? selado_promessa : null,
        ano_batismo: ano_batismo !== undefined && ano_batismo !== '' && ano_batismo !== null ? Number(ano_batismo) : null,
        perfil_id,
        comum_congregacao_id: comum_congregacao_id || null,
        ativo: ativo !== undefined ? ativo : true,
      });

      res.status(201).json({
        success: true,
        message: 'Usuário cadastrado com sucesso!',
        data: created,
      });
    } catch (error: any) {
      console.error('[UsuarioController.create] Erro:', error);
      res.status(400).json({
        success: false,
        message: error.message || 'Falha ao cadastrar usuário.',
      });
    }
  }

  /**
   * PUT /api/usuarios/:id
   * Atualiza dados de um usuário (apenas administradores; sem mass assignment de senha_hash)
   */
  async update(req: Request, res: Response): Promise<void> {
    try {
      const caller = await resolveCallerScope(req);
      if (!caller || !caller.isAdminAny) {
        res.status(403).json({
          success: false,
          message: 'Acesso negado: apenas administradores podem editar usuários.',
        });
        return;
      }

      const { id } = req.params;
      const existing = await usuarioService.getById(id);
      if (!existing) {
        res.status(404).json({ success: false, message: `Usuário com ID '${id}' não encontrado.` });
        return;
      }

      if (caller.isSetorAdmin && !isUserInCallerSector(caller, existing)) {
        res.status(403).json({
          success: false,
          message: 'Acesso negado: você só pode editar usuários do seu setor.',
        });
        return;
      }

      if (caller.isSetorAdmin && req.body.perfil_id) {
        const targetPerfil = await perfilService.getById(req.body.perfil_id);
        if (targetPerfil?.nivel_acesso === 'global') {
          res.status(403).json({
            success: false,
            message: 'Acesso negado: administrador setorial não pode atribuir perfil de nível global.',
          });
          return;
        }
      }

      // Whitelist explicita de campos permitidos (bloqueia mass assignment de senha_hash)
      const {
        nome_completo,
        email,
        celular,
        cargo_ministerio,
        data_apresentacao,
        data_nascimento,
        ano_casamento,
        selado_promessa,
        ano_batismo,
        perfil_id,
        comum_congregacao_id,
        ativo,
      } = req.body;

      const updated = await usuarioService.update(id, {
        nome_completo,
        email,
        celular,
        cargo_ministerio,
        data_apresentacao,
        data_nascimento,
        ano_casamento,
        selado_promessa,
        ano_batismo,
        perfil_id,
        comum_congregacao_id,
        ativo,
      });

      res.status(200).json({
        success: true,
        message: 'Usuário atualizado com sucesso!',
        data: updated,
      });
    } catch (error: any) {
      console.error('[UsuarioController.update] Erro:', error);
      res.status(400).json({
        success: false,
        message: error.message || 'Falha ao atualizar usuário.',
      });
    }
  }

  /**
   * DELETE /api/usuarios/:id
   * Remove um usuário (apenas administradores)
   */
  async delete(req: Request, res: Response): Promise<void> {
    try {
      const caller = await resolveCallerScope(req);
      if (!caller || !caller.isAdminAny) {
        res.status(403).json({
          success: false,
          message: 'Acesso negado: apenas administradores podem excluir usuários.',
        });
        return;
      }

      const { id } = req.params;
      const existing = await usuarioService.getById(id);
      if (!existing) {
        res.status(404).json({ success: false, message: `Usuário com ID '${id}' não encontrado.` });
        return;
      }

      if (caller.isSetorAdmin && !isUserInCallerSector(caller, existing)) {
        res.status(403).json({
          success: false,
          message: 'Acesso negado: você só pode excluir usuários do seu setor.',
        });
        return;
      }

      await usuarioService.delete(id);

      res.status(200).json({
        success: true,
        message: 'Usuário removido com sucesso.',
      });
    } catch (error: any) {
      console.error('[UsuarioController.delete] Erro:', error);
      res.status(400).json({
        success: false,
        message: error.message || 'Falha ao remover usuário.',
      });
    }
  }

  /**
   * GET /api/usuarios/meta/perfis
   * Lista perfis de acesso disponíveis
   */
  async listPerfis(_req: Request, res: Response): Promise<void> {
    try {
      const result = await perfilService.listAll();
      res.status(200).json({
        success: true,
        data: result.data,
        isFallback: result.isFallback,
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        message: 'Erro ao carregar perfis de acesso.',
      });
    }
  }

  /**
   * POST /api/usuarios/:id/reset-password
   * Redefine a senha do usuário para 'padrao123' e marca trocar_senha_proximo_login = true (apenas administradores)
   */
  async resetPassword(req: Request, res: Response): Promise<void> {
    try {
      const caller = await resolveCallerScope(req);
      if (!caller || !caller.isAdminAny) {
        res.status(403).json({
          success: false,
          message: 'Acesso negado: apenas administradores podem resetar senhas.',
        });
        return;
      }

      const { id } = req.params;
      const existing = await usuarioService.getById(id);
      if (!existing) {
        res.status(404).json({ success: false, message: `Usuário com ID '${id}' não encontrado.` });
        return;
      }

      if (caller.isSetorAdmin && !isUserInCallerSector(caller, existing)) {
        res.status(403).json({
          success: false,
          message: 'Acesso negado: você só pode resetar senhas de usuários do seu setor.',
        });
        return;
      }

      const updated = await usuarioService.resetPassword(id);

      res.status(200).json({
        success: true,
        message: 'Senha resetada com sucesso! No próximo acesso, o usuário será obrigado a cadastrar uma nova senha.',
        data: updated,
      });
    } catch (error: any) {
      console.error('[UsuarioController.resetPassword] Erro:', error);
      res.status(400).json({
        success: false,
        message: error.message || 'Falha ao resetar senha.',
      });
    }
  }
}

export const usuarioController = new UsuarioController();
