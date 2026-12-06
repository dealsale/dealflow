import type { DealFlowState } from '../../hooks/useDealFlowState';
import { Remarketing } from '../../components/Remarketing';
import { card, h1, sub } from './estilos';

/**
 * Remarketing del restaurante: promociones por WhatsApp a quien ya pidió o cuando hay algo
 * especial, con plantillas que DealFlow deja escritas (algunas con foto).
 */
export function RemarketingRest({ df }: { df: DealFlowState }) {
  const esDueno = df.sessionUser?.esDueno !== false;
  return (
    <section data-screen-label="Remarketing" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div>
        <h1 style={h1}>Remarketing</h1>
        <p style={sub}>Manda tus promociones por WhatsApp a los clientes que ya te pidieron, o cuando tengas algo especial.</p>
      </div>
      {esDueno ? <Remarketing restaurante /> : <div style={card}>Solo el dueño del restaurante puede enviar promociones.</div>}
    </section>
  );
}
