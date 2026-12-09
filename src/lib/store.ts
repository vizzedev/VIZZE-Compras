/**
 * DMC:    VIZ-00-00-00-300B
 * Título: Núcleo › Store com persistência (cache local + sincronização em segundo plano)
 * BREX:   VIZ-00-00-00-022A
 *
 * "Local-first": toda leitura/escrita do componente é síncrona contra
 * uma cópia local (igual sempre foi) — o componente nem sabe que existe
 * rede. `adicionar`/`atualizar`/`remover` continuam retornando/mutando
 * na hora, e por baixo disparam a chamada pra `/api/<recurso>` sem o
 * chamador esperar (fire-and-forget, com retry simples em erro de
 * rede). Ao carregar o módulo, busca o estado atual do servidor uma vez
 * e substitui a lista local — é o que faz os dados sobreviverem a um
 * reinício do container (ver docs/decisoes.md, decisão de persistência).
 *
 * Isso troca sincronização em tempo real entre abas/usuários por
 * simplicidade: outra pessoa só vê a mudança no próximo recarregamento
 * dela. Aceitável pro tamanho de equipe que usa isso hoje — não serve
 * pra uso concorrente pesado sem uma camada de websocket por cima.
 *
 * Pré-condição de `atualizar`/`remover`: `id` existe na lista local —
 * chamar com um id inexistente é no-op silencioso, nunca lança.
 */
import { useSyncExternalStore } from 'react';
import { gerarId } from './id';
import { relatarSessaoInvalida } from './auth';

async function persistir(metodo: 'POST' | 'PATCH' | 'DELETE', url: string, corpo?: unknown): Promise<void> {
  try {
    const resposta = await fetch(url, {
      method: metodo,
      headers: corpo !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
      credentials: 'include',
    });
    if (resposta.status === 401) {
      relatarSessaoInvalida();
      return;
    }
    if (!resposta.ok) {
      console.error(`[store] ${metodo} ${url} falhou (${resposta.status}) — a mudança ficou só local até a próxima sincronização.`);
    }
  } catch (erro) {
    console.error(`[store] ${metodo} ${url} falhou (rede) — a mudança ficou só local até a próxima sincronização.`, erro);
  }
}

/** Grava e espera a resposta. Devolve `null` se deu certo, ou a mensagem de erro para mostrar na tela. */
async function gravarConfirmado(metodo: 'POST' | 'PATCH', url: string, corpo: unknown): Promise<string | null> {
  try {
    const resposta = await fetch(url, {
      method: metodo,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
      credentials: 'include',
    });
    if (resposta.status === 401) {
      relatarSessaoInvalida();
      return 'Sessão expirada — entre de novo.';
    }
    if (!resposta.ok) {
      const json = (await resposta.json().catch(() => ({}))) as { erro?: string };
      return json.erro ?? `O servidor não gravou (erro ${resposta.status}). Tente de novo.`;
    }
    return null;
  } catch {
    return 'Sem conexão com o servidor — tente de novo.';
  }
}

function createStore<T extends { id: string }>(recurso: string) {
  let itens: readonly T[] = [];
  let carregado = false;
  const listeners = new Set<() => void>();

  function emitir() {
    for (const listener of listeners) listener();
  }

  let carregamentoEmAndamento: Promise<void> | null = null;

  async function carregar() {
    try {
      const resposta = await fetch(`/api/${recurso}`, { credentials: 'include' });
      if (resposta.status === 401) {
        relatarSessaoInvalida();
      } else if (resposta.ok) {
        itens = await resposta.json();
      }
    } catch (erro) {
      console.error(`[store] falha ao carregar /api/${recurso}`, erro);
    } finally {
      carregado = true;
      emitir();
    }
  }
  void carregar();

  return {
    listar(): readonly T[] {
      return itens;
    },
    obter(id: string): T | undefined {
      return itens.find((item) => item.id === id);
    },
    carregando(): boolean {
      return !carregado;
    },
    /**
     * Busca de novo a lista do servidor e substitui o cache local — é o
     * que faz uma mudança feita por OUTRA pessoa (ex.: uma notificação
     * nova) aparecer sem precisar dar F5. Chamadas simultâneas
     * compartilham a mesma requisição.
     */
    recarregar(): Promise<void> {
      carregamentoEmAndamento ??= carregar().finally(() => {
        carregamentoEmAndamento = null;
      });
      return carregamentoEmAndamento;
    },
    /**
     * Exclusão que ESPERA o servidor confirmar (ao contrário de `remover`):
     * usada quando o servidor pode recusar por regra de perfil — sem
     * isso o item sumiria da tela e voltaria no próximo carregamento.
     * Devolve `null` se deu certo, ou a mensagem de erro.
     */
    async removerConfirmado(id: string): Promise<string | null> {
      try {
        const resposta = await fetch(`/api/${recurso}/${id}`, { method: 'DELETE', credentials: 'include' });
        if (resposta.status === 401) {
          relatarSessaoInvalida();
          return 'Sessão expirada.';
        }
        if (!resposta.ok) {
          const corpo = (await resposta.json().catch(() => ({}))) as { erro?: string };
          return corpo.erro ?? `Não foi possível excluir (erro ${resposta.status}).`;
        }
      } catch {
        return 'Sem conexão com o servidor — tente de novo.';
      }
      itens = itens.filter((item) => item.id !== id);
      emitir();
      return null;
    },
    /**
     * Inclusão que ESPERA o servidor gravar (ao contrário de `adicionar`).
     * Usada quando perder a gravação perde dado que o usuário não vê sumir
     * na hora — ex.: a cotação importada, que só desaparecia no próximo
     * F5 se o servidor recusasse. Devolve o item, ou a mensagem de erro.
     */
    async adicionarConfirmado(item: Omit<T, 'id'>): Promise<{ item: T } | { erro: string }> {
      const novo = { ...item, id: gerarId() } as T;
      const erro = await gravarConfirmado('POST', `/api/${recurso}`, novo);
      if (erro) return { erro };
      itens = [...itens, novo];
      emitir();
      return { item: novo };
    },
    /** Mesma ideia de `adicionarConfirmado`, para alteração. Devolve `null` se deu certo, ou a mensagem de erro. */
    async atualizarConfirmado(id: string, dados: Partial<Omit<T, 'id'>>): Promise<string | null> {
      const erro = await gravarConfirmado('PATCH', `/api/${recurso}/${id}`, dados);
      if (erro) return erro;
      itens = itens.map((item) => (item.id === id ? { ...item, ...dados } : item));
      emitir();
      return null;
    },
    adicionar(item: Omit<T, 'id'>): T {
      const novo = { ...item, id: gerarId() } as T;
      itens = [...itens, novo];
      emitir();
      void persistir('POST', `/api/${recurso}`, novo);
      return novo;
    },
    /**
     * Grava no servidor SEM colocar no cache local — pra itens que são
     * de OUTRA pessoa (ex.: notificação pro perfil Compras criada pelo
     * encarregado): se entrassem na lista local, apareceriam no sino de
     * quem enviou até o próximo recarregamento.
     */
    publicar(item: Omit<T, 'id'>): void {
      void persistir('POST', `/api/${recurso}`, { ...item, id: gerarId() });
    },
    /** Insere no cache local um item que o servidor já criou por uma rota dedicada (ex.: `criarOrcamento`, que precisa do código numerado de verdade) — não dispara POST, já está persistido. */
    inserirLocal(item: T) {
      itens = [...itens, item];
      emitir();
    },
    atualizar(id: string, dados: Partial<Omit<T, 'id'>>) {
      itens = itens.map((item) => (item.id === id ? { ...item, ...dados } : item));
      emitir();
      void persistir('PATCH', `/api/${recurso}/${id}`, dados);
    },
    remover(id: string) {
      itens = itens.filter((item) => item.id !== id);
      emitir();
      void persistir('DELETE', `/api/${recurso}/${id}`);
    },
    inscrever(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function useLista<T extends { id: string }>(store: ReturnType<typeof createStore<T>>): readonly T[] {
  return useSyncExternalStore(store.inscrever, store.listar);
}

export { createStore };
