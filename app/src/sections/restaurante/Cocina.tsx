import { useEffect, useRef, useState } from 'react';
import { Icono, IcoTexto } from '../../components/Icono';
import { notificar } from '../../components/dialogs';
import { apiCocina, apiOrderEstado, type PedidoCocina } from '../../lib/api';
import { anchoRollo, comandaAutomatica, guardarAnchoRollo, guardarComandaAutomatica, imprimirComanda, type AnchoRollo } from '../../lib/comanda';
import { btnS, h1, sub, pesos } from './estilos';

/**
 * Pantalla de cocina: los pedidos activos en tres columnas (Recibidos → En preparación → Listos).
 * Se refresca sola cada pocos segundos y suena cuando entra un pedido nuevo.
 * Cada pedido tiene su botón para imprimir la comanda, y se puede dejar que se impriman solas.
 */
const COLUMNAS: { estado: string; titulo: string; color: string }[] = [
  { estado: 'Nuevo', titulo: 'Recibidos', color: '#F59E0B' },
  { estado: 'Confirmado', titulo: 'En preparación', color: '#3B82F6' },
  { estado: 'En reparto', titulo: 'Listos / en camino', color: '#10B981' },
];

function pitido() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [0, 0.22].forEach((t) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.4, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.18);
      o.connect(g); g.connect(ctx.destination); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.2);
    });
    setTimeout(() => void ctx.close(), 800);
  } catch { /* sin sonido */ }
}

const minutos = (iso: string) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
const notaCocina = (nota: string) => nota.split('|').map((x) => x.trim()).filter((x) => x.startsWith('📝')).map((x) => x.replace(/^📝\s*/, '')).join(' · ');

export function Cocina() {
  const [pedidos, setPedidos] = useState<PedidoCocina[] | null>(null);
  const [tienda, setTienda] = useState('');
  const [auto, setAuto] = useState(comandaAutomatica);
  const [ancho, setAncho] = useState<AnchoRollo>(anchoRollo);
  const [sonido, setSonido] = useState(() => localStorage.getItem('df-cocina-sonido') === '1');
  const [, setReloj] = useState(0);
  const vistos = useRef<Set<string> | null>(null);
  const sonidoRef = useRef(sonido);
  sonidoRef.current = sonido;

  const cargar = async () => {
    const r = await apiCocina();
    if (!r.data) return;
    const nuevos = r.data.pedidos.filter((p) => p.estado === 'Nuevo' && vistos.current && !vistos.current.has(p.id));
    if (nuevos.length && sonidoRef.current) pitido();
    vistos.current = new Set(r.data.pedidos.map((p) => p.id));
    setPedidos(r.data.pedidos);
    setTienda(r.data.tienda || '');
  };
  useEffect(() => {
    void cargar();
    const t = setInterval(() => { if (!document.hidden) void cargar(); }, 8000);
    const m = setInterval(() => setReloj((x) => x + 1), 30000);
    return () => { clearInterval(t); clearInterval(m); };
  }, []);

  const mover = async (p: PedidoCocina, estado: string) => {
    setPedidos((ps) => ps && ps.map((x) => (x.id === p.id ? { ...x, estado } : x)).filter((x) => x.estado !== 'Entregado'));
    const r = await apiOrderEstado(p.id, estado);
    if (r.error) { notificar(r.error, 'error'); }
    void cargar();
  };
  const alternarSonido = () => { const v = !sonido; setSonido(v); localStorage.setItem('df-cocina-sonido', v ? '1' : '0'); if (v) pitido(); };
  const alternarAuto = () => {
    const v = !auto; setAuto(v); guardarComandaAutomatica(v);
    notificar(v ? 'Listo: la comanda de cada pedido nuevo se imprime sola mientras el panel esté abierto en este computador.' : 'Las comandas ya no se imprimen solas.', 'info');
  };
  const cambiarAncho = (a: AnchoRollo) => { setAncho(a); guardarAnchoRollo(a); };
  const pantallaCompleta = () => { void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()); };

  const siguiente = (p: PedidoCocina): { label: string; estado: string } | null => {
    if (p.estado === 'Nuevo') return { label: 'Preparar', estado: 'Confirmado' };
    if (p.estado === 'Confirmado') return { label: p.entrega === 'mesa' ? 'Listo para servir' : p.entrega === 'recoger' ? 'Listo para recoger' : 'Salió a domicilio', estado: 'En reparto' };
    return { label: p.entrega === 'mesa' ? 'Servido' : 'Entregado', estado: 'Entregado' };
  };

  return (
    <section data-screen-label="Cocina" style={{ display: 'flex', flexDirection: 'column', gap: 14, minHeight: '100%' }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          <h1 style={h1}>Cocina</h1>
          <p style={sub}>Los pedidos que están en curso. Toca el botón de cada uno para pasarlo al siguiente paso. Se actualiza solo.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button onClick={alternarSonido} aria-pressed={sonido} style={{ ...btnS, padding: '9px 13px', ...(sonido ? { borderColor: 'var(--df-brand)', color: 'var(--df-brand-dark, var(--df-brand))' } : {}) }}>
            <IcoTexto n={sonido ? 'altavoz' : 'silenciado'} tam={14} />{sonido ? 'Sonido activado' : 'Activar sonido'}
          </button>
          <button onClick={pantallaCompleta} style={{ ...btnS, padding: '9px 13px' }}><IcoTexto n="pantalla" tam={14} />Pantalla completa</button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 12, padding: '10px 12px' }}>
        <b style={{ fontSize: 13.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}><Icono nombre="imprimir" tam={15} />Comandas</b>
        <button onClick={alternarAuto} aria-pressed={auto} style={{ ...btnS, padding: '7px 12px', ...(auto ? { borderColor: 'var(--df-brand)', color: 'var(--df-brand-dark, var(--df-brand))', fontWeight: 800 } : {}) }}>
          {auto ? '✓ Se imprimen solas' : 'Imprimir solas al llegar'}
        </button>
        <label style={{ fontSize: 13, color: 'var(--df-text-muted)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          Rollo
          <select value={ancho} onChange={(e) => cambiarAncho(e.target.value as AnchoRollo)} style={{ ...btnS, padding: '6px 8px' }}>
            <option value="80">80 mm</option>
            <option value="58">58 mm</option>
          </select>
        </label>
        <details style={{ fontSize: 12.5, color: 'var(--df-text-muted)', flex: '1 1 100%' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 700 }}>¿Cómo hago para que salgan sin preguntar?</summary>
          <ol style={{ margin: '6px 0 0', paddingLeft: 18, display: 'grid', gap: 3 }}>
            <li>En Windows, pon la impresora de comandas como <b>impresora predeterminada</b>.</li>
            <li>Haz un acceso directo de Google Chrome en el escritorio. Clic derecho → Propiedades, y en «Destino» agrega al final, después de un espacio: <code>--kiosk-printing</code></li>
            <li>Cierra Chrome del todo y abre DealFlow desde ese acceso directo. Deja el panel abierto (en cualquier pantalla): cada pedido nuevo sale impreso solo.</li>
          </ol>
          <div style={{ marginTop: 4 }}>Esta opción y el tamaño del rollo se guardan en este computador. Si la prendes en dos computadores, la comanda sale en los dos.</div>
        </details>
      </div>

      {!pedidos ? <div style={{ color: 'var(--df-text-muted)' }}>Cargando…</div> : (
        <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12, alignItems: 'start' }}>
          {COLUMNAS.map((c) => {
            const lista = pedidos.filter((p) => p.estado === c.estado);
            return (
              <div key={c.estado} style={{ background: 'var(--df-surface-2)', border: '1px solid var(--df-border)', borderRadius: 14, padding: 10, minHeight: 200 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 6px 10px' }}>
                  <span style={{ width: 10, height: 10, borderRadius: '50%', background: c.color }} />
                  <b style={{ fontSize: 14.5, flex: 1 }}>{c.titulo}</b>
                  <span style={{ fontWeight: 800, fontSize: 13, background: c.color, color: '#fff', borderRadius: 999, padding: '1px 9px' }}>{lista.length}</span>
                </div>
                {!lista.length && <div style={{ color: 'var(--df-text-faint)', fontSize: 13, textAlign: 'center', padding: '24px 0' }}>Nada por aquí</div>}
                <div style={{ display: 'grid', gap: 10 }}>
                  {lista.map((p) => {
                    const min = minutos(p.creado);
                    const tarde = c.estado !== 'En reparto' && min >= 25;
                    const sig = siguiente(p);
                    const nota = notaCocina(p.nota);
                    return (
                      <div key={p.id} style={{ background: 'var(--df-surface)', border: `1px solid ${tarde ? 'var(--df-danger)' : 'var(--df-border)'}`, borderLeft: `5px solid ${c.color}`, borderRadius: 12, padding: 12, display: 'grid', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <b style={{ fontSize: 17 }}>DF-{p.numero}</b>
                          <span style={{ fontSize: 12, fontWeight: 800, borderRadius: 999, padding: '2px 9px', background: p.entrega === 'mesa' ? '#EDE9FE' : p.entrega === 'recoger' ? '#E0F2FE' : '#FFEDD5', color: p.entrega === 'mesa' ? '#5B21B6' : p.entrega === 'recoger' ? '#075985' : '#9A3412' }}>
                            {p.entrega === 'mesa' ? `🍽️ ${p.mesa}` : p.entrega === 'recoger' ? '🏠 Recoger' : `🛵 ${p.barrio || 'Domicilio'}`}
                          </span>
                          <span style={{ marginLeft: 'auto', fontSize: 12.5, fontWeight: 700, color: tarde ? 'var(--df-danger-dark)' : 'var(--df-text-muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <Icono nombre="reloj" tam={13} />{min < 1 ? 'ahora' : `${min} min`}
                          </span>
                          <button onClick={() => void imprimirComanda(p, tienda)} title="Imprimir comanda" aria-label={`Imprimir comanda DF-${p.numero}`} style={{ ...btnS, padding: '5px 7px', lineHeight: 0 }}><Icono nombre="imprimir" tam={15} /></button>
                        </div>
                        <ul style={{ margin: 0, paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 4 }}>
                          {p.items.map((it, i) => (
                            <li key={i} style={{ fontSize: 15, lineHeight: 1.35 }}><b style={{ color: c.color }}>{it.qty}×</b> {it.nombre}</li>
                          ))}
                        </ul>
                        {nota && <div style={{ fontSize: 13, background: '#FEF9C3', color: '#713F12', borderRadius: 8, padding: '6px 9px' }}>📝 {nota}</div>}
                        <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>{p.cliente}{p.entrega !== 'mesa' ? ` · ${pesos(p.total)}${p.pago ? ` · ${p.pago}` : ''}` : ''}</div>
                        {sig && (
                          <button onClick={() => void mover(p, sig.estado)} className="df-btn-primary"
                            style={{ background: c.color, color: '#fff', border: 0, borderRadius: 10, padding: '11px 12px', fontFamily: 'inherit', fontWeight: 800, fontSize: 14, cursor: 'pointer' }}>
                            {sig.label} →
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
