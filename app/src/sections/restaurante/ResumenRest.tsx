import { useEffect, useState } from 'react';
import { Icono } from '../../components/Icono';
import { apiResumenRestaurante, type ResumenRestaurante } from '../../lib/api';
import { card, titulo, ayuda, btnS, h1, sub, pesos } from './estilos';

/** Inicio del restaurante: cómo va el día, qué hay en la cocina y de dónde llegan los pedidos. */
export function ResumenRest({ ir }: { ir: (s: string) => void }) {
  const [r, setR] = useState<ResumenRestaurante | null>(null);
  useEffect(() => {
    const pedir = () => void apiResumenRestaurante().then((x) => { if (x.data) setR(x.data); });
    pedir();
    const t = setInterval(() => { if (!document.hidden) pedir(); }, 20000);
    return () => clearInterval(t);
  }, []);
  if (!r) return <div style={{ padding: 28, color: 'var(--df-text-muted)' }}>Cargando…</div>;

  const cambio = (hoy: number, ayer: number) => {
    if (!ayer) return '';
    const p = Math.round(((hoy - ayer) / ayer) * 100);
    return p === 0 ? 'igual que ayer' : `${p > 0 ? '+' : ''}${p}% vs. ayer`;
  };
  const totalOrigen = r.origen.whatsapp + r.origen.web + r.origen.mesa;
  const avisos: { txt: string; ir: string }[] = [];
  if (!r.platos) avisos.push({ txt: 'Tu carta está vacía. Agrega tus platos para que el asistente y la carta en línea puedan vender.', ir: 'productos' });
  if (r.agotados) avisos.push({ txt: `${r.agotados} plato(s) marcados como agotados. Recuerda activarlos cuando vuelvan.`, ir: 'productos' });
  if (!r.abierto) avisos.push({ txt: `Ahora estás cerrado${r.abre ? ` (abres ${r.abre})` : ''}. Los clientes pueden ver la carta, pero no pedir.`, ir: 'restaurante' });
  if (!r.mesas) avisos.push({ txt: 'Aún no tienes QR en las mesas. Crea los QR para que pidan desde la mesa.', ir: 'mesas' });

  const Tile = ({ et, val, pie }: { et: string; val: string; pie?: string }) => (
    <div style={{ ...card, gap: 4, padding: 16 }}>
      <span style={ayuda}>{et}</span>
      <b style={{ fontSize: 26, letterSpacing: '-0.02em', color: 'var(--df-text-strong)' }}>{val}</b>
      {pie ? <span style={{ ...ayuda, fontSize: 12 }}>{pie}</span> : null}
    </div>
  );

  return (
    <section data-screen-label="Resumen restaurante" style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 1080 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          <h1 style={h1}>Hoy en tu restaurante</h1>
          <p style={sub}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, color: r.abierto ? '#15803D' : '#B91C1C' }}>
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: r.abierto ? '#22C55E' : '#EF4444' }} />{r.abierto ? 'Abierto ahora' : 'Cerrado ahora'}
            </span>
            {' · '}{r.platos} plato(s) en la carta · {r.mesas} mesa(s) con QR
          </p>
        </div>
        <button onClick={() => ir('cocina')} className="df-btn-primary" style={{ background: 'var(--df-brand)', color: '#fff', border: 0, borderRadius: 10, padding: '10px 18px', fontFamily: 'inherit', fontWeight: 800, fontSize: 14, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Icono nombre="fuego" tam={15} />Abrir la cocina
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
        <Tile et="Pedidos de hoy" val={String(r.hoy.pedidos)} pie={cambio(r.hoy.pedidos, r.ayer.pedidos) || `Ayer: ${r.ayer.pedidos}`} />
        <Tile et="Ventas de hoy" val={pesos(r.hoy.ventas)} pie={cambio(r.hoy.ventas, r.ayer.ventas) || `Ayer: ${pesos(r.ayer.ventas)}`} />
        <Tile et="Valor promedio" val={pesos(r.hoy.ticket)} pie="Por pedido" />
      </div>

      <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 14 }}>
        <div style={card}>
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <div style={{ ...titulo, flex: 1 }}>En la cocina ahora</div>
            <button onClick={() => ir('cocina')} style={btnS}>Ver cocina →</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            {[{ t: 'Recibidos', n: r.activos.recibidos, c: '#F59E0B' }, { t: 'Preparando', n: r.activos.preparando, c: '#3B82F6' }, { t: 'Listos', n: r.activos.listos, c: '#10B981' }].map((x) => (
              <div key={x.t} style={{ borderRadius: 12, background: 'var(--df-surface-2)', borderTop: `4px solid ${x.c}`, padding: '12px 10px', textAlign: 'center' }}>
                <b style={{ fontSize: 24 }}>{x.n}</b>
                <div style={{ ...ayuda, fontSize: 12 }}>{x.t}</div>
              </div>
            ))}
          </div>
        </div>

        <div style={card}>
          <div style={titulo}>De dónde llegaron hoy</div>
          {!totalOrigen ? <div style={ayuda}>Todavía no hay pedidos hoy.</div> : (
            <div style={{ display: 'grid', gap: 8 }}>
              {[{ t: '💬 WhatsApp y chats', n: r.origen.whatsapp, c: '#22C55E' }, { t: '🌐 Carta en línea', n: r.origen.web, c: '#3B82F6' }, { t: '🍽️ Mesas (QR)', n: r.origen.mesa, c: '#8B5CF6' }].map((x) => (
                <div key={x.t} style={{ display: 'grid', gridTemplateColumns: '150px 1fr 34px', alignItems: 'center', gap: 8, fontSize: 13 }}>
                  <span>{x.t}</span>
                  <div style={{ height: 10, borderRadius: 999, background: 'var(--df-surface-2)', overflow: 'hidden' }}>
                    <div style={{ width: `${Math.round((x.n / totalOrigen) * 100)}%`, height: '100%', background: x.c, borderRadius: 999 }} />
                  </div>
                  <b style={{ textAlign: 'right' }}>{x.n}</b>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 14 }}>
        <div style={card}>
          <div style={titulo}>Lo más pedido (últimos 7 días)</div>
          {!r.top.length ? <div style={ayuda}>Aún no hay ventas para mostrar.</div> : (
            <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 6, fontSize: 14 }}>
              {r.top.map((p) => <li key={p.nombre}><b>{p.nombre}</b> <span style={{ color: 'var(--df-text-muted)' }}>· {p.qty}</span></li>)}
            </ol>
          )}
        </div>
        <div style={card}>
          <div style={titulo}>Para revisar</div>
          {!avisos.length ? <div style={ayuda}>Todo en orden. 👌</div> : avisos.map((a) => (
            <button key={a.txt} onClick={() => ir(a.ir)} style={{ textAlign: 'left', display: 'flex', gap: 10, alignItems: 'flex-start', background: 'var(--df-warning-subtle)', border: '1px solid var(--df-warning-border)', borderRadius: 10, padding: '10px 12px', fontFamily: 'inherit', fontSize: 13, color: 'var(--df-text)', cursor: 'pointer' }}>
              <Icono nombre="alerta" tam={15} color="var(--df-warning)" /><span style={{ flex: 1 }}>{a.txt}</span><span>→</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
