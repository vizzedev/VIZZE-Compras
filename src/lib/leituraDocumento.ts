/**
 * DMC:    VIZ-80-00-00-500B
 * Título: Integrações externas › Cliente da leitura de documentos
 * BREX:   VIZ-00-00-00-022A
 *
 * Chama o endpoint `/api/ler-documento` (ver server/routes/leituraIA.ts),
 * que esconde a chave da IA (Claude). Pré-condição: `arquivo` tem conteúdo
 * (nunca chamar com um File vazio). Lança erro — quem chama decide
 * como mostrar na tela.
 *
 * A IA às vezes devolve número como texto (ex.: "28,50" em vez de
 * 28.5), mesmo pedindo número no prompt — `normalizarX` blinda isso:
 * nunca confia no tipo que veio, sempre converte explicitamente antes
 * de devolver pra tela. Sem essa blindagem, um `.toFixed()` num texto
 * quebra silenciosamente e a tela de importação fica com itens vazios.
 */
export interface ItemLidoRequisicao {
  readonly descricao: string;
  readonly quantidade: string;
  readonly unidade: string;
}

export interface LeituraRequisicao {
  readonly itens: readonly ItemLidoRequisicao[];
}

export interface ItemLidoCotacao {
  readonly descricao: string;
  readonly quantidade: number;
  readonly precoUnitario: number;
  /** Valor total da linha — usado quando o documento não traz o unitário. */
  readonly precoTotal?: number;
}

export interface LeituraCotacao {
  readonly fornecedor?: { readonly nome?: string; readonly telefone?: string; readonly email?: string };
  readonly frete?: number;
  readonly itens: readonly ItemLidoCotacao[];
}

/**
 * Converte number | string | undefined em número, aceitando "28,50",
 * "R$ 28,50", "1.250,00", "1,250.00" e "1.250". Antes só trocava a
 * primeira vírgula por ponto: "1.250,00" virava 1,25 — o preço caro de
 * um fornecedor passava por o mais barato do comparativo.
 */
export function paraNumeroSeguro(valor: unknown): number {
  if (typeof valor === 'number' && Number.isFinite(valor)) return valor;
  if (typeof valor !== 'string') return 0;
  let limpo = valor.replace(/[^\d,.-]/g, '');
  const virgula = limpo.lastIndexOf(',');
  const ponto = limpo.lastIndexOf('.');
  if (virgula >= 0 && ponto >= 0) {
    // O separador que vem por último é o decimal; o outro é de milhar.
    const [milhar, decimal] = virgula > ponto ? [/\./g, ','] : [/,/g, '.'];
    limpo = limpo.replace(milhar, '');
    const i = limpo.lastIndexOf(decimal);
    limpo = `${limpo.slice(0, i).replace(/[,.]/g, '')}.${limpo.slice(i + 1)}`;
  } else if (virgula >= 0) {
    const partes = limpo.split(',');
    limpo = partes.length > 2 ? partes.join('') : partes.join('.');
  } else if (ponto >= 0) {
    const partes = limpo.split('.');
    // "1.250.000" ou "1.250" (3 dígitos depois de um inteiro ≠ 0) = milhar.
    const milhar = partes.length > 2 || (partes[1].length === 3 && /[1-9]/.test(partes[0]));
    limpo = milhar ? partes.join('') : limpo;
  }
  const numero = Number.parseFloat(limpo);
  return Number.isFinite(numero) ? numero : 0;
}

function paraTextoSeguro(valor: unknown): string {
  if (typeof valor === 'string') return valor;
  if (typeof valor === 'number') return String(valor);
  return '';
}

function normalizarRequisicao(bruto: unknown): LeituraRequisicao {
  const itensBrutos = Array.isArray((bruto as { itens?: unknown[] })?.itens) ? (bruto as { itens: unknown[] }).itens : [];
  return {
    itens: itensBrutos.map((item) => {
      const i = item as Record<string, unknown>;
      return {
        descricao: paraTextoSeguro(i.descricao),
        quantidade: paraTextoSeguro(i.quantidade),
        unidade: paraTextoSeguro(i.unidade),
      };
    }),
  };
}

function normalizarCotacao(bruto: unknown): LeituraCotacao {
  const b = bruto as Record<string, unknown>;
  const itensBrutos = Array.isArray(b?.itens) ? (b.itens as unknown[]) : [];
  const fornecedorBruto = b?.fornecedor as Record<string, unknown> | undefined;
  return {
    fornecedor: fornecedorBruto
      ? {
          nome: paraTextoSeguro(fornecedorBruto.nome),
          telefone: paraTextoSeguro(fornecedorBruto.telefone),
          email: paraTextoSeguro(fornecedorBruto.email),
        }
      : undefined,
    frete: paraNumeroSeguro(b?.frete),
    itens: itensBrutos.map((item) => {
      const i = item as Record<string, unknown>;
      return {
        descricao: paraTextoSeguro(i.descricao),
        quantidade: paraNumeroSeguro(i.quantidade),
        precoUnitario: paraNumeroSeguro(i.precoUnitario),
        precoTotal: paraNumeroSeguro(i.precoTotal),
      };
    }),
  };
}

function paraBase64(arquivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => {
      const resultado = leitor.result as string;
      resolve(resultado.slice(resultado.indexOf(',') + 1));
    };
    leitor.onerror = () => reject(leitor.error ?? new Error('Falha ao ler o arquivo'));
    leitor.readAsDataURL(arquivo);
  });
}

const TIPOS_IMAGEM_ACEITOS = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
/** A API do Claude recusa imagem acima de 5 MB; foto de celular passa disso com frequência. */
const LIMITE_IMAGEM_BYTES = 3.5 * 1024 * 1024;
const LADO_MAXIMO_PX = 2400;

/**
 * Foto grande (ou em formato que a IA não aceita, como HEIC) é reduzida
 * e convertida em JPEG no próprio navegador antes de enviar. Se o
 * navegador não conseguir abrir a imagem, manda o arquivo original.
 */
async function prepararArquivo(arquivo: File): Promise<File> {
  if (!arquivo.type.startsWith('image/')) return arquivo;
  if (TIPOS_IMAGEM_ACEITOS.includes(arquivo.type) && arquivo.size <= LIMITE_IMAGEM_BYTES) return arquivo;
  try {
    const bitmap = await createImageBitmap(arquivo);
    const escala = Math.min(1, LADO_MAXIMO_PX / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * escala);
    canvas.height = Math.round(bitmap.height * escala);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob) return arquivo;
    return new File([blob], arquivo.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return arquivo;
  }
}

async function chamarLeitura(arquivoOriginal: File, tipo: 'requisicao' | 'cotacao'): Promise<unknown> {
  const arquivo = await prepararArquivo(arquivoOriginal);
  const dataBase64 = await paraBase64(arquivo);
  const resposta = await fetch('/api/ler-documento', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ mimeType: arquivo.type || 'application/octet-stream', dataBase64, tipo }),
  });
  const json = await resposta.json();
  if (!resposta.ok) {
    throw new Error(json.erro ?? 'Falha na leitura do documento');
  }
  return json;
}

export async function lerRequisicao(arquivo: File): Promise<LeituraRequisicao> {
  return normalizarRequisicao(await chamarLeitura(arquivo, 'requisicao'));
}

export async function lerCotacao(arquivo: File): Promise<LeituraCotacao> {
  return normalizarCotacao(await chamarLeitura(arquivo, 'cotacao'));
}
