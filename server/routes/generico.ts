/**
 * DMC:    VIZ-00-00-00-500B
 * Título: Núcleo › API › CRUD genérico (obras, fornecedores, cotações)
 * BREX:   VIZ-00-00-00-022A
 *
 * (Notificações saíram daqui — têm rota própria, filtrada por quem está
 * logado: ver `notificacoes.ts`.) As tabelas que o cliente trata como "lista simples" (sem
 * sub-coleção aninhada, sem numeração especial) usam o mesmo CRUD —
 * `id` sempre vem do cliente (`gerarId()`), nunca gerado aqui.
 * `camposData` marca quais colunas são timestamp, pra virar Date antes
 * do INSERT/UPDATE (o cliente manda string ISO) e voltar a ser string
 * ISO na resposta (o Drizzle devolve `Date`, o tipo do cliente é `string`).
 */
import { Router, type Request, type Response } from 'express';
import { eq } from 'drizzle-orm';
import type { PgTable, PgColumn } from 'drizzle-orm/pg-core';
import { db } from '../db/client';
import { exigirSessao } from '../auth';

function paraLinha(dados: Record<string, unknown>, camposData: readonly string[]): Record<string, unknown> {
  const linha = { ...dados };
  for (const campo of camposData) {
    if (typeof linha[campo] === 'string') linha[campo] = new Date(linha[campo] as string);
  }
  return linha;
}

function paraCliente(linha: Record<string, unknown>, camposData: readonly string[], camposNumero: readonly string[]): Record<string, unknown> {
  const resultado = { ...linha };
  for (const campo of camposData) {
    if (resultado[campo] instanceof Date) resultado[campo] = (resultado[campo] as Date).toISOString();
  }
  // Coluna `numeric` do Postgres chega como TEXTO ("150.00") — sem converter,
  // o cliente fazia `soma + frete` e concatenava ("9500" + "150.00").
  for (const campo of camposNumero) {
    if (typeof resultado[campo] === 'string') resultado[campo] = Number(resultado[campo]);
  }
  return resultado;
}

/** Express 4 não captura erro de handler `async` — responde 500 em vez de deixar a requisição pendurada. */
function seguro(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response) => {
    fn(req, res).catch((erro) => {
      console.error(`[crud] ${req.method} ${req.originalUrl} falhou`, erro);
      if (!res.headersSent) res.status(500).json({ erro: 'Falha ao gravar no banco.' });
    });
  };
}

export function rotaCrud(
  tabela: PgTable,
  idColuna: PgColumn,
  camposData: readonly string[] = [],
  camposNumero: readonly string[] = [],
): Router {
  const router = Router();
  router.use(exigirSessao);

  router.get('/', seguro(async (_req, res) => {
    const linhas = await db.select().from(tabela);
    res.json(linhas.map((l) => paraCliente(l as Record<string, unknown>, camposData, camposNumero)));
  }));

  router.post('/', seguro(async (req, res) => {
    const linha = paraLinha(req.body, camposData);
    await db.insert(tabela).values(linha);
    res.status(201).json({ ok: true });
  }));

  router.patch('/:id', seguro(async (req, res) => {
    const linha = paraLinha(req.body, camposData);
    await db.update(tabela).set(linha).where(eq(idColuna, req.params.id));
    res.json({ ok: true });
  }));

  router.delete('/:id', seguro(async (req, res) => {
    await db.delete(tabela).where(eq(idColuna, req.params.id));
    res.json({ ok: true });
  }));

  return router;
}
