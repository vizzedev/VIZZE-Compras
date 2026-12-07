/**
 * DMC:    VIZ-00-00-00-500C
 * Título: Núcleo › API › Notificações (filtradas por quem está logado, lidas por pessoa)
 * BREX:   VIZ-00-00-00-022A
 *
 * Antes as notificações usavam o CRUD genérico: o servidor devolvia
 * TODAS pra todo mundo e o navegador filtrava, e "lida" era um único
 * flag por notificação — um comprador lendo marcava como lida pra todos
 * os outros. Agora:
 *   - o servidor só devolve o que é do usuário logado (`visivelPara`);
 *   - "lida" é por pessoa (`lidaPor`, lista de nomes), calculada aqui
 *     e devolvida como o mesmo booleano `lida` que o cliente já usava.
 *
 * Quem vê o quê:
 *   - `usuarioDestino` preenchido → só aquela pessoa;
 *   - senão, todo mundo do `perfilDestino`;
 *   - Master também vê as do Engenheiro (ele aprova — ver decisoes.md);
 *   - Encarregado só vê as das obras em que está alocado.
 *
 * `PATCH /:id` com `{ lida: true }` continua funcionando (é o que o
 * `createStore` manda) — marca como lida só pra quem chamou.
 */
import { Router, type Request, type Response } from 'express';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/client';
import { notificacoes, orcamentos } from '../db/schema';
import { exigirSessao, type Sessao } from '../auth';

export const rotaNotificacoes = Router();
rotaNotificacoes.use(exigirSessao);

const PERFIS_VALIDOS = new Set(['Engenheiro', 'Comprador', 'Encarregado', 'Master']);

function sessaoDe(req: Request): Sessao {
  return (req as Request & { sessao: Sessao }).sessao;
}

interface LinhaNotificacao {
  readonly perfilDestino: string;
  readonly usuarioDestino: string | null;
  readonly obraId: string | null;
}

export function visivelPara(sessao: Sessao, n: LinhaNotificacao): boolean {
  if (n.usuarioDestino) return n.usuarioDestino === sessao.nome;
  const perfilBate = n.perfilDestino === sessao.perfil || (sessao.perfil === 'Master' && n.perfilDestino === 'Engenheiro');
  if (!perfilBate) return false;
  if (sessao.perfil === 'Encarregado') return Boolean(n.obraId) && sessao.obrasIds.includes(n.obraId!);
  return true;
}

function lidaPara(sessao: Sessao, lidaPor: unknown): boolean {
  return Array.isArray(lidaPor) && (lidaPor.includes(sessao.nome) || lidaPor.includes('*'));
}

/** Express 4 não captura erro de handler `async` — sem isso, uma falha no banco derruba o processo inteiro. */
function seguro(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response) => {
    fn(req, res).catch((erro) => {
      console.error(`[notificacoes] ${req.method} ${req.originalUrl} falhou`, erro);
      if (!res.headersSent) res.status(500).json({ erro: 'Falha ao processar notificação.' });
    });
  };
}

async function marcarLida(id: string, nome: string): Promise<void> {
  await db
    .update(notificacoes)
    .set({
      lidaPor: sql`CASE WHEN ${notificacoes.lidaPor} @> to_jsonb(${nome}::text) THEN ${notificacoes.lidaPor}
                        ELSE ${notificacoes.lidaPor} || jsonb_build_array(${nome}::text) END`,
    })
    .where(eq(notificacoes.id, id));
}

rotaNotificacoes.get('/', seguro(async (req, res) => {
  const sessao = sessaoDe(req);
  const linhas = await db
    .select({
      id: notificacoes.id,
      perfilDestino: notificacoes.perfilDestino,
      usuarioDestino: notificacoes.usuarioDestino,
      mensagem: notificacoes.mensagem,
      orcamentoId: notificacoes.orcamentoId,
      criadaEm: notificacoes.criadaEm,
      lidaPor: notificacoes.lidaPor,
      obraId: orcamentos.obraId,
    })
    .from(notificacoes)
    .leftJoin(orcamentos, eq(notificacoes.orcamentoId, orcamentos.id));

  res.json(
    linhas
      .filter((n) => visivelPara(sessao, n))
      .map((n) => ({
        id: n.id,
        perfilDestino: n.perfilDestino,
        usuarioDestino: n.usuarioDestino ?? undefined,
        mensagem: n.mensagem,
        orcamentoId: n.orcamentoId,
        criadaEm: n.criadaEm.toISOString(),
        lida: lidaPara(sessao, n.lidaPor),
      })),
  );
}));

rotaNotificacoes.post('/', seguro(async (req, res) => {
  const corpo = req.body as {
    id?: string; perfilDestino?: string; usuarioDestino?: string; mensagem?: string; orcamentoId?: string; criadaEm?: string;
  };
  if (!corpo.id || !corpo.mensagem || !corpo.orcamentoId || !corpo.perfilDestino || !PERFIS_VALIDOS.has(corpo.perfilDestino)) {
    res.status(400).json({ erro: 'Notificação incompleta.' });
    return;
  }
  const [orcamento] = await db.select({ id: orcamentos.id }).from(orcamentos).where(eq(orcamentos.id, corpo.orcamentoId));
  if (!orcamento) {
    // Orçamento excluído nesse meio tempo — não há o que notificar (e a FK recusaria o INSERT).
    res.status(204).end();
    return;
  }
  await db.insert(notificacoes).values({
    id: corpo.id,
    perfilDestino: corpo.perfilDestino,
    usuarioDestino: corpo.usuarioDestino || null,
    mensagem: corpo.mensagem,
    orcamentoId: corpo.orcamentoId,
    criadaEm: corpo.criadaEm ? new Date(corpo.criadaEm) : new Date(),
    lidaPor: [],
  });
  res.status(201).json({ ok: true });
}));

rotaNotificacoes.patch('/:id', seguro(async (req, res) => {
  if ((req.body as { lida?: boolean }).lida === true) {
    await marcarLida(String(req.params.id), sessaoDe(req).nome);
  }
  res.json({ ok: true });
}));
