/**
 * DMC:    VIZ-30-30-00-400A
 * Título: Requisição e cotação › Comparativo de preços
 * BREX:   VIZ-00-00-00-022A
 *
 * O comprador pode trocar manualmente o fornecedor escolhido por item
 * (coluna "Escolha"), em vez de aceitar sempre o mais barato sugerido
 * — pedido do usuário. Lê a obra direto do orçamento (`:orcamentoId`),
 * já preenchida desde a requisição. "Montar orçamento" só roda uma
 * vez — depois disso, os ajustes finais (fornecedor, frete) são feitos
 * na própria tela do orçamento, que já tem esse editor. Exceção: com a
 * versão ainda em rascunho, "Atualizar orçamento com estas cotações"
 * regrava na versão os preços de todos os fornecedores (para cotações
 * importadas depois de montar chegarem ao orçamento e ao PDF).
 *
 * Forma de pagamento por fornecedor (pedido do usuário): opção fixa +
 * texto livre (`CampoFormaPagamento`), gravada na própria cotação ao
 * digitar e copiada para a versão ao montar o orçamento — é o que vai
 * pro PDF do cliente. Sem nada preenchido, sugere a forma do cadastro
 * do fornecedor. Se o orçamento já foi montado e ainda está em
 * rascunho, mudar aqui também atualiza a versão atual.
 */
import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { AppShell } from '@/components/ui/AppShell';
import { EtapasPipeline } from '@/components/ui/EtapasPipeline';
import { CarregandoPagina } from '@/components/ui/CarregandoPagina';
import { CampoFormaPagamento } from '@/components/ui/CampoFormaPagamento';
import { card, input, btnPrimary, btnSoft, formatMoeda } from '@/components/ui/styles';
import {
  agora, avancarEtapa, cotacoesImportadasStore, descreverFormaPagamento, fornecedoresStore, orcamentosStore, versaoAtual,
  type CotacaoImportada, type FormaPagamento,
} from '@/lib/mockData';
import { useLista } from '@/lib/store';
import { podeVerEtapa, useSessao } from '@/lib/auth';
import { freteDosEscolhidos, itensDaVersao, montarComparativo, rotulosFornecedores, totalComEscolhas, totalPorFornecedor } from '../logic';

export function ComparativoPage() {
  const { orcamentoId } = useParams();
  const navigate = useNavigate();
  const sessao = useSessao();
  useLista(orcamentosStore);
  const fornecedoresCadastrados = useLista(fornecedoresStore);
  const orcamento = orcamentoId ? orcamentosStore.obter(orcamentoId) : undefined;
  const todasCotacoes = useLista(cotacoesImportadasStore);
  const cotacoes = todasCotacoes.filter((c) => c.orcamentoId === orcamentoId);
  const linhas = montarComparativo(cotacoes, orcamento?.itensRequisicao.map((i) => i.descricao) ?? []);
  const totais = totalPorFornecedor(cotacoes);
  const rotulos = rotulosFornecedores(cotacoes);
  const rotuloDe = (cotacao: CotacaoImportada) => rotulos.get(cotacao.id) ?? cotacao.fornecedorNome;
  const fornecedores = cotacoes.map(rotuloDe);
  const [escolhas, setEscolhas] = useState<ReadonlyMap<string, string>>(new Map());

  if (!orcamento && orcamentosStore.carregando()) return <CarregandoPagina />;
  if (!orcamento || !podeVerEtapa(sessao, orcamento.etapa)) {
    return <Navigate to="/obras" replace />;
  }

  const jaMontado = orcamento.versoes.length > 0;
  const versaoEmRascunho = jaMontado && versaoAtual(orcamento).status === 'rascunho';
  const etapaObraEditavel = sessao?.perfil !== 'Encarregado' && (!jaMontado || versaoEmRascunho);

  /** O que já foi escolhido na cotação; senão, a forma do cadastro do fornecedor como sugestão. */
  function formaPagamentoDe(cotacao: CotacaoImportada): FormaPagamento | null {
    if (cotacao.formaPagamento) return cotacao.formaPagamento;
    const cadastro = fornecedoresCadastrados.find((f) => f.id === cotacao.fornecedorId);
    return cadastro?.formaPagamento ? { forma: cadastro.formaPagamento, detalhe: '' } : null;
  }

  function mudarFormaPagamento(cotacao: CotacaoImportada, valor: FormaPagamento) {
    cotacoesImportadasStore.atualizar(cotacao.id, { formaPagamento: valor });
    if (versaoEmRascunho) {
      const atual = versaoAtual(orcamento!);
      const novasVersoes = orcamento!.versoes.map((v, i) =>
        i === orcamento!.versoes.length - 1
          ? { ...v, formasPagamento: { ...(atual.formasPagamento ?? {}), [rotuloDe(cotacao)]: valor } }
          : v,
      );
      orcamentosStore.atualizar(orcamento!.id, { versoes: novasVersoes });
    }
  }

  function escolherFornecedor(item: string, fornecedor: string) {
    setEscolhas((atual) => {
      const novo = new Map(atual);
      novo.set(item, fornecedor);
      return novo;
    });
  }

  function montarOrcamento() {
    // Só o frete de quem ficou com algum item (ver `freteDosEscolhidos`).
    const itens = itensDaVersao(linhas, escolhas);
    const frete = freteDosEscolhidos(cotacoes, itens);
    const formasPagamento: Record<string, FormaPagamento> = {};
    for (const cotacao of cotacoes) {
      const forma = formaPagamentoDe(cotacao);
      if (forma) formasPagamento[rotuloDe(cotacao)] = forma;
    }
    orcamentosStore.atualizar(orcamento!.id, {
      mapaMontadoEm: agora(),
      etapa: avancarEtapa(orcamento!.etapa, 'rascunho'),
      versoes: [
        {
          versao: 1,
          status: 'rascunho',
          criadaEm: agora(),
          frete,
          totaisPorFornecedor: Object.fromEntries(totais),
          formasPagamento,
          itens,
        },
      ],
    });
    navigate(`/orcamento/${orcamento!.id}`);
  }

  /**
   * Rascunho já montado: regrava na versão atual os preços de TODOS os
   * fornecedores (inclusive cotações importadas depois de montar), sem
   * criar versão nova. Mantém as escolhas de fornecedor e a
   * forma de pagamento já ajustados na tela do orçamento. Frete: se ainda
   * é o calculado automaticamente (soma de todas as cotações, regra antiga),
   * recalcula só com os fornecedores escolhidos; se foi digitado à mão, fica.
   */
  function atualizarRascunho() {
    const atual = versaoAtual(orcamento!);
    const itens = itensDaVersao(linhas, escolhas, atual.itens);
    const freteRegraAntiga = cotacoes.reduce((soma, c) => soma + (Number(c.frete) || 0), 0);
    const freteAutomatico = Math.abs(atual.frete - freteRegraAntiga) < 0.005 || Math.abs(atual.frete - freteDosEscolhidos(cotacoes, atual.itens)) < 0.005;
    const frete = freteAutomatico ? freteDosEscolhidos(cotacoes, itens) : atual.frete;
    const formasPagamento: Record<string, FormaPagamento> = { ...(atual.formasPagamento ?? {}) };
    for (const cotacao of cotacoes) {
      const forma = formaPagamentoDe(cotacao);
      if (forma && !formasPagamento[rotuloDe(cotacao)]) formasPagamento[rotuloDe(cotacao)] = forma;
    }
    const novasVersoes = orcamento!.versoes.map((v, i) =>
      i === orcamento!.versoes.length - 1
        ? { ...v, totaisPorFornecedor: Object.fromEntries(totais), formasPagamento, itens, frete }
        : v,
    );
    orcamentosStore.atualizar(orcamento!.id, { versoes: novasVersoes });
    navigate(`/orcamento/${orcamento!.id}`);
  }

  if (cotacoes.length === 0) {
    return (
      <AppShell active="obras" backTo={`/mapas-cotacao/${orcamento.id}`} backLabel="Mapa de cotação" title="Comparativo de preços">
        <EtapasPipeline orcamento={orcamento} atual="comparativo" etapaObraEditavel={etapaObraEditavel} />
        <div className={card}>
          <p className="m-0 mb-3 text-sm text-texto-suave">Nenhuma cotação importada ainda — importe pelo menos uma no mapa de cotação.</p>
          <Link to={`/mapas-cotacao/${orcamento.id}/importar`} className={btnSoft}>Importar cotação</Link>
        </div>
      </AppShell>
    );
  }

  const formasEditaveis = !jaMontado || versaoEmRascunho;

  return (
    <AppShell active="obras" backTo={`/mapas-cotacao/${orcamento.id}`} backLabel="Mapa de cotação" title={`Comparativo de preços — Orçamento ${orcamento.codigo}`}>
      <EtapasPipeline orcamento={orcamento} atual="comparativo" etapaObraEditavel={etapaObraEditavel} />
      <div className="flex flex-wrap gap-5">
        <div className="flex flex-[3] flex-col gap-5" style={{ minWidth: 420 }}>
          <div className={card}>
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="text-xs text-texto-suave">
                  <th className="pb-2 text-left font-normal">Item</th>
                  {fornecedores.map((nome) => (
                    <th key={nome} className="pb-2 text-left font-normal">{nome}</th>
                  ))}
                  <th className="pb-2 text-left font-normal">Escolha</th>
                </tr>
              </thead>
              <tbody>
                {linhas.map((linha) => {
                  const escolhido = escolhas.get(linha.item) ?? linha.fornecedorSugerido;
                  return (
                    <tr key={linha.item}>
                      <td className="py-1.5 pr-2 text-texto">{linha.item}</td>
                      {fornecedores.map((nome) => {
                        const valor = linha.porFornecedor.get(nome);
                        const sugerido = nome === linha.fornecedorSugerido;
                        return (
                          <td key={nome} className="py-1.5 pr-2">
                            <div className={sugerido ? 'rounded-xl bg-primaria-fundo px-3 py-2' : 'rounded-xl border border-borda px-3 py-2'}>
                              {valor !== undefined ? formatMoeda(valor) : '—'}
                              {sugerido && <div className="text-xs text-primaria">sugerido</div>}
                            </div>
                          </td>
                        );
                      })}
                      <td className="py-1.5 pr-2">
                        <select className={input} value={escolhido} onChange={(e) => escolherFornecedor(linha.item, e.target.value)}>
                          {Array.from(linha.porFornecedor.keys()).map((nome) => (
                            <option key={nome} value={nome}>{nome}</option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
                <tr className="text-texto-suave">
                  <td className="py-1.5 text-xs">Frete</td>
                  {cotacoes.map((c) => (
                    <td key={c.id} className="py-1.5 text-xs">{formatMoeda(Number(c.frete) || 0)}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>

          <div className={card}>
            <div className="mb-1 text-sm font-bold text-texto">Forma de pagamento por fornecedor</div>
            <p className="mb-3 mt-0 text-xs text-texto-suave">
              Aparece para o cliente no PDF do orçamento. Escolha uma opção e, se quiser, descreva as condições.
            </p>
            <div className="flex flex-col gap-3">
              {cotacoes.map((cotacao) => (
                <div key={cotacao.id} className="flex flex-wrap items-center gap-3 border-b border-borda pb-3 last:border-0 last:pb-0">
                  <div className="w-40 flex-none text-sm font-bold text-texto">{rotuloDe(cotacao)}</div>
                  <div className="min-w-[280px] flex-1">
                    {formasEditaveis ? (
                      <CampoFormaPagamento
                        idBase={`pagamento-${cotacao.id}`}
                        valor={formaPagamentoDe(cotacao)}
                        onChange={(valor) => mudarFormaPagamento(cotacao, valor)}
                      />
                    ) : (
                      <span className="text-sm text-texto-suave">
                        {descreverFormaPagamento(versaoAtual(orcamento).formasPagamento?.[rotuloDe(cotacao)]) ?? 'não informada'}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {!formasEditaveis && (
              <p className="m-0 mt-3 text-xs text-texto-suave">Orçamento já enviado para aprovação — a forma de pagamento ficou congelada na versão.</p>
            )}
          </div>
        </div>

        <div className="flex flex-1 flex-col gap-3" style={{ minWidth: 220 }}>
          {Array.from(totais.entries()).map(([nome, total]) => (
            <div key={nome} className={card}>
              <div className="text-xs text-texto-suave">Total {nome}</div>
              <div className="text-base font-bold text-texto">{formatMoeda(total)}</div>
            </div>
          ))}
          <div className="rounded-card bg-primaria-fundo p-4">
            <div className="text-xs text-primaria">Total selecionado (itens mesclados)</div>
            <div className="text-xl font-bold text-primaria">{formatMoeda(totalComEscolhas(linhas, escolhas))}</div>
          </div>
          {jaMontado ? (
            <div className={card}>
              <p className="m-0 mb-3 text-xs text-texto-suave">Orçamento já montado — ajuste fornecedor e frete na tela do orçamento.</p>
              {versaoEmRascunho && (
                <>
                  <button className={`${btnSoft} mb-2 block w-full text-center`} onClick={atualizarRascunho}>
                    Atualizar orçamento com estas cotações
                  </button>
                  <p className="m-0 mb-3 text-[11px] text-texto-suave">
                    Leva para o orçamento (e o PDF) os preços de todos os fornecedores acima, inclusive cotações importadas depois de montar.
                  </p>
                </>
              )}
              <Link to={`/orcamento/${orcamento.id}`} className={`${btnPrimary} block text-center`}>
                Ir para o orçamento
              </Link>
            </div>
          ) : (
            <button className={btnPrimary} onClick={montarOrcamento}>
              Montar orçamento com estas escolhas
            </button>
          )}
        </div>
      </div>
    </AppShell>
  );
}
