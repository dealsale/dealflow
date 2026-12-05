import { useEffect, useState } from 'react';
import { notificar } from '../components/dialogs';
import { apiGuardarRestaurante, apiRestaurante, type CfgRestaurante, type DiaRestaurante } from '../lib/api';

/**
 * Mi restaurante: lo que el asistente necesita para tomar domicilios sin inventar nada.
 * Barrios con el valor del domicilio, horario, medios de pago, tiempo estimado y pedido mínimo.
 */
const card: React.CSSProperties = { background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 14, padding: 18, display: 'flex', flexDirection: 'column', gap: 12 };
const titulo: React.CSSProperties = { fontWeight: 800, fontSize: 15.5, color: 'var(--df-text-strong)' };
const ayuda: React.CSSProperties = { fontSize: 12.5, color: 'var(--df-text-muted)', lineHeight: 1.5 };
const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid var(--df-border)', borderRadius: 8, padding: '8px 10px', fontFamily: 'inherit', fontSize: 13.5, background: 'var(--df-surface)', color: 'var(--df-text)' };
const btnS: React.CSSProperties = { background: 'var(--df-surface)', color: 'var(--df-text-strong)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '7px 12px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', whiteSpace: 'nowrap' };
const btnP: React.CSSProperties = { background: 'var(--df-brand)', color: '#fff', border: 'none', borderRadius: 10, padding: '10px 20px', fontFamily: 'inherit', fontWeight: 800, fontSize: 14, cursor: 'pointer' };
const chip = (on: boolean): React.CSSProperties => ({ border: `1px solid ${on ? 'var(--df-brand)' : 'var(--df-border)'}`, background: on ? 'var(--df-brand-subtle-3, var(--df-brand-subtle))' : 'var(--df-surface)', color: on ? 'var(--df-brand-dark, var(--df-brand))' : 'var(--df-text-body)', borderRadius: 999, padding: '6px 13px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' });
const DIAS: { id: DiaRestaurante; nombre: string }[] = [
  { id: 'lun', nombre: 'Lunes' }, { id: 'mar', nombre: 'Martes' }, { id: 'mie', nombre: 'Miércoles' }, { id: 'jue', nombre: 'Jueves' },
  { id: 'vie', nombre: 'Viernes' }, { id: 'sab', nombre: 'Sábado' }, { id: 'dom', nombre: 'Domingo' },
];
const PAGOS = ['Efectivo', 'Nequi', 'Daviplata', 'Transferencia', 'Datáfono'];
const numero = (v: string) => Math.max(0, Number(v.replace(/\D/g, '')) || 0);
const miles = (n: number) => (n ? n.toLocaleString('es-CO') : '');

/** "Centro, 4000" / "Centro 4.000" / "Centro	$4000" → { barrio, valor }. */
function leerLinea(l: string): { barrio: string; valor: number } | null {
  const m = l.trim().match(/^(.+?)[\s,;:\t-]+\$?\s*([\d.,]+)\s*$/);
  if (m) return { barrio: m[1].trim(), valor: numero(m[2]) };
  return l.trim() ? { barrio: l.trim(), valor: 0 } : null;
}

export function Restaurante() {
  const [cfg, setCfg] = useState<CfgRestaurante | null>(null);
  const [ahora, setAhora] = useState<{ abierto: boolean; abre: string } | null>(null);
  const [cambios, setCambios] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [pegar, setPegar] = useState('');
  const [verPegar, setVerPegar] = useState(false);
  const [otroPago, setOtroPago] = useState('');

  useEffect(() => {
    void apiRestaurante().then((r) => { if (r.data) { setCfg(r.data.cfg); setAhora(r.data.ahora); } else notificar(r.error || 'No se pudieron cargar los datos del restaurante.', 'error'); });
  }, []);
  if (!cfg) return <div style={{ padding: 28, color: 'var(--df-text-muted)' }}>Cargando…</div>;

  const cambiar = (p: Partial<CfgRestaurante>) => { setCfg({ ...cfg, ...p }); setCambios(true); };
  const guardar = async () => {
    setGuardando(true);
    const r = await apiGuardarRestaurante({ ...cfg, zonas: cfg.zonas.filter((z) => z.barrio.trim()) });
    setGuardando(false);
    if (!r.data) return notificar(r.error || 'No se pudo guardar.', 'error');
    setCfg(r.data.cfg); setAhora(r.data.ahora); setCambios(false);
    notificar('Listo: el asistente ya usa estos datos.');
  };
  const agregarPegados = () => {
    const nuevos = pegar.split(/\n/).map(leerLinea).filter(Boolean) as { barrio: string; valor: number }[];
    if (!nuevos.length) return;
    const existentes = new Map(cfg.zonas.map((z) => [z.barrio.toLowerCase(), z]));
    for (const n of nuevos) existentes.set(n.barrio.toLowerCase(), n);
    cambiar({ zonas: [...existentes.values()] });
    setPegar(''); setVerPegar(false);
    notificar(`${nuevos.length} barrio${nuevos.length === 1 ? '' : 's'} agregado${nuevos.length === 1 ? '' : 's'}.`);
  };
  const setZona = (i: number, p: Partial<{ barrio: string; valor: number }>) => cambiar({ zonas: cfg.zonas.map((z, k) => (k === i ? { ...z, ...p } : z)) });
  const setDia = (d: DiaRestaurante, p: Partial<{ abierto: boolean; abre: string; cierra: string }>) => cambiar({ horario: { ...cfg.horario, [d]: { ...cfg.horario[d], ...p } } });
  const togglePago = (p: string) => cambiar({ pagos: cfg.pagos.includes(p) ? cfg.pagos.filter((x) => x !== p) : [...cfg.pagos, p] });

  return (
    <div style={{ padding: '24px 28px 90px', maxWidth: 860, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--df-text-strong)' }}>Mi restaurante</div>
          <div style={ayuda}>Con estos datos el asistente cobra bien el domicilio, dice si están abiertos y qué formas de pago reciben.</div>
        </div>
        {ahora && cfg.usarHorario && (
          <span style={{ fontWeight: 800, fontSize: 12.5, borderRadius: 999, padding: '5px 12px', background: ahora.abierto ? 'var(--df-brand-subtle)' : 'var(--df-danger-subtle-2)', color: ahora.abierto ? 'var(--df-brand-dark)' : 'var(--df-danger-dark)' }}>
            {ahora.abierto ? '● Abierto ahora' : `● Cerrado${ahora.abre ? ` · abre ${ahora.abre}` : ''}`}
          </span>
        )}
      </div>

      {/* ── Domicilios ── */}
      <div style={card}>
        <div style={titulo}>Domicilios por barrio</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <label style={ayuda}>Ciudad<input style={inp} value={cfg.ciudad} placeholder="Ej: Bucaramanga" onChange={(e) => cambiar({ ciudad: e.target.value })} /></label>
          <label style={ayuda}>Departamento<input style={inp} value={cfg.departamento} placeholder="Ej: Santander" onChange={(e) => cambiar({ departamento: e.target.value })} /></label>
        </div>
        <div style={ayuda}>Escribe cada barrio con lo que cobras de domicilio. Deja el valor en 0 si es gratis.</div>
        {cfg.zonas.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 380, overflowY: 'auto' }}>
            {cfg.zonas.map((z, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 150px 34px', gap: 8, alignItems: 'center' }}>
                <input style={inp} value={z.barrio} placeholder="Barrio" onChange={(e) => setZona(i, { barrio: e.target.value })} />
                <div style={{ position: 'relative' }}>
                  <span style={{ position: 'absolute', left: 10, top: 9, color: 'var(--df-text-faint)', fontSize: 13 }}>$</span>
                  <input style={{ ...inp, paddingLeft: 22 }} inputMode="numeric" value={miles(z.valor)} placeholder="0" onChange={(e) => setZona(i, { valor: numero(e.target.value) })} />
                </div>
                <button title="Quitar barrio" onClick={() => cambiar({ zonas: cfg.zonas.filter((_, k) => k !== i) })} style={{ ...btnS, padding: '7px 0' }}>✕</button>
              </div>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button style={btnS} onClick={() => cambiar({ zonas: [...cfg.zonas, { barrio: '', valor: 0 }] })}>+ Agregar barrio</button>
          <button style={btnS} onClick={() => setVerPegar((v) => !v)}>Pegar una lista</button>
        </div>
        {verPegar && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={ayuda}>Un barrio por línea, con el valor al final. Ejemplo: «Cabecera, 5000».</div>
            <textarea style={{ ...inp, minHeight: 110, resize: 'vertical' }} value={pegar} placeholder={'Cabecera, 5000\nCentro, 4000\nSan Alonso, 4500'} onChange={(e) => setPegar(e.target.value)} />
            <div><button style={btnS} onClick={agregarPegados}>Agregar estos barrios</button></div>
          </div>
        )}
        <div style={{ borderTop: '1px solid var(--df-border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontWeight: 700, fontSize: 13.5 }}>¿Y si piden de un barrio que no está en la lista?</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button style={chip(cfg.otrosBarrios === null)} onClick={() => cambiar({ otrosBarrios: null })}>Le escribe una persona para confirmar</button>
            <button style={chip(cfg.otrosBarrios !== null)} onClick={() => cambiar({ otrosBarrios: cfg.otrosBarrios ?? 0 })}>Cobrar un valor fijo</button>
            {cfg.otrosBarrios !== null && (
              <div style={{ position: 'relative', width: 150 }}>
                <span style={{ position: 'absolute', left: 10, top: 9, color: 'var(--df-text-faint)', fontSize: 13 }}>$</span>
                <input style={{ ...inp, paddingLeft: 22 }} inputMode="numeric" value={miles(cfg.otrosBarrios)} placeholder="0" onChange={(e) => cambiar({ otrosBarrios: numero(e.target.value) })} />
              </div>
            )}
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600, cursor: 'pointer' }}>
          <input type="checkbox" checked={cfg.recoger} onChange={(e) => cambiar({ recoger: e.target.checked })} />
          También se puede recoger en el local
        </label>
      </div>

      {/* ── Horario ── */}
      <div style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ ...titulo, flex: 1 }}>Horario</div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
            <input type="checkbox" checked={cfg.usarHorario} onChange={(e) => cambiar({ usarHorario: e.target.checked })} />
            Usar horario
          </label>
        </div>
        <div style={ayuda}>{cfg.usarHorario ? 'Fuera de este horario el asistente dice que están cerrados y a qué hora abren, y no toma pedidos.' : 'Apagado: el asistente toma pedidos a cualquier hora.'}</div>
        {cfg.usarHorario && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {DIAS.map((d) => {
              const h = cfg.horario[d.id];
              return (
                <div key={d.id} style={{ display: 'grid', gridTemplateColumns: '130px 1fr', gap: 10, alignItems: 'center' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600, cursor: 'pointer' }}>
                    <input type="checkbox" checked={h.abierto} onChange={(e) => setDia(d.id, { abierto: e.target.checked })} />
                    {d.nombre}
                  </label>
                  {h.abierto ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                      <input type="time" style={{ ...inp, width: 130 }} value={h.abre} onChange={(e) => setDia(d.id, { abre: e.target.value })} />
                      a
                      <input type="time" style={{ ...inp, width: 130 }} value={h.cierra} onChange={(e) => setDia(d.id, { cierra: e.target.value })} />
                    </div>
                  ) : <span style={{ fontSize: 13, color: 'var(--df-text-faint)' }}>Cerrado</span>}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Pagos y tiempos ── */}
      <div style={card}>
        <div style={titulo}>Pagos y tiempos</div>
        <div style={ayuda}>Formas de pago que recibes (el asistente no acepta otras).</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {[...PAGOS, ...cfg.pagos.filter((p) => !PAGOS.includes(p))].map((p) => <button key={p} style={chip(cfg.pagos.includes(p))} onClick={() => togglePago(p)}>{p}</button>)}
          <input style={{ ...inp, width: 150 }} value={otroPago} placeholder="Otra…" onChange={(e) => setOtroPago(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && otroPago.trim()) { togglePago(otroPago.trim()); setOtroPago(''); } }} />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <label style={ayuda}>Tiempo estimado de entrega<input style={inp} value={cfg.tiempo} placeholder="Ej: 30 a 45 minutos" onChange={(e) => cambiar({ tiempo: e.target.value })} /></label>
          <label style={ayuda}>Pedido mínimo para domicilio (0 = sin mínimo)
            <div style={{ position: 'relative' }}>
              <span style={{ position: 'absolute', left: 10, top: 9, color: 'var(--df-text-faint)', fontSize: 13 }}>$</span>
              <input style={{ ...inp, paddingLeft: 22 }} inputMode="numeric" value={miles(cfg.pedidoMinimo)} placeholder="0" onChange={(e) => cambiar({ pedidoMinimo: numero(e.target.value) })} />
            </div>
          </label>
        </div>
      </div>

      <div style={{ position: 'sticky', bottom: 16, display: 'flex', justifyContent: 'flex-end' }}>
        <button style={{ ...btnP, opacity: cambios && !guardando ? 1 : 0.55, boxShadow: '0 10px 30px -10px rgba(0,0,0,.4)' }} disabled={!cambios || guardando} onClick={guardar}>
          {guardando ? 'Guardando…' : cambios ? 'Guardar cambios' : 'Guardado'}
        </button>
      </div>
    </div>
  );
}
