/**
 * DMC:    VIZ-30-20-00-200B
 * Título: Requisição e cotação › Importar cotação › Lógica
 * BREX:   VIZ-00-00-00-022A
 *
 * Regras puras da importação (sem tela), para poderem ser testadas com
 * dados reais: como cada item lido pela IA entra na tabela e o que vai
 * para o banco ao salvar. Três preços se perdiam aqui antes:
 * - dois itens lidos parecidos com o MESMO item da requisição (ex.:
 *   argamassa AC-II e AC-III) caíam na mesma linha, e o segundo apagava
 *   o preço do primeiro;
 * - item sem quantidade lida virava subtotal R$ 0, que no comparativo
 *   aparece como o "mais barato" e esconde os preços de verdade;
 * - documento só com o valor total da linha (sem unitário) era
 *   descartado, por cair no filtro de "sem preço".
 */
import type { ItemRequisicao } from '@/lib/mockData';
import { paraNumeroSeguro, type ItemLidoCotacao } from '@/lib/leituraDocumento';
import { casarComItemRequisicao, mesmoItem } from './casarItemRequisicao';

export interface ItemImportado {
  readonly id: string;
  descricao: string;
  quantidade: string;
  precoUnitario: string;
}

export interface ItemCotadoParaSalvar {
  readonly item: string;
  readonly quantidade: number;
  readonly precoUnitario: number;
  readonly subtotal: number;
}

function formatarPreco(valor: number): string {
  return valor.toFixed(2).replace('.', ',');
}

/** Encaixa os itens lidos pela IA na tabela da importação, sem um sobrescrever o outro. */
export function mesclarLeitura(
  atual: readonly ItemImportado[],
  lidos: readonly ItemLidoCotacao[],
  requisicao: readonly ItemRequisicao[],
  novoId: () => string,
): ItemImportado[] {
  const resultado = [...atual];
  const preenchidasNestaLeitura = new Set<number>();
  for (const lido of lidos) {
    const livres = requisicao.map((i) => i.descricao).filter((d) => !resultado.some((r, idx) => preenchidasNestaLeitura.has(idx) && mesmoItem(r.descricao, d)));
    const descricaoCasada = casarComItemRequisicao(lido.descricao, livres);
    const itemRequisicao = requisicao.find((i) => mesmoItem(i.descricao, descricaoCasada));
    const quantidadeNumero = lido.quantidade > 0 ? lido.quantidade : paraNumeroSeguro(itemRequisicao?.quantidade ?? '');
    const quantidade = quantidadeNumero > 0 ? String(quantidadeNumero) : '';
    const precoUnitarioNumero = lido.precoUnitario > 0
      ? lido.precoUnitario
      : (lido.precoTotal ?? 0) > 0 && quantidadeNumero > 0 ? lido.precoTotal! / quantidadeNumero : 0;
    const precoUnitario = precoUnitarioNumero > 0 ? formatarPreco(precoUnitarioNumero) : '';
    const indiceExistente = resultado.findIndex((item, idx) => !preenchidasNestaLeitura.has(idx) && mesmoItem(item.descricao, descricaoCasada));
    if (indiceExistente >= 0) {
      resultado[indiceExistente] = { ...resultado[indiceExistente], descricao: descricaoCasada, quantidade, precoUnitario };
      preenchidasNestaLeitura.add(indiceExistente);
    } else {
      resultado.push({ id: novoId(), descricao: descricaoCasada, quantidade, precoUnitario });
      preenchidasNestaLeitura.add(resultado.length - 1);
    }
  }
  return resultado;
}

/**
 * O que vai para o banco. Linha sem preço = "não cotou este item" e fica
 * de fora; linha com preço e sem quantidade é erro (subtotal R$ 0 se
 * passaria pelo mais barato no comparativo).
 */
export function itensParaSalvar(itens: readonly ItemImportado[]): { itens: ItemCotadoParaSalvar[]; erro?: string } {
  const cotados = itens.filter((item) => item.descricao.trim().length > 0 && paraNumeroSeguro(item.precoUnitario) > 0);
  const semQuantidade = cotados.filter((item) => paraNumeroSeguro(item.quantidade) <= 0);
  if (semQuantidade.length > 0) {
    return { itens: [], erro: `Informe a quantidade de: ${semQuantidade.map((i) => i.descricao.trim()).join(', ')}.` };
  }
  return {
    itens: cotados.map((item) => {
      const quantidade = paraNumeroSeguro(item.quantidade);
      const precoUnitario = paraNumeroSeguro(item.precoUnitario);
      return { item: item.descricao.trim(), quantidade, precoUnitario, subtotal: quantidade * precoUnitario };
    }),
  };
}
