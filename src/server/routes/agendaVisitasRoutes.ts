import { Router } from 'express';
import { supabase } from '../config/supabase.js';
import { resolveCallerScope, getSectorComumIds, isComumAllowedForCaller } from '../middleware/authorizationHelper.js';

const router = Router();

router.get('/', async (req, res) => {
  try {
    const caller = await resolveCallerScope(req);
    if (!caller) {
      return res.status(401).json({ error: 'Usuário não autenticado ou inativo.' });
    }

    let query = supabase
      .from('agenda_visitas')
      .select('*, comum_congregacao(id, nome, codigo, setor_id, setor_pertencente)')
      .order('data_visita', { ascending: true })
      .order('horario', { ascending: true });

    // Isolamento de enderecos pessoais por escopo (LGPD)
    if (caller.isSetorAdmin) {
      const allowedComuns = await getSectorComumIds(caller);
      if (allowedComuns.length === 0) {
        return res.json({ data: [] });
      }
      query = query.in('comum_id', allowedComuns);
    } else if (!caller.isGlobalAdmin) {
      if (!caller.comumId) {
        return res.json({ data: [] });
      }
      query = query.eq('comum_id', caller.comumId);
    }

    const { data, error } = await query;
    if (error) throw error;
    res.json({ data: data || [] });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/', async (req, res) => {
  try {
    const caller = await resolveCallerScope(req);
    if (!caller) {
      return res.status(401).json({ error: 'Usuário não autenticado ou inativo.' });
    }

    const { nome, endereco, horario, ponto_encontro, cor, data_visita, comum_id } = req.body;
    
    if (!nome || !data_visita) {
      return res.status(400).json({ error: 'Nome e data da visita são obrigatórios' });
    }

    const targetComumId = caller.isGlobalAdmin ? (comum_id || null) : (comum_id || caller.comumId);
    if (!caller.isGlobalAdmin && !(await isComumAllowedForCaller(caller, targetComumId))) {
      return res.status(403).json({ error: 'Acesso negado: congregação fora do seu escopo.' });
    }

    const { data, error } = await supabase
      .from('agenda_visitas')
      .insert([{ 
        nome, 
        endereco, 
        horario, 
        ponto_encontro, 
        cor, 
        data_visita,
        comum_id: targetComumId
      }])
      .select();

    if (error) throw error;
    res.status(201).json(data[0]);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/:id', async (req, res) => {
  try {
    const caller = await resolveCallerScope(req);
    if (!caller) {
      return res.status(401).json({ error: 'Usuário não autenticado ou inativo.' });
    }

    const { id } = req.params;
    const { data: existing } = await supabase.from('agenda_visitas').select('id, comum_id').eq('id', id).single();
    if (!existing) {
      return res.status(404).json({ error: 'Visita não encontrada.' });
    }
    if (!caller.isGlobalAdmin && !(await isComumAllowedForCaller(caller, existing.comum_id))) {
      return res.status(403).json({ error: 'Acesso negado: visita fora do seu escopo.' });
    }

    const { nome, endereco, horario, ponto_encontro, cor, data_visita, comum_id } = req.body;
    const targetComumId = caller.isGlobalAdmin ? (comum_id || null) : (comum_id || existing.comum_id);
    if (!caller.isGlobalAdmin && !(await isComumAllowedForCaller(caller, targetComumId))) {
      return res.status(403).json({ error: 'Acesso negado: congregação de destino fora do seu escopo.' });
    }
    
    const { data, error } = await supabase
      .from('agenda_visitas')
      .update({ 
        nome, 
        endereco, 
        horario, 
        ponto_encontro, 
        cor, 
        data_visita,
        comum_id: targetComumId
      })
      .eq('id', id)
      .select();

    if (error) throw error;
    res.json(data[0]);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const caller = await resolveCallerScope(req);
    if (!caller) {
      return res.status(401).json({ error: 'Usuário não autenticado ou inativo.' });
    }

    const { id } = req.params;
    const { data: existing } = await supabase.from('agenda_visitas').select('id, comum_id').eq('id', id).single();
    if (!existing) {
      return res.status(404).json({ error: 'Visita não encontrada.' });
    }
    if (!caller.isGlobalAdmin && !(await isComumAllowedForCaller(caller, existing.comum_id))) {
      return res.status(403).json({ error: 'Acesso negado: visita fora do seu escopo.' });
    }

    const { error } = await supabase
      .from('agenda_visitas')
      .delete()
      .eq('id', id);

    if (error) throw error;
    res.json({ message: 'Visita deletada com sucesso' });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
