/**
 * DMC:    VIZ-00-00-00-400E
 * Título: Núcleo › Selo da etapa de obra (categoria) do orçamento
 * BREX:   VIZ-00-00-00-022A
 *
 * A etapa de obra (`ETAPAS_OBRA` — Fundações, Alvenaria...) acompanha o
 * pedido do começo ao fim — pedido do usuário: "deve aparecer em todo
 * percurso, de forma clara". Este selo é o lugar único que a desenha:
 * aparece logo abaixo da trilha de etapas (Mapa, Comparativo, Orçamento),
 * no Recebimento e na listagem. Sem etapa definida, mostra um aviso em
 * vez de sumir — e, quando `editavel`, deixa escolher ali mesmo (pedidos
 * antigos, criados antes de a etapa ser exigida na requisição).
 */
import { ETAPAS_OBRA, orcamentosStore, type Orcamento } from '@/lib/mockData';

interface EtapaObraSeloProps {
  readonly orcamento: Orcamento;
  /** Mostra um seletor para definir/trocar a etapa (quem pode: ver chamadores). */
  readonly editavel?: boolean;
  /** Versão compacta, só a pílula (listagem). */
  readonly compacto?: boolean;
}

export function EtapaObraSelo({ orcamento, editavel = false, compacto = false }: EtapaObraSeloProps) {
  const etapa = orcamento.etapaObra;

  if (compacto) {
    return etapa ? (
      <span className="inline-block rounded-full border border-primaria bg-primaria-fundo px-3 py-1 text-xs font-bold text-primaria">
        {etapa}
      </span>
    ) : (
      <span className="inline-block rounded-full bg-alerta-fundo px-3 py-1 text-xs font-medium text-alerta">sem etapa de obra</span>
    );
  }

  return (
    <div
      className={
        'flex flex-wrap items-center gap-3 rounded-card px-4 py-3 print:hidden ' +
        (etapa ? 'border border-primaria bg-primaria-fundo' : 'border border-alerta bg-alerta-fundo')
      }
    >
      <span className={`text-[11px] font-bold uppercase tracking-wide ${etapa ? 'text-primaria' : 'text-alerta'}`}>Etapa de obra</span>
      {editavel ? (
        <select
          aria-label="Etapa de obra"
          className="rounded-xl border border-borda bg-superficie px-2.5 py-1.5 text-sm font-bold text-texto"
          value={etapa ?? ''}
          onChange={(e) => orcamentosStore.atualizar(orcamento.id, { etapaObra: e.target.value || undefined })}
        >
          <option value="">Selecione a etapa</option>
          {ETAPAS_OBRA.map((nome) => (
            <option key={nome} value={nome}>{nome}</option>
          ))}
        </select>
      ) : (
        <span className={`text-base font-bold ${etapa ? 'text-texto' : 'text-alerta'}`}>{etapa ?? 'não definida'}</span>
      )}
    </div>
  );
}
