import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { Icono, IcoTexto } from '../../components/Icono';
import { apiGuiasAdmin, urlGuiasCsv, type ConteoGuias, type PanelGuias } from '../../lib/api';

/**
 * Guías generadas (solo superadmin): todas las guías de todas las tiendas, por ciudad y por
 * transportadora, con su efectividad. Sirve para saber cuánto volumen llevamos a cada
 * transportadora y en qué ciudades, y así pedir convenios.
 */

const card: CSSProperties = { background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 14, padding: 16 };
const sel: CSSProperties = { border: '1px solid var(--df-border)', borderRadius: 8, padding: '8px 10px', fontFamily: 'inherit', fontSize: 13, background: 'var(--df-surface)', color: 'var(--df-text)', minWidth: 0, width: '100%' };
const lbl: CSSProperties = { color: 'var(--df-text-muted)', fontSize: 11.5, fontWeight: 700, marginBottom: 4, display: 'block' };
const btn = (on = false): CSSProperties => ({ border: `1px solid ${on ? 'var(--df-brand)' : 'var(--df-border)'}`, background: on ? 'var(--df-brand)' : 'var(--df-surface)', color: on ? '#fff' : 'var(--df-text-body)', borderRadius: 999, padding: '6px 12px', fontFamily: 'inherit', fontSize: 12.5, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' });
const th: CSSProperties = { textAlign: 'left', fontSize: 11, fontWeight: 800, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--df-text-muted)', padding: '8px 10px', borderBottom: '1px solid var(--df-border)', whiteSpace: 'nowrap' };
const td: CSSProperties = { padding: '9px 10px', borderBottom: '1px solid var(--df-border)', fontSize: 13, verticalAlign: 'top' };
const num: CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };

const hoy = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const menosDias = (n: number) => new Date(Date.now() - 5 * 3600e3 - n * 86400e3).toISOString().slice(0, 10);
function rango(p: string): { desde: string; hasta: string } {
  const h = hoy(); const [y, m] = h.split('-').map(Number);
  const dos = (n: number) => String(n).padStart(2, '0');
  if (p === '7') return { desde: menosDias(6), hasta: h };
  if (p === '30') return { desde: menosDias(29), hasta: h };
  if (p === '90') return { desde: menosDias(89), hasta: h };
  if (p === 'mes') return { desde: `${y}-${dos(m)}-01`, hasta: h };
  if (p === 'mesPasado') { const yy = m === 1 ? y - 1 : y; const mm = m === 1 ? 12 : m - 1; return { desde: `${yy}-${dos(mm)}-01`, hasta: new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10) }; }
  if (p === 'anio') return { desde: `${y}-01-01`, hasta: h };
  return { desde: menosDias(29), hasta: h };
}
const PERIODOS = [['7', '7 días'], ['30', '30 días'], ['mes', 'Este mes'], ['mesPasado', 'Mes pasado'], ['90', '3 meses'], ['anio', 'Este año']] as const;
const ESTADOS = [['', 'Todos'], ['encamino', 'En camino'], ['entregada', 'Entregadas'], ['devuelta', 'Devueltas'], ['novedad', 'Con novedad']] as const;
const COLOR_GRUPO = { entregada: '#059669', devuelta: '#DC2626', novedad: '#D97706', encamino: '#2563EB' };
const NOMBRE_GRUPO = { entregada: 'Entregada', devuelta: 'Devuelta', novedad: 'Novedad', encamino: 'En camino' };

const miles = (n: number) => Math.round(n || 0).toLocaleString('es-CO');
const pesos = (n: number) => '$' + miles(n);
const pct = (n: number | null) => (n === null ? '—' : `${n.toLocaleString('es-CO')}%`);
const colorEfect = (n: number | null) => (n === null ? 'var(--df-text-muted)' : n >= 85 ? '#059669' : n >= 70 ? '#D97706' : '#DC2626');
const fecha = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleString('es-CO', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }); };

/** Barra de estados de un grupo de guías (entregadas, devueltas, novedad, en camino). */
function BarraEstados({ c }: { c: ConteoGuias }) {
  if (!c.guias) return null;
  const partes: [keyof typeof COLOR_GRUPO, number][] = [['entregada', c.entregadas], ['encamino', c.enCamino], ['novedad', c.novedades], ['devuelta', c.devueltas]];
  return (
    <div title={partes.map(([k, n]) => `${NOMBRE_GRUPO[k]}: ${n}`).join(' · ')} style={{ display: 'flex', height: 7, borderRadius: 99, overflow: 'hidden', background: 'var(--df-surface-2)', minWidth: 80 }}>
      {partes.map(([k, n]) => n > 0 && <span key={k} style={{ width: `${(n / c.guias) * 100}%`, background: COLOR_GRUPO[k] }} />)}
    </div>
  );
}

export function Guias() {
  const [periodo, setPeriodo] = useState('30');
  const [r0, setR0] = useState(() => rango('30'));
  const [f, setF] = useState({ transportadora: '', departamento: '', ciudad: '', tienda: '', despacho: '', estado: '', q: '' });
  const [busca, setBusca] = useState('');
  const [d, setD] = useState<PanelGuias | null>(null);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);
  const [verCiudades, setVerCiudades] = useState(25);
  const [verGuias, setVerGuias] = useState(100);

  const query = useMemo(() => {
    const q: Record<string, string> = { desde: r0.desde, hasta: r0.hasta };
    for (const [k, v] of Object.entries(f)) if (v) q[k] = v;
    return q;
  }, [r0, f]);

  useEffect(() => {
    let vivo = true;
    setCargando(true);
    void apiGuiasAdmin(query).then((x) => {
      if (!vivo) return;
      setCargando(false);
      if (x.data) { setD(x.data); setError(''); } else setError(x.error || 'No pudimos cargar las guías.');
    });
    setVerCiudades(25); setVerGuias(100);
    return () => { vivo = false; };
  }, [query]);
  // La búsqueda espera a que termine de escribir.
  useEffect(() => { const t = setTimeout(() => setF((x) => (x.q === busca.trim() ? x : { ...x, q: busca.trim() })), 400); return () => clearTimeout(t); }, [busca]);

  const poner = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v, ...(k === 'departamento' ? { ciudad: '' } : {}) }));
  const elegirPeriodo = (p: string) => { setPeriodo(p); setR0(rango(p)); };
  const hayFiltros = Object.values(f).some(Boolean);
  const limpiar = () => { setF({ transportadora: '', departamento: '', ciudad: '', tienda: '', despacho: '', estado: '', q: '' }); setBusca(''); };
  const res = d?.resumen;
  const maxT = d?.transportadoras[0]?.guias || 1;

  return (
    <section data-screen-label="Guías generadas" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 260 }}>
          <h1 style={{ fontSize: 24, fontWeight: 800, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}><Icono nombre="guia" tam={22} />Guías generadas</h1>
          <p style={{ margin: '4px 0 0', color: 'var(--df-text-muted)', fontSize: 13.5 }}>Todas las guías de todas las tiendas, por ciudad y transportadora. Úsalo para saber cuánto volumen le llevamos a cada transportadora y pedir convenios.</p>
        </div>
        <a href={urlGuiasCsv(query)} style={{ ...btn(), borderRadius: 8, padding: '9px 14px', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}><Icono nombre="descargar" tam={15} />Descargar Excel</a>
      </div>

      {/* Filtros */}
      <div style={{ ...card, display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {PERIODOS.map(([k, t]) => <button key={k} style={btn(periodo === k)} onClick={() => elegirPeriodo(k)}>{t}</button>)}
          <button style={btn(periodo === 'rango')} onClick={() => setPeriodo('rango')}>Fechas…</button>
          {periodo === 'rango' && (
            <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
              <input type="date" value={r0.desde} max={r0.hasta} onChange={(e) => e.target.value && setR0((x) => ({ ...x, desde: e.target.value }))} style={{ ...sel, width: 'auto' }} />
              a
              <input type="date" value={r0.hasta} min={r0.desde} max={hoy()} onChange={(e) => e.target.value && setR0((x) => ({ ...x, hasta: e.target.value }))} style={{ ...sel, width: 'auto' }} />
            </span>
          )}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
          <label><span style={lbl}>Transportadora</span>
            <select style={sel} value={f.transportadora} onChange={(e) => poner('transportadora', e.target.value)}>
              <option value="">Todas</option>
              {d?.opciones.transportadoras.map((o) => <option key={o.clave} value={o.clave}>{o.nombre} ({miles(o.n)})</option>)}
            </select>
          </label>
          <label><span style={lbl}>Departamento</span>
            <select style={sel} value={f.departamento} onChange={(e) => poner('departamento', e.target.value)}>
              <option value="">Todos</option>
              {d?.opciones.departamentos.map((o) => <option key={o.nombre} value={o.nombre}>{o.nombre} ({miles(o.n)})</option>)}
            </select>
          </label>
          <label><span style={lbl}>Ciudad</span>
            <select style={sel} value={f.ciudad} onChange={(e) => poner('ciudad', e.target.value)}>
              <option value="">Todas</option>
              {d?.opciones.ciudades.map((o) => <option key={o.clave} value={o.clave}>{o.nombre} ({miles(o.n)})</option>)}
            </select>
          </label>
          <label><span style={lbl}>Tienda</span>
            <select style={sel} value={f.tienda} onChange={(e) => poner('tienda', e.target.value)}>
              <option value="">Todas</option>
              {d?.opciones.tiendas.map((o) => <option key={o.id} value={o.id}>{o.nombre} ({miles(o.n)})</option>)}
            </select>
          </label>
          <label><span style={lbl}>Despachó por</span>
            <select style={sel} value={f.despacho} onChange={(e) => poner('despacho', e.target.value)}>
              <option value="">Todos</option>
              {d?.opciones.despachos.map((o) => <option key={o.nombre} value={o.nombre}>{o.nombre} ({miles(o.n)})</option>)}
            </select>
          </label>
          <label><span style={lbl}>Estado</span>
            <select style={sel} value={f.estado} onChange={(e) => poner('estado', e.target.value)}>
              {ESTADOS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
            </select>
          </label>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar guía, cliente, pedido o tienda…" style={{ ...sel, flex: '1 1 260px', width: 'auto', borderRadius: 999, padding: '8px 14px' }} />
          {hayFiltros && <button style={btn()} onClick={limpiar}>Quitar filtros</button>}
          <span style={{ fontSize: 12.5, color: 'var(--df-text-muted)' }}>{cargando ? 'Cargando…' : d ? `${d.desde} a ${d.hasta}` : ''}</span>
        </div>
      </div>

      {error && <div style={{ ...card, color: 'var(--df-danger-dark, #B91C1C)' }}>{error}</div>}

      {res && (
        <>
          {/* Resumen */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
            {[
              ['Guías generadas', miles(res.guias), `${res.transportadoras} transportadoras · ${res.ciudades} ciudades`, 'var(--df-text)'],
              ['Efectividad', pct(res.efectividad), 'Entregadas de las que ya terminaron', colorEfect(res.efectividad)],
              ['Entregadas', miles(res.entregadas), res.guias ? `${Math.round((res.entregadas / res.guias) * 100)}% del total` : '', COLOR_GRUPO.entregada],
              ['Devueltas', miles(res.devueltas), res.guias ? `${Math.round((res.devueltas / res.guias) * 100)}% del total` : '', COLOR_GRUPO.devuelta],
              ['En camino / novedad', `${miles(res.enCamino)} / ${miles(res.novedades)}`, 'Todavía sin cerrar', COLOR_GRUPO.encamino],
              ['Envío promedio', res.envioPromedio ? pesos(res.envioPromedio) : '—', `Recaudo ${pesos(res.recaudo)}`, 'var(--df-text)'],
            ].map(([t, v, s, c]) => (
              <div key={t} style={{ ...card, padding: 14 }}>
                <div style={{ fontSize: 12, color: 'var(--df-text-muted)', fontWeight: 700 }}>{t}</div>
                <div style={{ fontSize: 24, fontWeight: 800, color: c, margin: '2px 0' }}>{v}</div>
                <div style={{ fontSize: 11.5, color: 'var(--df-text-muted)' }}>{s}</div>
              </div>
            ))}
          </div>

          {/* Por transportadora */}
          <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '14px 16px 6px', display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <b style={{ fontSize: 15.5 }}><IcoTexto n="despachar" />Por transportadora</b>
              <span style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>Toca una para ver solo sus guías.</span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr><th style={th}>Transportadora</th><th style={{ ...th, textAlign: 'right' }}>Guías</th><th style={th}>Participación</th><th style={th}>Estados</th><th style={{ ...th, textAlign: 'right' }}>Entregadas</th><th style={{ ...th, textAlign: 'right' }}>Devueltas</th><th style={{ ...th, textAlign: 'right' }}>Efectividad</th><th style={{ ...th, textAlign: 'right' }}>Envío prom.</th></tr></thead>
                <tbody>
                  {d.transportadoras.map((t) => (
                    <tr key={t.clave} onClick={() => poner('transportadora', f.transportadora === t.clave ? '' : t.clave)} style={{ cursor: 'pointer', background: f.transportadora === t.clave ? 'var(--df-surface-2)' : undefined }}>
                      <td style={{ ...td, fontWeight: 700 }}>{t.nombre}{t.clave === 'sindato' && <div style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--df-text-muted)' }}>La plataforma no dijo cuál transportadora</div>}</td>
                      <td style={{ ...num, fontWeight: 800 }}>{miles(t.guias)}</td>
                      <td style={{ ...td, minWidth: 130 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <div style={{ flex: 1, height: 7, borderRadius: 99, background: 'var(--df-surface-2)' }}><div style={{ width: `${(t.guias / maxT) * 100}%`, height: '100%', borderRadius: 99, background: 'var(--df-brand)' }} /></div>
                          <span style={{ fontSize: 12, color: 'var(--df-text-muted)', minWidth: 36, textAlign: 'right' }}>{res.guias ? Math.round((t.guias / res.guias) * 100) : 0}%</span>
                        </div>
                      </td>
                      <td style={td}><BarraEstados c={t} /></td>
                      <td style={num}>{miles(t.entregadas)}</td>
                      <td style={num}>{miles(t.devueltas)}</td>
                      <td style={{ ...num, fontWeight: 800, color: colorEfect(t.efectividad) }}>{pct(t.efectividad)}</td>
                      <td style={num}>{t.envioPromedio ? pesos(t.envioPromedio) : '—'}</td>
                    </tr>
                  ))}
                  {!d.transportadoras.length && <tr><td colSpan={8} style={{ ...td, textAlign: 'center', color: 'var(--df-text-muted)', padding: 24 }}>No hay guías con estos filtros.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          {/* Por ciudad */}
          <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '14px 16px 6px', display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <b style={{ fontSize: 15.5 }}><IcoTexto n="ubicacion" />Por ciudad</b>
              <span style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>{miles(d.ciudades.length)} ciudades. Toca una para filtrar.</span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr><th style={th}>Ciudad</th><th style={{ ...th, textAlign: 'right' }}>Guías</th><th style={th}>Transportadoras que la cubren</th><th style={th}>Estados</th><th style={{ ...th, textAlign: 'right' }}>Efectividad</th></tr></thead>
                <tbody>
                  {d.ciudades.slice(0, verCiudades).map((c) => (
                    <tr key={c.clave} onClick={() => poner('ciudad', f.ciudad === c.clave ? '' : c.clave)} style={{ cursor: 'pointer', background: f.ciudad === c.clave ? 'var(--df-surface-2)' : undefined }}>
                      <td style={td}><b>{c.nombre}</b><div style={{ fontSize: 11.5, color: 'var(--df-text-muted)' }}>{c.departamento}</div></td>
                      <td style={{ ...num, fontWeight: 800 }}>{miles(c.guias)}</td>
                      <td style={{ ...td, minWidth: 220 }}>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          {c.porTransportadora.slice(0, 5).map((t) => (
                            <span key={t.clave} style={{ fontSize: 11.5, background: 'var(--df-surface-2)', border: '1px solid var(--df-border)', borderRadius: 99, padding: '1px 8px', whiteSpace: 'nowrap' }}>{t.nombre} <b>{miles(t.guias)}</b></span>
                          ))}
                          {c.porTransportadora.length > 5 && <span style={{ fontSize: 11.5, color: 'var(--df-text-muted)' }}>+{c.porTransportadora.length - 5}</span>}
                        </div>
                      </td>
                      <td style={td}><BarraEstados c={c} /></td>
                      <td style={{ ...num, fontWeight: 800, color: colorEfect(c.efectividad) }}>{pct(c.efectividad)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {d.ciudades.length > verCiudades && <div style={{ padding: 12, textAlign: 'center' }}><button style={btn()} onClick={() => setVerCiudades((n) => n + 50)}>Ver más ciudades ({miles(d.ciudades.length - verCiudades)} más)</button></div>}
          </div>

          {/* Lista de guías */}
          <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '14px 16px 6px', display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <b style={{ fontSize: 15.5 }}><IcoTexto n="guia" />Guías</b>
              <span style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>{miles(d.totalLista)} con estos filtros{d.totalLista > d.guias.length ? ` (aquí se ven las ${miles(d.guias.length)} más recientes; el Excel las trae todas)` : ''}.</span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr><th style={th}>Fecha</th><th style={th}>Guía</th><th style={th}>Transportadora</th><th style={th}>Ciudad</th><th style={th}>Tienda · pedido</th><th style={th}>Estado</th><th style={{ ...th, textAlign: 'right' }}>Envío</th></tr></thead>
                <tbody>
                  {d.guias.slice(0, verGuias).map((g) => (
                    <tr key={g.id}>
                      <td style={{ ...td, whiteSpace: 'nowrap', color: 'var(--df-text-muted)' }}>{fecha(g.fecha)}</td>
                      <td style={{ ...td, fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12.5 }}>{g.guia}</td>
                      <td style={td}>{g.transportadora}<div style={{ fontSize: 11.5, color: 'var(--df-text-muted)' }}>{g.despacho}</div></td>
                      <td style={td}>{g.ciudad}<div style={{ fontSize: 11.5, color: 'var(--df-text-muted)' }}>{g.departamento}</div></td>
                      <td style={td}>{g.tienda}<div style={{ fontSize: 11.5, color: 'var(--df-text-muted)' }}>DF-{g.numero} · {g.cliente}</div></td>
                      <td style={td}><span style={{ fontSize: 11.5, fontWeight: 800, color: COLOR_GRUPO[g.grupo], whiteSpace: 'nowrap' }}>● {g.estado}</span></td>
                      <td style={num}>{g.envio ? pesos(g.envio) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {d.guias.length > verGuias && <div style={{ padding: 12, textAlign: 'center' }}><button style={btn()} onClick={() => setVerGuias((n) => n + 200)}>Ver 200 más</button></div>}
          </div>
        </>
      )}
    </section>
  );
}
