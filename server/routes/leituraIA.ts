/**
 * DMC:    VIZ-80-00-00-500A
 * Título: Integrações externas › API › Leitura de documento/áudio por IA (Claude)
 * BREX:   VIZ-00-00-00-022A
 *
 * Único lugar com essa lógica — dev e produção rodam o mesmo servidor
 * Express (Vite só faz proxy de `/api`, ver `vite.config.ts`).
 *
 * Documento (PDF, texto/CSV) e foto vão para o Claude (API da Anthropic,
 * SDK oficial, chave em `ANTHROPIC_API_KEY`). O Claude não ouve áudio:
 * o áudio gravado na requisição continua no Gemini enquanto houver
 * `GEMINI_API_KEY` no servidor; sem ela, o áudio devolve um erro claro.
 *
 * A resposta do Claude vem com saída estruturada (JSON Schema), então
 * o JSON sempre bate com o formato pedido — `src/lib/leituraDocumento.ts`
 * continua normalizando por segurança.
 */
import { Router } from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { exigirSessao } from '../auth';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
/** Modelo da leitura. Troque por variável de ambiente sem mexer no código (ex.: claude-sonnet-5-5 ou claude-opus-5-5 para documentos difíceis). */
const MODELO_CLAUDE = process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5';

// Lê ANTHROPIC_API_KEY do ambiente. O SDK já repete sozinho erros 429/5xx.
const claude = process.env.ANTHROPIC_API_KEY ? new Anthropic({ maxRetries: 3 }) : null;

const PROMPT_REQUISICAO =
  'Isto é um pedido de materiais para uma requisição de compra de obra de engenharia — pode ser um ' +
  'documento (PDF, planilha, foto de uma lista escrita à mão) ou um áudio de alguém falando os itens em ' +
  'voz alta. Leia ou ouça com atenção, palavra por palavra — é para uma compra real, erro de leitura ou de ' +
  'transcrição vira erro de pedido. Extraia TODOS os itens pedidos, exatamente como foram ditos ou escritos, ' +
  'sem resumir nem omitir nenhum; se for áudio, separe quantidade e unidade da descrição mesmo quando ditas ' +
  'juntas (ex.: "cem sacos de cimento" → descrição "Cimento", quantidade "100", unidade "saco"). ' +
  'Responda SOMENTE com um JSON válido, sem texto antes ou depois, sem markdown, no formato: ' +
  '{"itens":[{"descricao":"","quantidade":"","unidade":""}]}. ' +
  'Se não conseguir identificar algum campo, deixe como string vazia (nunca invente um valor). ' +
  'Nunca invente itens que não foram ditos ou escritos.';

const PROMPT_COTACAO =
  'Leia este documento (cotação de um fornecedor para uma obra de engenharia), palavra por palavra, ' +
  'número por número, com atenção — é para uma compra real, erro de leitura vira erro de preço. ' +
  'Extraia: dados de contato do fornecedor se aparecerem (nome, telefone, e-mail), o valor do frete se houver, ' +
  'e TODOS os itens cotados com descrição, quantidade, preço unitário e valor total da linha, exatamente como no documento, ' +
  'sem omitir nenhum — inclusive itens repetidos, alternativas e marcas diferentes do mesmo material, cada um na sua linha. ' +
  'Se o documento só trouxer o valor total da linha, preencha "precoTotal" e deixe "precoUnitario" como 0. ' +
  '"quantidade", "precoUnitario" e "precoTotal" devem ser NÚMEROS JSON puros (ex.: 28.5), nunca texto, nunca com vírgula decimal, ' +
  'nunca com "R$" ou qualquer símbolo. ' +
  'Responda SOMENTE com um JSON válido, sem texto antes ou depois, sem markdown, no formato: ' +
  '{"fornecedor":{"nome":"","telefone":"","email":""},"frete":0,"itens":[{"descricao":"","quantidade":0,"precoUnitario":0,"precoTotal":0}]}. ' +
  'Se não conseguir ler algum campo, deixe como string vazia ou 0 (nunca invente um valor). ' +
  'Nunca invente itens que não estão no documento.';

/** Formato exigido do Claude (saída estruturada) — o mesmo que os prompts descrevem. */
const ESQUEMA_REQUISICAO = {
  type: 'object',
  properties: {
    itens: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          descricao: { type: 'string' },
          quantidade: { type: 'string' },
          unidade: { type: 'string' },
        },
        required: ['descricao', 'quantidade', 'unidade'],
        additionalProperties: false,
      },
    },
  },
  required: ['itens'],
  additionalProperties: false,
};

const ESQUEMA_COTACAO = {
  type: 'object',
  properties: {
    fornecedor: {
      type: 'object',
      properties: {
        nome: { type: 'string' },
        telefone: { type: 'string' },
        email: { type: 'string' },
      },
      required: ['nome', 'telefone', 'email'],
      additionalProperties: false,
    },
    frete: { type: 'number' },
    itens: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          descricao: { type: 'string' },
          quantidade: { type: 'number' },
          precoUnitario: { type: 'number' },
          precoTotal: { type: 'number' },
        },
        required: ['descricao', 'quantidade', 'precoUnitario', 'precoTotal'],
        additionalProperties: false,
      },
    },
  },
  required: ['fornecedor', 'frete', 'itens'],
  additionalProperties: false,
};

const TIPOS_IMAGEM = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;
type TipoImagem = (typeof TIPOS_IMAGEM)[number];

/** Erro com status HTTP e mensagem já pronta pra mostrar na tela. */
class ErroLeitura extends Error {
  constructor(readonly status: number, mensagem: string) {
    super(mensagem);
  }
}

/** Monta o bloco do anexo no formato do Claude — ou recusa com uma mensagem clara. */
function blocoDoAnexo(mimeType: string, dataBase64: string): Anthropic.Beta.BetaContentBlockParam {
  if ((TIPOS_IMAGEM as readonly string[]).includes(mimeType)) {
    return { type: 'image', source: { type: 'base64', media_type: mimeType as TipoImagem, data: dataBase64 } };
  }
  if (mimeType === 'application/pdf') {
    return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: dataBase64 } };
  }
  if (mimeType.startsWith('text/') || mimeType === 'application/json') {
    const texto = Buffer.from(dataBase64, 'base64').toString('utf-8');
    return { type: 'document', source: { type: 'text', media_type: 'text/plain', data: texto } };
  }
  throw new ErroLeitura(
    415,
    `Formato de arquivo não suportado pela leitura por IA (${mimeType || 'desconhecido'}). ` +
      'Envie PDF, foto (JPG/PNG/WEBP) ou texto/CSV — planilha do Excel ou Word: salve como PDF antes.',
  );
}

async function lerComClaude(mimeType: string, dataBase64: string, tipo: 'requisicao' | 'cotacao'): Promise<string> {
  if (!claude) throw new ErroLeitura(500, 'ANTHROPIC_API_KEY não configurada no servidor.');

  const anexo = blocoDoAnexo(mimeType, dataBase64);
  const resposta = await claude.beta.messages
    .stream({
      model: MODELO_CLAUDE,
      max_tokens: 32000,
      betas: ['server-side-fallback-2026-07-01'],
      // Se o modelo recusar por política (falso positivo), o servidor tenta o modelo reserva padrão
      // (nos modelos sem reserva, como o Haiku, a chamada segue só no modelo pedido).
      fallbacks: 'default',
      output_config: {
        effort: 'medium',
        format: { type: 'json_schema', schema: tipo === 'cotacao' ? ESQUEMA_COTACAO : ESQUEMA_REQUISICAO },
      },
      messages: [{ role: 'user', content: [anexo, { type: 'text', text: tipo === 'cotacao' ? PROMPT_COTACAO : PROMPT_REQUISICAO }] }],
    })
    .finalMessage();

  if (resposta.stop_reason === 'refusal') {
    throw new ErroLeitura(422, 'A IA se recusou a ler este arquivo. Tente outro arquivo ou preencha manualmente.');
  }
  if (resposta.stop_reason === 'max_tokens') {
    throw new ErroLeitura(502, 'O documento é grande demais para ler de uma vez. Divida em partes menores e tente de novo.');
  }
  const texto = resposta.content.find((bloco) => bloco.type === 'text')?.text;
  if (!texto) {
    console.error('[ler-documento] Claude sem texto, stop_reason:', resposta.stop_reason);
    throw new ErroLeitura(502, 'A IA não devolveu a leitura. Tente outro arquivo.');
  }
  return texto;
}

function esperar(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** O Gemini grátis às vezes devolve 503 "alta demanda" — tenta de novo algumas vezes. */
async function chamarGemini(url: string, corpo: string, tentativas = 3): Promise<Response> {
  let ultimaResposta: Response | undefined;
  for (let tentativa = 1; tentativa <= tentativas; tentativa++) {
    const resposta = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: corpo });
    if (resposta.status !== 503 || tentativa === tentativas) return resposta;
    ultimaResposta = resposta;
    await esperar(800 * tentativa);
  }
  return ultimaResposta!;
}

/** Áudio: o Claude não recebe áudio, então só esse caso continua no Gemini. */
async function lerAudioComGemini(mimeType: string, dataBase64: string): Promise<string> {
  if (!GEMINI_API_KEY) {
    throw new ErroLeitura(415, 'A leitura de áudio não está disponível (GEMINI_API_KEY não configurada). Envie foto ou documento da lista.');
  }
  const resposta = await chamarGemini(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent?key=${GEMINI_API_KEY}`,
    JSON.stringify({
      contents: [{ parts: [{ text: PROMPT_REQUISICAO }, { inline_data: { mime_type: mimeType, data: dataBase64 } }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0 },
    }),
  );
  const json = await resposta.json();
  if (!resposta.ok) {
    throw new ErroLeitura(
      resposta.status,
      resposta.status === 503
        ? 'A leitura de áudio está em alta demanda no momento — tente gravar de novo em alguns segundos.'
        : (json?.error?.message ?? 'Erro ao ler o áudio'),
    );
  }
  const candidato = json.candidates?.[0];
  const texto = candidato?.content?.parts?.[0]?.text;
  if (!texto) {
    console.error('[ler-documento] Gemini sem texto:', JSON.stringify(json).slice(0, 500));
    throw new ErroLeitura(502, `A IA não devolveu a leitura do áudio (motivo: ${candidato?.finishReason ?? 'desconhecido'}). Tente de novo.`);
  }
  return texto.trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '');
}

/** Traduz erros da API da Anthropic numa mensagem que a tela possa mostrar. */
function erroDaAnthropic(erro: InstanceType<typeof Anthropic.APIError>): ErroLeitura {
  if (erro instanceof Anthropic.AuthenticationError) {
    return new ErroLeitura(500, 'A chave da IA (ANTHROPIC_API_KEY) é inválida no servidor.');
  }
  if (erro instanceof Anthropic.RateLimitError) {
    return new ErroLeitura(429, 'Muitas leituras ao mesmo tempo — tente de novo em alguns segundos.');
  }
  if (erro instanceof Anthropic.BadRequestError) {
    console.error('[ler-documento] requisição recusada pela API:', erro.message);
    return new ErroLeitura(400, 'A IA não conseguiu abrir este arquivo (talvez grande demais ou corrompido). Tente outro arquivo.');
  }
  if (erro instanceof Anthropic.InternalServerError || erro.status === 529) {
    return new ErroLeitura(503, 'A IA está em alta demanda no momento — tente anexar de novo em alguns segundos.');
  }
  return new ErroLeitura(erro.status ?? 502, erro.message);
}

export const rotaLeituraIA = Router();
rotaLeituraIA.use(exigirSessao);

rotaLeituraIA.post('/', async (req, res) => {
  try {
    const { mimeType, dataBase64, tipo } = req.body ?? {};
    const tipoMime = typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : '';
    if (typeof dataBase64 !== 'string' || !dataBase64) {
      res.status(400).json({ erro: 'Arquivo vazio.' });
      return;
    }

    const textoLimpo = tipoMime.startsWith('audio/')
      ? await lerAudioComGemini(tipoMime, dataBase64)
      : await lerComClaude(tipoMime, dataBase64, tipo === 'cotacao' ? 'cotacao' : 'requisicao');

    try {
      JSON.parse(textoLimpo);
    } catch {
      console.error('[ler-documento] JSON inválido:', textoLimpo.slice(0, 500));
      res.status(502).json({ erro: 'A IA devolveu uma resposta que não é um JSON válido. Tente de novo.' });
      return;
    }

    res.setHeader('Content-Type', 'application/json');
    res.send(textoLimpo);
  } catch (erro) {
    const final = erro instanceof Anthropic.APIError ? erroDaAnthropic(erro) : erro;
    if (final instanceof ErroLeitura) {
      res.status(final.status).json({ erro: final.message });
      return;
    }
    console.error('[ler-documento] erro inesperado:', final);
    res.status(500).json({ erro: final instanceof Error ? final.message : String(final) });
  }
});
