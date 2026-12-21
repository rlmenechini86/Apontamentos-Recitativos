import { Request, Response, NextFunction } from 'express';
import { supabase } from '../config/supabase.js';

export interface CallerScope {
  userId: string;
  email: string;
  perfilId: string;
  perfilNome: string;
  nivelAcesso: 'global' | 'setor' | 'comum';
  isGlobalAdmin: boolean;
  isSetorAdmin: boolean;
  isAdminAny: boolean;
  comumId: string | null;
  setorId: string | null;
  setorNome: string | null;
}

/**
 * Resolve o escopo real do usuario autenticado consultando o banco de dados
 * (nunca confia apenas em dados do cliente).
 */
export async function resolveCallerScope(req: Request): Promise<CallerScope | null> {
  if (!req.user?.userId) return null;

  const { data: dbUser, error } = await supabase
    .from('usuarios')
    .select(`
      id,
      email,
      ativo,
      perfil_id,
      comum_congregacao_id,
      perfis:perfil_id (
        id,
        nome,
        nivel_acesso
      ),
      comum_congregacao:comum_congregacao_id (
        id,
        setor_id,
        setor_pertencente
      )
    `)
    .eq('id', req.user.userId)
    .single();

  if (error || !dbUser || !dbUser.ativo) {
    return null;
  }

  const perfil: any = Array.isArray(dbUser.perfis) ? dbUser.perfis[0] : dbUser.perfis;
  const comum: any = Array.isArray(dbUser.comum_congregacao) ? dbUser.comum_congregacao[0] : dbUser.comum_congregacao;

  const perfilNome = String(perfil?.nome || req.user.perfilNome || '');
  const roleLower = perfilNome.toLowerCase().trim();
  const rawNivel = perfil?.nivel_acesso;

  let nivelAcesso: 'global' | 'setor' | 'comum' = 'comum';
  if (rawNivel === 'global' && !roleLower.includes('setor')) {
    nivelAcesso = 'global';
  } else if (rawNivel === 'setor' || roleLower.includes('setor')) {
    nivelAcesso = 'setor';
  } else if (roleLower === 'administrador') {
    nivelAcesso = 'global';
  }

  const isGlobalAdmin = nivelAcesso === 'global';
  const isSetorAdmin = nivelAcesso === 'setor';

  return {
    userId: dbUser.id,
    email: dbUser.email,
    perfilId: dbUser.perfil_id,
    perfilNome,
    nivelAcesso,
    isGlobalAdmin,
    isSetorAdmin,
    isAdminAny: isGlobalAdmin || isSetorAdmin,
    comumId: dbUser.comum_congregacao_id || null,
    setorId: comum?.setor_id || null,
    setorNome: comum?.setor_pertencente || null,
  };
}

/**
 * Retorna todos os IDs de comuns pertencentes a um setor (por setor_id ou setor_pertencente).
 */
export async function getSectorComumIds(caller: CallerScope): Promise<string[]> {
  if (caller.isGlobalAdmin) return [];
  if (!caller.setorId && !caller.setorNome) {
    return caller.comumId ? [caller.comumId] : [];
  }

  let query = supabase.from('comum_congregacao').select('id, setor_id, setor_pertencente');
  if (caller.setorId) {
    query = query.eq('setor_id', caller.setorId);
  } else if (caller.setorNome) {
    query = query.ilike('setor_pertencente', caller.setorNome);
  }

  const { data } = await query;
  const ids = (data || []).map((c: any) => c.id as string);
  if (caller.comumId && !ids.includes(caller.comumId)) {
    ids.push(caller.comumId);
  }
  return ids;
}

/**
 * Verifica se um comum_id alvo esta dentro do escopo permitido do usuario autenticado.
 */
export async function isComumAllowedForCaller(caller: CallerScope, targetComumId?: string | null): Promise<boolean> {
  if (caller.isGlobalAdmin) return true;
  if (!targetComumId) return false;
  if (caller.isSetorAdmin) {
    const allowedIds = await getSectorComumIds(caller);
    return allowedIds.includes(targetComumId);
  }
  return caller.comumId === targetComumId;
}

/**
 * Middleware Express para exigir perfil de Administrador (Global ou Setor)
 */
export function requireAdmin(globalOnly = false) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = await resolveCallerScope(req);
      if (!caller) {
        res.status(401).json({ success: false, message: 'Usuário não autenticado ou inativo.' });
        return;
      }
      if (globalOnly ? !caller.isGlobalAdmin : !caller.isAdminAny) {
        res.status(403).json({
          success: false,
          message: globalOnly
            ? 'Acesso negado: ação restrita ao Administrador Geral.'
            : 'Acesso negado: ação restrita a administradores.',
        });
        return;
      }
      next();
    } catch (err) {
      res.status(500).json({ success: false, message: 'Erro ao verificar permissões de acesso.' });
    }
  };
}

/**
 * Middleware Express para exigir Administrador ou CJM (bloqueia perfil Apontamento)
 */
export function requireAdminOrCjm() {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = await resolveCallerScope(req);
      if (!caller) {
        res.status(401).json({ success: false, message: 'Usuário não autenticado ou inativo.' });
        return;
      }
      const isCjm = caller.perfilNome.toLowerCase().includes('cjm');
      if (!caller.isAdminAny && !isCjm) {
        res.status(403).json({
          success: false,
          message: 'Acesso negado: você não tem permissão para esta operação.',
        });
        return;
      }
      next();
    } catch (err) {
      res.status(500).json({ success: false, message: 'Erro ao verificar permissões de acesso.' });
    }
  };
}
