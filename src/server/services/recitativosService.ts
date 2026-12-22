import { supabase } from '../config/supabase.js';
import { Recitativo, CreateRecitativoDTO, UpdateRecitativoDTO } from '../types/index.js';

export interface RecitativosQueryFilter {
  comumIds?: string[];
  dateFrom?: string;
  dateTo?: string;
}

const LIGHT_RECITATIVO_SELECT = 'id, data, comum_id, mocos, mocas, meninos, meninas, total, cadastrado_por';

export class RecitativosService {
  async getAll(filter?: RecitativosQueryFilter): Promise<{ data: Recitativo[]; source: string }> {
    try {
      if (filter?.comumIds && filter.comumIds.length === 0) {
        return { data: [], source: 'supabase' };
      }

      const batchSize = 1000;

      const buildQuery = (withCount = false) => {
        let q = supabase
          .from('recitativos')
          .select(LIGHT_RECITATIVO_SELECT, withCount ? { count: 'exact' } : undefined)
          .order('data', { ascending: false })
          .order('id', { ascending: true });

        if (filter?.comumIds && filter.comumIds.length > 0) {
          if (filter.comumIds.length === 1) {
            q = q.eq('comum_id', filter.comumIds[0]);
          } else {
            q = q.in('comum_id', filter.comumIds);
          }
        }
        if (filter?.dateFrom) q = q.gte('data', filter.dateFrom);
        if (filter?.dateTo) q = q.lte('data', filter.dateTo);
        return q;
      };

      // Primeira pagina + total exato em 1 unica ida ao banco
      const firstPage = await buildQuery(true).range(0, batchSize - 1);
      if (firstPage.error) throw new Error(firstPage.error.message);

      const firstRows = (firstPage.data as unknown as Recitativo[]) || [];
      const totalCount = firstPage.count ?? firstRows.length;

      if (firstRows.length < batchSize || totalCount <= batchSize) {
        return { data: firstRows, source: 'supabase' };
      }

      // Buscar paginas restantes em paralelo (lotes de 6) ao inves de sequencial
      const totalPages = Math.ceil(totalCount / batchSize);
      const pageRanges: [number, number][] = [];
      for (let p = 1; p < totalPages; p++) {
        pageRanges.push([p * batchSize, (p + 1) * batchSize - 1]);
      }

      const allData: Recitativo[] = [...firstRows];
      const concurrency = 6;
      for (let i = 0; i < pageRanges.length; i += concurrency) {
        const chunk = pageRanges.slice(i, i + concurrency);
        const results = await Promise.all(
          chunk.map(([from, to]) => buildQuery(false).range(from, to))
        );
        for (const res of results) {
          if (res.error) throw new Error(res.error.message);
          if (res.data && res.data.length > 0) {
            allData.push(...(res.data as unknown as Recitativo[]));
          }
        }
      }

      return { data: allData, source: 'supabase' };
    } catch (err: any) {
      console.error('[RecitativosService] Exceção na listagem:', err.message);
      throw err;
    }
  }

  async create(dto: CreateRecitativoDTO): Promise<Recitativo> {
    if (!dto.data) throw new Error('Data é obrigatória');
    if (!dto.comum_id) throw new Error('Comum Congregação é obrigatória');

    try {
      const sanitized: Record<string, any> = {
        data: dto.data,
        comum_id: dto.comum_id,
        mocos: Number(dto.mocos) || 0,
        mocas: Number(dto.mocas) || 0,
        meninos: Number(dto.meninos) || 0,
        meninas: Number(dto.meninas) || 0,
      };
      if (dto.cadastrado_por !== undefined) {
        sanitized.cadastrado_por = dto.cadastrado_por || null;
      }

      const { data, error } = await supabase
        .from('recitativos')
        .insert([sanitized])
        .select(`
          *,
          comum_congregacao:comum_id (id, codigo, nome),
          usuario:cadastrado_por (id, nome_completo)
        `)
        .single();

      if (error) throw new Error(error.message);
      return data as unknown as Recitativo;
    } catch (err: any) {
      console.error('[RecitativosService] Exceção na criação:', err.message);
      throw err;
    }
  }

  async update(id: string, dto: UpdateRecitativoDTO): Promise<Recitativo> {
    try {
      const sanitized: Record<string, any> = {
        updated_at: new Date().toISOString()
      };

      if (dto.data !== undefined) sanitized.data = dto.data;
      if (dto.comum_id !== undefined) sanitized.comum_id = dto.comum_id;
      if (dto.mocos !== undefined) sanitized.mocos = Number(dto.mocos) || 0;
      if (dto.mocas !== undefined) sanitized.mocas = Number(dto.mocas) || 0;
      if (dto.meninos !== undefined) sanitized.meninos = Number(dto.meninos) || 0;
      if (dto.meninas !== undefined) sanitized.meninas = Number(dto.meninas) || 0;
      if (dto.cadastrado_por !== undefined) sanitized.cadastrado_por = dto.cadastrado_por || null;

      const { data, error } = await supabase
        .from('recitativos')
        .update(sanitized)
        .eq('id', id)
        .select(`
          *,
          comum_congregacao:comum_id (id, codigo, nome),
          usuario:cadastrado_por (id, nome_completo)
        `)
        .single();

      if (error) throw new Error(error.message);
      return data as unknown as Recitativo;
    } catch (err: any) {
      console.error('[RecitativosService] Exceção na atualização:', err.message);
      throw err;
    }
  }

  async getById(id: string): Promise<Recitativo | null> {
    try {
      const { data, error } = await supabase
        .from('recitativos')
        .select(`
          *,
          comum_congregacao:comum_id (id, codigo, nome),
          usuario:cadastrado_por (id, nome_completo)
        `)
        .eq('id', id)
        .single();

      if (error) return null;
      return data as unknown as Recitativo;
    } catch (err: any) {
      console.error('[RecitativosService] Exceção ao buscar por ID:', err.message);
      return null;
    }
  }

  async delete(id: string): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('recitativos')
        .delete()
        .eq('id', id);

      if (error) throw new Error(error.message);
      return true;
    } catch (err: any) {
      console.error('[RecitativosService] Exceção na exclusão:', err.message);
      throw err;
    }
  }
}
