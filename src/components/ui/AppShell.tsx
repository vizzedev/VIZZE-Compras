/**
 * DMC:    VIZ-00-00-00-400B
 * Título: Núcleo › Menu de navegação persistente + voltar + notificações
 * BREX:   VIZ-00-00-00-022A
 *
 * Usado por toda tela logada. `active` destaca o item do menu atual;
 * `backTo`/`backLabel` mostram o link de voltar, quando a tela tem um
 * "pai" natural na navegação (ex.: Editar obra volta para Obras). Os
 * links "Usuários" e "Painel" só aparecem para Master; "Fornecedores"
 * não aparece para Encarregado — esse perfil só cria requisição e dá
 * recebimento de material, não administra cadastro de fornecedor. O
 * sino mostra as notificações de quem está logado (o servidor filtra —
 * ver server/routes/notificacoes.ts), atualizadas sozinhas a cada 30 s
 * — clicar marca como lida (só pra você) e abre o pedido na etapa certa.
 */
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { authStore, useSessao } from '@/lib/auth';
import { btnPrimary } from '@/components/ui/styles';
import { criarOrcamento, notificacoesStore, orcamentosStore, rotaDoOrcamento } from '@/lib/mockData';
import { useLista } from '@/lib/store';
import logoIcone from '@/assets/logo-vizze-icone.png';

/** De quanto em quanto tempo o sino pergunta ao servidor se chegou notificação nova. */
const INTERVALO_NOTIFICACOES_MS = 30_000;

function formatarQuando(iso: string): string {
  const data = new Date(iso);
  return data.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/**
 * Antes as notificações eram buscadas UMA vez, ao abrir o app: uma
 * notificação criada por outra pessoa (ex.: engenheiro reprovando) só
 * aparecia pro comprador depois de um F5. Agora recarrega ao montar
 * cada tela, a cada 30 s e quando a aba volta a ficar visível. Se
 * chegou notificação de um orçamento que esta aba ainda não conhece
 * (criado depois que ela abriu), recarrega os orçamentos também.
 */
function useNotificacoesAoVivo(ativo: boolean) {
  useEffect(() => {
    if (!ativo) return;
    let cancelado = false;
    async function atualizar() {
      await notificacoesStore.recarregar();
      if (cancelado) return;
      const desconhecido = notificacoesStore.listar().some((n) => !orcamentosStore.obter(n.orcamentoId));
      if (desconhecido && !orcamentosStore.carregando()) void orcamentosStore.recarregar();
    }
    function aoVoltarParaAba() {
      if (document.visibilityState === 'visible') void atualizar();
    }
    void atualizar();
    const intervalo = window.setInterval(() => void atualizar(), INTERVALO_NOTIFICACOES_MS);
    document.addEventListener('visibilitychange', aoVoltarParaAba);
    return () => {
      cancelado = true;
      window.clearInterval(intervalo);
      document.removeEventListener('visibilitychange', aoVoltarParaAba);
    };
  }, [ativo]);
}

type NavItem = 'obras' | 'fornecedores' | 'orcamentos' | 'usuarios' | 'painel';

interface AppShellProps {
  active?: NavItem;
  backTo?: string;
  backLabel?: string;
  title: string;
  children: React.ReactNode;
}

const NAV_LINKS: { key: NavItem; label: string; to: string }[] = [
  { key: 'obras', label: 'Obras', to: '/obras' },
  { key: 'fornecedores', label: 'Fornecedores', to: '/fornecedores' },
  { key: 'orcamentos', label: 'Orçamentos', to: '/orcamentos' },
];

export function AppShell({ active, backTo, backLabel, title, children }: AppShellProps) {
  const sessao = useSessao();
  const navigate = useNavigate();
  const notificacoes = useLista(notificacoesStore);
  const [notificacoesAbertas, setNotificacoesAbertas] = useState(false);
  const links = sessao?.perfil === 'Master'
    ? [...NAV_LINKS, { key: 'usuarios' as const, label: 'Usuários', to: '/usuarios' }, { key: 'painel' as const, label: 'Painel', to: '/painel' }]
    : sessao?.perfil === 'Encarregado'
      ? NAV_LINKS.filter((item) => item.key !== 'fornecedores')
      : NAV_LINKS;

  useNotificacoesAoVivo(Boolean(sessao));

  // O servidor já devolve só as notificações de quem está logado (ver
  // server/routes/notificacoes.ts) — aqui só ordena. O filtro antigo, por
  // `usuarioDestino === nome`, escondia do comprador tudo que fosse de um
  // pedido criado por outra pessoa (encarregado, master).
  const minhasNotificacoes = sessao ? [...notificacoes].sort((a, b) => b.criadaEm.localeCompare(a.criadaEm)) : [];
  const naoLidas = minhasNotificacoes.filter((n) => !n.lida).length;

  async function sair() {
    await authStore.sair();
    // recarga completa (não `navigate`): zera as stores em memória, senão o
    // próximo login nesta mesma aba reaproveitaria dados do usuário anterior
    // (mesma causa raiz do bug corrigido em LoginPage.tsx)
    window.location.href = '/login';
  }

  async function abrirNotificacao(id: string, orcamentoId: string, lida: boolean) {
    if (!lida) notificacoesStore.atualizar(id, { lida: true });
    setNotificacoesAbertas(false);
    // Orçamento criado depois que esta aba abriu ainda não está no cache — busca antes de navegar.
    if (!orcamentosStore.obter(orcamentoId)) await orcamentosStore.recarregar();
    const orcamento = orcamentosStore.obter(orcamentoId);
    navigate(orcamento ? rotaDoOrcamento(orcamento) : '/orcamentos');
  }

  function marcarTodasComoLidas() {
    for (const n of minhasNotificacoes) {
      if (!n.lida) notificacoesStore.atualizar(n.id, { lida: true });
    }
  }

  async function novoOrcamento() {
    const orcamento = await criarOrcamento(sessao?.nome ?? 'Comprador');
    navigate(`/requisicao/${orcamento.id}`);
  }

  return (
    <div className="min-h-screen bg-fundo print:bg-white">
      <header className="flex items-center justify-between bg-superficie px-8 py-4 shadow-card print:hidden">
        <div className="flex items-center gap-7">
          <span
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-black/85 p-2 backdrop-blur-md"
            aria-label="Vizze Compras"
          >
            <img src={logoIcone} alt="" className="h-full w-full object-contain" />
          </span>
          {links.map((item) => (
            <Link
              key={item.key}
              to={item.to}
              className={
                'rounded-full px-4 py-1.5 text-sm no-underline ' +
                (active === item.key
                  ? 'border border-black/10 bg-black/5 font-bold text-texto backdrop-blur-md'
                  : 'text-texto-suave')
              }
            >
              {item.label}
            </Link>
          ))}
        </div>
        <div className="flex items-center gap-4">
          <button onClick={novoOrcamento} className={btnPrimary}>
            + Novo orçamento
          </button>

          {sessao && (
            <div className="relative">
              <button
                onClick={() => setNotificacoesAbertas((aberto) => !aberto)}
                className="relative flex h-9 w-9 items-center justify-center rounded-full border border-black/10 bg-black/5 text-sm backdrop-blur-md"
                aria-label="Notificações"
              >
                🔔
                {naoLidas > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-erro px-1 text-[10px] font-bold text-white">
                    {naoLidas}
                  </span>
                )}
              </button>
              {notificacoesAbertas && (
                <div className="absolute right-0 top-11 z-10 w-96 overflow-hidden rounded-card bg-superficie shadow-card">
                  {minhasNotificacoes.length === 0 ? (
                    <p className="m-0 p-4 text-xs text-texto-suave">Nenhuma notificação por aqui.</p>
                  ) : (
                    <>
                      {naoLidas > 0 && (
                        <div className="flex justify-end border-b border-borda px-3 py-2">
                          <button onClick={marcarTodasComoLidas} className="text-xs font-medium text-texto-suave">
                            Marcar todas como lidas
                          </button>
                        </div>
                      )}
                      <div className="flex max-h-96 flex-col overflow-y-auto">
                        {minhasNotificacoes.map((n) => (
                          <button
                            key={n.id}
                            onClick={() => void abrirNotificacao(n.id, n.orcamentoId, n.lida)}
                            className={`border-b border-borda p-3 text-left text-xs last:border-0 ${n.lida ? 'text-texto-suave' : 'bg-primaria-fundo font-medium text-texto'}`}
                          >
                            <span className="block">{n.mensagem}</span>
                            <span className="mt-1 block text-[10px] text-texto-suave">{formatarQuando(n.criadaEm)}</span>
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          <span className="text-sm text-texto-suave">
            {sessao ? `${sessao.nome} · ${sessao.perfil}` : 'Visitante'}
          </span>
          {sessao && (
            <button
              onClick={sair}
              className="rounded-full border border-black/10 bg-black/5 px-3.5 py-1.5 text-xs font-medium text-texto backdrop-blur-md"
            >
              Sair
            </button>
          )}
        </div>
      </header>

      <main className="flex flex-col gap-5 p-8 print:p-0">
        {backTo && (
          <Link to={backTo} className="text-xs text-texto-suave no-underline print:hidden">
            &lt; {backLabel ?? 'Voltar'}
          </Link>
        )}
        <h1 className="m-0 text-2xl font-bold text-texto print:hidden">{title}</h1>
        {children}
      </main>
    </div>
  );
}
