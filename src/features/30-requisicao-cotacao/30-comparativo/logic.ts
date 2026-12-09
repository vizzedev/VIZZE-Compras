/**
 * DMC:    VIZ-30-30-00-200A
 * Título: Requisição e cotação › Comparativo › Lógica
 * BREX:   VIZ-00-00-00-022A
 *
 * Pré-condição: funciona com zero cotações (devolve lista vazia) — a
 * tela trata o estado vazio separadamente.
 * Invariante: cada item retornado aponta para o fornecedor com o menor
 * `subtotal` entre todas as cotações importadas para aquele item.
 *
 * Cada fornecedor escreve o mesmo item de um jeito ("Argamassa AC-III
 * 20kg" × "ARGAMASSA COLANTE ACIII 20KG"). Antes, o comparativo juntava
 * só descrições idênticas: cada grafia virava uma linha separada, com o
 * preço de um único fornecedor — que, sozinho, sempre aparecia como o
 * "sugerido", e os preços dos outros fornecedores sumiam daquele item
 * (bug do orçamento 0027). Agora cada item cotado é casado com o item da
 * requisição (ou com uma linha já aberta por outro fornecedor) antes de
 * agrupar — o mesmo casamento usado ao importar a cotação.
 */
import type { CotacaoImportada, ItemOrcamento } from '@/lib/mockData';
import { casarComItemRequisicao, mesmoItem } from '../20-leitura/casarItemRequisicao';

export interface LinhaComparativo {
  readonly item: string;
  readonly quantidade: number;
  readonly porFornecedor: ReadonlyMap<string, number>;
  readonly fornecedorSugerido: string;
}

/**
 * Nome de cada cotação na tabela. Duas cotações do mesmo fornecedor (ex.:
 * proposta revisada importada de novo) ganham "(2)", "(3)"... — antes
 * usavam a mesma chave e a segunda apagava os preços da primeira.
 */
export function rotulosFornecedores(cotacoes: readonly CotacaoImportada[]): ReadonlyMap<string, string> {
  const rotulos = new Map<string, string>();
  const contagem = new Map<string, number>();
  for (const cotacao of cotacoes) {
    const n = (contagem.get(cotacao.fornecedorNome) ?? 0) + 1;
    contagem.set(cotacao.fornecedorNome, n);
    rotulos.set(cotacao.id, n === 1 ? cotacao.fornecedorNome : `${cotacao.fornecedorNome} (${n})`);
  }
  return rotulos;
}

interface LinhaEmMontagem {
  readonly item: string;
  quantidade: number;
  readonly porFornecedor: Map<string, number>;
}

export function montarComparativo(
  cotacoes: readonly CotacaoImportada[],
  descricoesRequisicao: readonly string[] = [],
): readonly LinhaComparativo[] {
  const linhas: LinhaEmMontagem[] = [];
  const rotulos = rotulosFornecedores(cotacoes);

  for (const cotacao of cotacoes) {
    // Uma linha que esta cotação já preencheu não recebe outro item dela —
    // dois itens diferentes do mesmo fornecedor nunca se sobrescrevem.
    const preenchidasAqui = new Set<LinhaEmMontagem>();
    for (const item of cotacao.itens) {
      const ocupadas = Array.from(preenchidasAqui, (l) => l.item);
      const candidatas = [...descricoesRequisicao, ...linhas.map((l) => l.item)].filter((n) => !ocupadas.some((o) => mesmoItem(o, n)));
      const nome = casarComItemRequisicao(item.item, candidatas);
      let linha = linhas.find((l) => !preenchidasAqui.has(l) && mesmoItem(l.item, nome));
      if (!linha) {
        linha = { item: nome, quantidade: 0, porFornecedor: new Map() };
        linhas.push(linha);
      }
      linha.porFornecedor.set(rotulos.get(cotacao.id)!, item.subtotal);
      linha.quantidade = item.quantidade;
      preenchidasAqui.add(linha);
    }
  }

  // Ordem da requisição primeiro; itens fora dela no fim, na ordem em que apareceram.
  const posicao = (nome: string) => {
    const i = descricoesRequisicao.findIndex((d) => mesmoItem(d, nome));
    return i >= 0 ? i : descricoesRequisicao.length;
  };
  const ordenadas = linhas
    .map((linha, i) => ({ linha, i }))
    .sort((a, b) => posicao(a.linha.item) - posicao(b.linha.item) || a.i - b.i)
    .map(({ linha }) => linha);

  return ordenadas.map((linha) => {
    let menorPreco = Number.POSITIVE_INFINITY;
    let fornecedorSugerido = '';
    for (const [fornecedor, subtotal] of linha.porFornecedor) {
      if (subtotal < menorPreco) {
        menorPreco = subtotal;
        fornecedorSugerido = fornecedor;
      }
    }
    return { item: linha.item, quantidade: linha.quantidade, porFornecedor: linha.porFornecedor, fornecedorSugerido };
  });
}

/**
 * Itens da versão do orçamento a partir do comparativo. `anteriores` são
 * os itens da versão atual, quando ela já existe (atualizar um rascunho
 * com cotações novas): a escolha de fornecedor e o ponto de atenção de
 * cada item continuam, desde que o fornecedor ainda tenha cotado o item.
 */
export function itensDaVersao(
  linhas: readonly LinhaComparativo[],
  escolhas: ReadonlyMap<string, string>,
  anteriores: readonly ItemOrcamento[] = [],
): ItemOrcamento[] {
  return linhas.map((linha) => {
    const anterior = anteriores.find((i) => mesmoItem(i.item, linha.item));
    const escolhaAnterior = anterior && linha.porFornecedor.has(anterior.fornecedorEscolhido) ? anterior.fornecedorEscolhido : undefined;
    return {
      item: linha.item,
      porFornecedor: Object.fromEntries(linha.porFornecedor),
      fornecedorEscolhido: escolhas.get(linha.item) ?? escolhaAnterior ?? linha.fornecedorSugerido,
      ...(anterior?.pontoAtencao ? { pontoAtencao: true } : {}),
    };
  });
}

export function totalPorFornecedor(cotacoes: readonly CotacaoImportada[]): ReadonlyMap<string, number> {
  const totais = new Map<string, number>();
  const rotulos = rotulosFornecedores(cotacoes);
  for (const cotacao of cotacoes) {
    const subtotalItens = cotacao.itens.reduce((soma, item) => soma + item.subtotal, 0);
    // `Number()`: frete vinha como texto do banco (coluna numeric) e era concatenado em vez de somado.
    totais.set(rotulos.get(cotacao.id)!, subtotalItens + (Number(cotacao.frete) || 0));
  }
  return totais;
}

/**
 * Frete do orçamento: soma só o frete dos fornecedores que ficaram com
 * pelo menos um item (decisão do usuário, 2026-12-09). Antes somava o
 * frete de TODAS as cotações, inclusive de quem não forneceu nada.
 */
export function freteDosEscolhidos(cotacoes: readonly CotacaoImportada[], itens: readonly ItemOrcamento[]): number {
  const rotulos = rotulosFornecedores(cotacoes);
  const escolhidos = new Set(itens.map((i) => i.fornecedorEscolhido));
  return cotacoes
    .filter((c) => escolhidos.has(rotulos.get(c.id)!))
    .reduce((soma, c) => soma + (Number(c.frete) || 0), 0);
}

export function totalSugerido(linhas: readonly LinhaComparativo[]): number {
  return linhas.reduce((soma, linha) => soma + (linha.porFornecedor.get(linha.fornecedorSugerido) ?? 0), 0);
}

/**
 * Mesmo total, mas respeitando a escolha manual do comprador por item
 * (`escolhas`), quando houver — cai no sugerido quando o item não foi
 * tocado.
 */
export function totalComEscolhas(linhas: readonly LinhaComparativo[], escolhas: ReadonlyMap<string, string>): number {
  return linhas.reduce((soma, linha) => {
    const fornecedor = escolhas.get(linha.item) ?? linha.fornecedorSugerido;
    return soma + (linha.porFornecedor.get(fornecedor) ?? 0);
  }, 0);
}
