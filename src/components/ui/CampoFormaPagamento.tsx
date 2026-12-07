/**
 * DMC:    VIZ-00-00-00-400F
 * Título: Núcleo › Campo de forma de pagamento (opções fixas + texto livre)
 * BREX:   VIZ-00-00-00-022A
 *
 * Usado no comparativo e no orçamento (rascunho/edição). Opção fixa
 * (`FORMAS_PAGAMENTO`) + um texto livre para as condições ("30/60/90
 * dias", "3x sem juros") — com "Outra", o texto livre É a forma de
 * pagamento. O texto só é entregue (`onChange`) ao sair do campo, não a
 * cada tecla: cada entrega grava no servidor, e gravar a versão do
 * orçamento a cada tecla dispararia dezenas de regravações seguidas.
 */
import { useEffect, useState } from 'react';
import { input } from '@/components/ui/styles';
import { FORMAS_PAGAMENTO, type FormaPagamento } from '@/lib/mockData';

interface CampoFormaPagamentoProps {
  readonly valor: FormaPagamento | null | undefined;
  readonly onChange: (valor: FormaPagamento) => void;
  readonly idBase: string;
}

export function CampoFormaPagamento({ valor, onChange, idBase }: CampoFormaPagamentoProps) {
  const forma = valor?.forma ?? '';
  const detalheSalvo = valor?.detalhe ?? '';
  const [detalhe, setDetalhe] = useState(detalheSalvo);
  const outra = forma === 'Outra';

  // Valor mudou por fora (ex.: chegou do servidor depois de montar) — acompanha.
  useEffect(() => setDetalhe(detalheSalvo), [detalheSalvo]);

  function confirmarDetalhe() {
    if (detalhe !== detalheSalvo) onChange({ forma, detalhe });
  }

  return (
    <div className="flex flex-wrap gap-2">
      <select
        id={`${idBase}-forma`}
        aria-label="Forma de pagamento"
        className={`${input} w-44 flex-none`}
        value={forma}
        onChange={(e) => onChange({ forma: e.target.value, detalhe })}
      >
        <option value="">Forma de pagamento</option>
        {FORMAS_PAGAMENTO.map((opcao) => (
          <option key={opcao} value={opcao}>{opcao === 'Outra' ? 'Outra (descrever)' : opcao}</option>
        ))}
      </select>
      <input
        id={`${idBase}-detalhe`}
        aria-label={outra ? 'Descreva a forma de pagamento' : 'Condições de pagamento'}
        className={`${input} min-w-[180px] flex-1`}
        placeholder={outra ? 'Descreva a forma de pagamento' : 'Condições (ex.: 30/60/90 dias, 3x sem juros)'}
        value={detalhe}
        onChange={(e) => setDetalhe(e.target.value)}
        onBlur={confirmarDetalhe}
        onKeyDown={(e) => {
          if (e.key === 'Enter') confirmarDetalhe();
        }}
      />
    </div>
  );
}
