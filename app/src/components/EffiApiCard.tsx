import { VerificacionEffi } from './VerificacionEffi';
import { Icono, IcoTexto, type NombreIcono } from './Icono';
import { Dropdown } from './Dropdown';
import { useEffect, useMemo, useState } from 'react';
import { IntegracionFila, LogoInteg } from './IntegracionFila';
import type { DealFlowState } from '../hooks/useDealFlowState';
import {
  apiEffiApiConectar, apiEffiAutoconfigurar, apiEffiApiConfig, apiEffiApiDesconectar, apiEffiApiEventos, apiEffiApiListas,
  apiEffiApiSecreto, apiEffiConvenios, apiRemitentesConvenio, apiFijarRemitenteConvenio, apiNitConvenio, apiDatosRemitente, apiNombrarConvenio,
  type EffiApiEstado, type EffiEvento, type EffiGuiaCfg, type EffiListas, type RemitentesConvenioResp,
} from '../lib/api';
import { servicioMasLiviano } from '../lib/servicioLiviano';

/**
 * Effi por API directa: la tienda pega la API key de su usuario de Effi, elige
 * de qué sucursal/bodega salen las remisiones y con qué forma de pago, vincula
 * sus productos con los artículos de Effi y registra los webhooks.
 */

// Eventos de Effi que conviene registrar (cada uno es un webhook con la misma URL).
const EVENTOS_RECOMENDADOS = [
  'Creación de Remisión de venta',
  'Anulación de Remisión de venta',
  'Creación de Guía de transporte',
  'Modificación de Guía de transporte',
  'Cambio de estado de Guía de transporte',
  'Creación de Novedad de guía de transporte',
];

const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid var(--df-border)', borderRadius: 9, padding: '9px 11px', fontFamily: 'inherit', fontSize: 13, background: 'var(--df-surface)', color: 'var(--df-text)' };
const lbl: React.CSSProperties = { display: 'block', color: 'var(--df-text-muted)', fontSize: 11.5, fontWeight: 700, marginBottom: 5 };
const btn: React.CSSProperties = { background: 'var(--df-brand)', color: '#fff', border: 'none', borderRadius: 9, padding: '10px 16px', fontFamily: 'inherit', fontWeight: 700, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' };
const btnSec: React.CSSProperties = { background: 'var(--df-surface)', color: 'var(--df-text-body)', border: '1px solid var(--df-border)', borderRadius: 9, padding: '9px 14px', fontFamily: 'inherit', fontWeight: 600, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' };
const seccion: React.CSSProperties = { borderTop: '1px solid var(--df-border)', paddingTop: 16, marginTop: 4 };
const titulo: React.CSSProperties = { fontWeight: 800, fontSize: 13.5, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 8 };
const ayuda: React.CSSProperties = { color: 'var(--df-text-muted)', fontSize: 12.5, lineHeight: 1.5, margin: '0 0 12px' };

/**
 * Bodega (remitente) de cada proveedor. El remitente es a donde la transportadora devuelve el
 * paquete: los pedidos de un proveedor tienen que salir con SU bodega. Sin bodega fijada, sus
 * pedidos no tienen guía automática (no se usa el remitente por defecto "por si acaso").
 */
function RemitentesConvenio({ remitentes, alCambiar, version, alRenombrar }: { remitentes: { id: string; nombre: string }[]; alCambiar: () => void; version: string; alRenombrar: (id: string, nombre: string) => void }) {
  const [datos, setDatos] = useState<RemitentesConvenioResp | null>(null);
  const [nombres, setNombres] = useState<Record<string, string>>({});
  const [verMalas, setVerMalas] = useState(false);
  const [nits, setNits] = useState<Record<string, string>>({});
  const [errNit, setErrNit] = useState<Record<string, string>>({});
  const cargar = () => void apiRemitentesConvenio().then((r) => {
    if (!r.data) return;
    setDatos(r.data);
    setNits(Object.fromEntries(r.data.convenios.map((c) => [c.id, r.data!.nits?.[c.id]?.nit || ''])));
    setNombres(Object.fromEntries(r.data.convenios.map((c) => [c.id, /^Convenio /.test(c.nombre) ? '' : c.nombre])));
  });
  // Se recarga cada vez que cambian los convenios de arriba (agregar, quitar o renombrar).
  useEffect(cargar, [version]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!datos?.convenios.length) return null;
  const convenios = datos.convenios;
  const asignados = Object.fromEntries(datos.asignados.filter((a) => a.origen === 'manual').map((a) => [a.convenio, a.remitente]));
  const bodegas = Object.fromEntries((datos.bodegas || []).map((b) => [b.convenio, b]));
  const duenos = datos.duenos || {};
  const malas = datos.equivocadas || [];
  const nombreRem = (id: string) => remitentes.find((r) => r.id === id)?.nombre || `#${id}`;
  const fijar = (cv: string, v: string) => void apiFijarRemitenteConvenio(cv, v).then(() => { cargar(); alCambiar(); });
  const guardarNombre = (cv: { id: string; nombre: string }) => {
    const n = (nombres[cv.id] || '').trim();
    if (n === cv.nombre || (!n && /^Convenio /.test(cv.nombre))) return;
    void apiNombrarConvenio(cv.id, n).then(() => { alRenombrar(cv.id, n || `Convenio ${cv.id}`); cargar(); alCambiar(); });
  };
  const guardarNit = (cv: string) => {
    const n = (nits[cv] || '').trim();
    if (n === (datos.nits?.[cv]?.nit || '')) return;
    void apiNitConvenio(cv, n).then((r) => { setErrNit((x) => ({ ...x, [cv]: r.error || '' })); if (!r.error) { cargar(); alCambiar(); } });
  };
  const faltan = convenios.filter((cv) => !(bodegas[cv.id]?.remitentes.length || asignados[cv.id]));
  return (
    <div style={{ marginTop: 14, borderTop: '1px solid var(--df-border)', paddingTop: 12 }}>
      <div style={{ fontWeight: 700, fontSize: 13 }}>Bodega de cada proveedor</div>
      <p style={ayuda}>El remitente de la guía es a donde la transportadora <b>devuelve</b> el paquete. Por eso cada proveedor sale desde SU bodega: si un pedido de un proveedor sale con la bodega de otro, la devolución le llega al otro. Ponle nombre a cada convenio y fija su bodega, o escribe su <b>NIT</b>: las bodegas que en Effi estén registradas con ese NIT quedan vinculadas solas.</p>
      {faltan.length > 0 && (
        <div style={{ background: 'rgba(245, 158, 11, .12)', border: '1px solid var(--df-warning, #F59E0B)', borderRadius: 8, padding: '8px 10px', fontSize: 12.5, lineHeight: 1.45, marginBottom: 10 }}>
          <IcoTexto n="alerta" tam={13} />Falta la bodega de <b>{faltan.map((cv) => (/^Convenio /.test(cv.nombre) ? `convenio ${cv.id}` : cv.nombre)).join(', ')}</b>.{' '}
          {convenios.length === 1 ? 'Mientras sea tu único proveedor (y no despaches mercancía propia), sus guías salen desde tu remitente por defecto.' : datos.guiaAutomatica ? 'Sus pedidos no tendrán guía automática hasta que la fijes (la eliges en el pedido).' : 'Sus pedidos te pedirán elegirla al crear la guía.'}
        </div>
      )}
      {malas.length > 0 && (
        <div style={{ background: 'rgba(220, 38, 38, .08)', border: '1px solid #DC2626', borderRadius: 8, padding: '8px 10px', fontSize: 12.5, lineHeight: 1.45, marginBottom: 10 }}>
          <button onClick={() => setVerMalas((v) => !v)} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 800, fontSize: 12.5, color: '#B91C1C', textAlign: 'left' }}>
            {verMalas ? '▾' : '▸'} <IcoTexto n="alerta" tam={13} />{malas.length} guía{malas.length === 1 ? '' : 's'} de los últimos 60 días salieron desde la bodega de otro proveedor
          </button>
          {verMalas && (
            <>
              <div style={{ margin: '6px 0', color: 'var(--df-text-body)' }}>Si todavía no la recogen: abre el pedido, anula la guía y créala otra vez con la bodega correcta. Si ya la recogieron: avisa a la bodega que aparece en la guía, porque si el cliente no recibe, la devolución le llega a ella.</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {malas.map((m) => (
                  <div key={m.orderId} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 6, borderTop: '1px solid rgba(220,38,38,.25)', paddingTop: 4 }}>
                    <span><b>{m.numero}</b> · {m.proveedor}{m.guia ? ` · guía ${m.guia}` : ''}</span>
                    <span>Salió desde {nombreRem(m.usado)}{duenos[m.usado]?.length ? ` (de ${duenos[m.usado].join(' / ')})` : ''}</span>
                    <span>{m.correcta.length ? `Debía: ${m.correcta.map(nombreRem).join(' o ')}` : ''}</span>
                    <span style={{ fontWeight: 700, color: m.recogida ? '#B91C1C' : 'var(--df-warning, #B45309)' }}>{m.recogida ? `Ya recogida (${m.estado})` : `${m.estado || 'Por recoger'}: aún se puede anular`}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {convenios.map((cv) => {
          const b = bodegas[cv.id];
          const fija = asignados[cv.id] || '';
          const marcadas = (b?.remitentes || []).filter((r) => r !== fija);
          const nombreProv = nombres[cv.id] || (/^Convenio /.test(cv.nombre) ? `convenio ${cv.id}` : cv.nombre);
          const pistas = (b?.historial || []).filter((h) => h.remitente !== fija && remitentes.some((r) => r.id === h.remitente));
          return (
            <div key={cv.id} style={{ border: `1px solid ${fija || marcadas.length ? 'var(--df-border)' : 'var(--df-warning, #F59E0B)'}`, borderRadius: 8, padding: '8px 10px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 8, alignItems: 'end' }}>
                <div>
                  <label style={lbl}>Proveedor del convenio <b>{cv.id}</b></label>
                  <input value={nombres[cv.id] || ''} onChange={(e) => setNombres((x) => ({ ...x, [cv.id]: e.target.value }))} onBlur={() => guardarNombre(cv)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} placeholder="Nombre del proveedor (ej. Fares)" style={inp} />
                </div>
                <div>
                  <label style={lbl}>NIT o cédula del proveedor</label>
                  <input value={nits[cv.id] || ''} inputMode="numeric" onChange={(e) => setNits((x) => ({ ...x, [cv.id]: e.target.value }))} onBlur={() => guardarNit(cv.id)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} placeholder="Ej. 900123456" style={inp} />
                </div>
                <Select label="Su bodega (remitente)" value={fija && remitentes.some((r) => r.id === fija) ? fija : ''} vacio={marcadas.length ? 'La vinculada (por NIT o por su nombre)' : 'Sin fijar'}
                  onChange={(v) => fijar(cv.id, v)} opciones={remitentes} />
              </div>
              <div style={{ fontSize: 11.5, marginTop: 5, lineHeight: 1.45 }}>
                {fija ? <span style={{ color: 'var(--df-brand-dark)', fontWeight: 600 }}>✓ Los pedidos de {nombreProv} salen desde esta bodega.</span>
                  : marcadas.length === 1 ? <span style={{ color: 'var(--df-brand-dark)', fontWeight: 600 }}>✓ Salen desde {nombreRem(marcadas[0])} ({datos.nits?.[cv.id]?.remitentes.includes(marcadas[0]) ? 'registrada en Effi con su NIT' : `la marcaste como de ${nombreProv}`}).</span>
                  : marcadas.length > 1 ? <span style={{ color: 'var(--df-warning, #B45309)', fontWeight: 600 }}><IcoTexto n="alerta" tam={13} />{nombreProv} tiene varias bodegas vinculadas: fija desde cuál salen sus pedidos.</span>
                  : <span style={{ color: 'var(--df-warning, #B45309)', fontWeight: 600 }}><IcoTexto n="alerta" tam={13} />Sin bodega: elige la de {nombreProv}.</span>}
                {errNit[cv.id] && <div style={{ marginTop: 4, color: 'var(--df-danger-dark)', fontWeight: 600 }}>{errNit[cv.id]}</div>}
                {datos.nits?.[cv.id] && !errNit[cv.id] && (
                  <div style={{ marginTop: 4, color: 'var(--df-text-muted)' }}>
                    {datos.nits[cv.id].remitentes.length
                      ? <>🔗 NIT {datos.nits[cv.id].nit}{datos.nits[cv.id].origen === 'proveedor' ? ' (de su cuenta de proveedor)' : ''}: {datos.nits[cv.id].remitentes.length === 1 ? 'vinculada' : 'vinculadas'} {datos.nits[cv.id].remitentes.map(nombreRem).join(' · ')}</>
                      : <>NIT {datos.nits[cv.id].nit}{datos.nits[cv.id].origen === 'proveedor' ? ' (de su cuenta de proveedor)' : ''}: ninguna bodega de tu Effi está registrada con ese NIT. Fíjala a mano.</>}
                  </div>
                )}
                {!fija && pistas.length > 0 && (
                  <div style={{ marginTop: 4, color: 'var(--df-text-muted)' }}>
                    Sus guías han salido desde:{' '}
                    {pistas.map((h) => {
                      const ajena = (duenos[h.remitente] || []).filter((n) => n.toLowerCase() !== nombreProv.toLowerCase());
                      return (
                        <span key={h.remitente} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginRight: 10 }}>
                          {nombreRem(h.remitente)} ({h.envios})
                          {ajena.length ? <b style={{ color: '#B91C1C' }}>· es de {ajena.join(' / ')}</b>
                            : <button onClick={() => fijar(cv.id, h.remitente)} style={{ background: 'none', border: '1px solid var(--df-purple-border, var(--df-border))', borderRadius: 6, padding: '1px 7px', fontFamily: 'inherit', fontSize: 11, fontWeight: 700, color: 'var(--df-purple)', cursor: 'pointer' }}>Es esta</button>}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Nombre de bodega y proveedor de cada remitente: Effi les pone a todos el nombre de la tienda y solo se distinguen por la dirección. */
function NombresBodegas({ remitentes, alCambiar }: { remitentes: { id: string; nombre: string; alias?: string; ciudad?: string; direccion?: string; proveedores?: string[]; productos?: string[]; nit?: string }[]; alCambiar: () => void }) {
  const sinNombre = remitentes.filter((r) => !r.alias && !r.proveedores?.length && !r.productos?.length).length;
  const [abierto, setAbierto] = useState(false);
  const [datos, setDatos] = useState<Record<string, { alias: string; proveedor: string }>>({});
  const [provs, setProvs] = useState<string[]>([]);
  useEffect(() => { setDatos(Object.fromEntries(remitentes.map((r) => [r.id, { alias: r.alias || '', proveedor: r.proveedores?.[0] || '' }]))); }, [remitentes]);
  useEffect(() => { void apiRemitentesConvenio().then((r) => r.data && setProvs(r.data.convenios.map((c) => c.nombre).filter((n) => !/^Convenio /.test(n)))); }, []);
  if (!remitentes.length) return null;
  const guardar = (r: { id: string; alias?: string; proveedores?: string[] }) => {
    const d = datos[r.id] || { alias: '', proveedor: '' };
    if (d.alias === (r.alias || '') && d.proveedor === (r.proveedores?.[0] || '')) return;
    void apiDatosRemitente(r.id, d).then(alCambiar);
  };
  const campo = (id: string, k: 'alias' | 'proveedor', v: string) => setDatos((x) => ({ ...x, [id]: { ...(x[id] || { alias: '', proveedor: '' }), [k]: v } }));
  return (
    <div style={{ marginTop: 14, borderTop: '1px solid var(--df-border)', paddingTop: 12 }}>
      <button onClick={() => setAbierto((a) => !a)} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700, fontSize: 13, color: 'var(--df-text)' }}>{abierto ? '▾' : '▸'} Tus remitentes: bodega y proveedor {sinNombre ? `(${sinNombre} sin identificar)` : ''}</button>
      <p style={ayuda}>Ponle nombre a cada bodega y, si es de un proveedor, escribe su nombre igual que el del convenio: así sus pedidos salen solos desde ahí (bodega · proveedor). Déjalo vacío si la bodega es tuya.</p>
      {abierto && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <datalist id="df-proveedores-effi">{provs.map((p) => <option key={p} value={p} />)}</datalist>
          {remitentes.map((r) => (
            <div key={r.id} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 8, alignItems: 'center', border: '1px solid var(--df-border)', borderRadius: 8, padding: '7px 9px' }}>
              <div style={{ fontSize: 12, minWidth: 0 }}><b>#{r.id}</b> · {[r.ciudad, r.direccion].filter(Boolean).join(' · ') || 'Sin dirección en Effi'}{r.nit ? <span style={{ color: 'var(--df-text-faint)' }}> · NIT {r.nit}</span> : null}
                {!!r.productos?.length && <div style={{ fontSize: 11.5, color: 'var(--df-brand-dark)' }}><IcoTexto n="paquete" tam={12} />{r.productos.slice(0, 3).join(', ')}{r.productos.length > 3 ? ` y ${r.productos.length - 3} más` : ''}</div>}
              </div>
              <input value={datos[r.id]?.alias || ''} onChange={(e) => campo(r.id, 'alias', e.target.value)} onBlur={() => guardar(r)} placeholder="Bodega (ej. Bodega Medellín)" style={{ ...inp, padding: '7px 9px' }} />
              <input list="df-proveedores-effi" value={datos[r.id]?.proveedor || ''} onChange={(e) => campo(r.id, 'proveedor', e.target.value)} onBlur={() => guardar(r)} placeholder="Proveedor (ej. Fares)" style={{ ...inp, padding: '7px 9px' }} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Select({ label, value, onChange, opciones, vacio = 'Selecciona…' }: { label: string; value: string; onChange: (v: string) => void; opciones: { id: string; nombre: string }[]; vacio?: string }) {
  return (
    <div>
      <label style={lbl}>{label}</label>
      <Dropdown value={value} onChange={onChange} ariaLabel={label} placeholder={vacio} options={[{ value: '', label: vacio }, ...opciones.map((o) => ({ value: o.id, label: o.nombre || `#${o.id}` }))]} />
    </div>
  );
}

export function EffiApiCard({ df }: { df: DealFlowState }) {
  const est = df.effiApi;
  const [apiKey, setApiKey] = useState('');
  const [msg, setMsg] = useState('');
  const [cargando, setCargando] = useState(false);
  const [listas, setListas] = useState<EffiListas | null>(null);
  const [cfg, setCfg] = useState<EffiApiEstado>({ conectado: false });
  const [secreto, setSecreto] = useState('');
  const [eventos, setEventos] = useState<EffiEvento[]>([]);
  const [verEventos, setVerEventos] = useState(false);
  const [copiado, setCopiado] = useState('');
  const [abierta, setAbierta] = useState(false);
  const [convenios, setConvenios] = useState<{ id: string; nombre: string; manual?: boolean }[] | null>(null);
  const [nuevoConv, setNuevoConv] = useState({ id: '', nombre: '' });
  const [buscandoConv, setBuscandoConv] = useState(false);

  useEffect(() => { void df.cargarEffiApi(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setCfg(est); }, [est]);
  useEffect(() => {
    if (!est.conectado || !abierta || listas) return;
    void apiEffiApiListas().then((r) => { if (r.data) setListas(r.data); else setMsg(r.error || 'No pudimos leer tu configuración de Effi.'); });
  }, [est.conectado, abierta]); // eslint-disable-line react-hooks/exhaustive-deps
  const recargarListas = () => void apiEffiApiListas().then((r) => { if (r.data) setListas(r.data); });

  const set = (patch: Partial<EffiApiEstado>) => setCfg((c) => ({ ...c, ...patch }));
  const guia: EffiGuiaCfg = { activa: false, transportadora: '', servicio: '', formaPagoFlete: '', remitente: '', peso: 1, volumen: 1, alto: 10, ancho: 10, largo: 10, ...(cfg.guia || {}) };
  const setGuia = (patch: Partial<EffiGuiaCfg>) => set({ guia: { ...guia, ...patch } });
  const transp = listas?.transportadoras.find((t) => t.id === guia.transportadora);
  const bodegas = useMemo(() => (listas?.bodegas || []).filter((b) => !cfg.sucursal || b.sucursal === cfg.sucursal), [listas, cfg.sucursal]);
  const forma = listas?.formasPago.find((f) => f.id === cfg.formaPago);
  const copiar = (t: string, q: string) => { void navigator.clipboard?.writeText(t); setCopiado(q); setTimeout(() => setCopiado(''), 1500); };

  // Conexión automática: se corren los pasos uno por uno y se ven avanzar.
  type EstadoPaso = 'espera' | 'corriendo' | 'ok' | 'aviso';
  const PASOS_AUTO: { id: 'config' | 'convenios' | 'productos'; titulo: string; icono: NombreIcono }[] = [
    { id: 'config', titulo: 'Configurando de dónde salen tus remisiones', icono: 'bodega' as NombreIcono },
    { id: 'convenios', titulo: 'Buscando tus convenios dropshipping', icono: 'aliado' as NombreIcono },
    { id: 'productos', titulo: 'Conectando tus productos y su stock', icono: 'paquete' as NombreIcono },
  ];
  const [auto, setAuto] = useState<Record<string, { estado: EstadoPaso; detalle: string }> | null>(null);
  const autoconfigurar = async () => {
    const st: Record<string, { estado: EstadoPaso; detalle: string }> = Object.fromEntries(PASOS_AUTO.map((p) => [p.id, { estado: 'espera' as EstadoPaso, detalle: '' }]));
    setAuto({ ...st });
    for (const p of PASOS_AUTO) {
      st[p.id] = { estado: 'corriendo', detalle: '' }; setAuto({ ...st });
      const r = await apiEffiAutoconfigurar(p.id);
      st[p.id] = { estado: r.data?.ok ? 'ok' : 'aviso', detalle: r.data?.detalle || r.error || 'No se pudo completar.' }; setAuto({ ...st });
    }
    void apiEffiApiListas().then((r) => { if (r.data) setListas(r.data); }); // recarga las listas
    await df.cargarEffiApi();
    setMsg('✓ Listo. Revisa abajo lo que elegimos y cámbialo si quieres.');
  };
  const conectar = async () => {
    setCargando(true); setMsg('Verificando la API key con Effi…');
    const r = await apiEffiApiConectar(apiKey.trim());
    setCargando(false);
    if (r.error) { setMsg(r.error); return; }
    setApiKey(''); setMsg(''); setAbierta(true);
    await df.cargarEffiApi();
    await autoconfigurar();
  };
  const guardar = async () => {
    setCargando(true); setMsg('Guardando…');
    const r = await apiEffiApiConfig({ ...cfg, formaPagoContado: !!forma?.contado });
    setCargando(false);
    if (r.error || !r.data) { setMsg(r.error || 'No se pudo guardar.'); return; }
    setMsg(r.data.listo ? '✓ Configuración guardada. Ya puedes despachar pedidos a Effi.' : 'Guardado. Falta elegir sucursal, bodega, centro de costos y forma de pago.');
    await df.cargarEffiApi();
  };
  const guardarSecreto = async () => {
    const r = await apiEffiApiSecreto(secreto.trim());
    if (r.error) { setMsg(r.error); return; }
    setSecreto(''); setMsg(`✓ Secreto guardado (${r.data?.secretos || 1} en total). Los avisos de Effi se verifican con ellos.`);
    await df.cargarEffiApi();
  };
  // API key renovada en Effi: se cambia solo la clave; la configuración (sucursal, bodega, guía, convenios) se conserva.
  const [nuevaKey, setNuevaKey] = useState('');
  const [cambiandoKey, setCambiandoKey] = useState(false);
  const cambiarKey = async () => {
    setCargando(true); setMsg('Verificando la nueva API key con Effi…');
    const r = await apiEffiApiConectar(nuevaKey.trim());
    setCargando(false);
    if (r.error) { setMsg(r.error); return; }
    setNuevaKey(''); setCambiandoKey(false); setListas(null);
    await df.cargarEffiApi();
    recargarListas();
    setMsg('✓ API key cambiada. Se conservó toda tu configuración de Effi.');
  };
  const desconectar = async () => {
    if (!confirm('¿Desconectar Effi? Se borra la configuración de Effi en DealFlow (sucursal, bodega, guía, convenios). Los pedidos ya enviados conservan su remisión.\n\nSi solo renovaste la API key, usa «Cambiar API key»: así no pierdes la configuración.')) return;
    await apiEffiApiDesconectar();
    setListas(null); setMsg('Effi desconectado.');
    await df.cargarEffiApi();
  };
  // Busca en Effi los convenios dropshipping que la tienda ya usó (no hay listado en la API).
  const detectarConvenios = async () => {
    setBuscandoConv(true);
    const r = await apiEffiConvenios();
    setBuscandoConv(false);
    if (r.error || !r.data) { setMsg(r.error || 'No pudimos consultar los convenios.'); return; }
    setConvenios(r.data.convenios);
    // Los detectados quedan guardados en el servidor (aparecen al despachar y en cada producto).
    setCfg((c) => ({ ...c, convenios: [...(c.convenios || []), ...r.data!.convenios.filter((x) => !(c.convenios || []).some((g) => g.id === x.id)).map(({ id, nombre }) => ({ id, nombre }))] }));
    if (r.data.convenios.length === 1 && !cfg.convenioDropshipping) set({ convenioDropshipping: r.data.convenios[0].id });
    setMsg(`✓ ${r.data.convenios.length} convenio${r.data.convenios.length === 1 ? '' : 's'} encontrados y guardados.`);
  };
  const cargarEventos = async () => {
    setVerEventos((v) => !v);
    const r = await apiEffiApiEventos();
    if (r.data) setEventos(r.data.eventos);
  };


  return (
    <IntegracionFila
      logo={<LogoInteg src="/logos/effi.png" alt="Effi" />}
      nombre="Effi"
      desc="Crea el cliente y la remisión de venta en Effi (con la guía si quieres) y recibe los estados por webhook."
      estado={est.listo ? 'on' : est.conectado ? 'pendiente' : 'off'}
      estadoTexto={est.listo ? 'Listo para despachar' : undefined}
      abierta={abierta}
      onToggle={() => setAbierta((v) => !v)}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

      {!est.conectado && (
        <div>
          <p style={ayuda}>En Effi ve a <b>Administración → Usuarios del sistema → Ver más detalles</b> del usuario que usará DealFlow y copia su <b>API key</b>. Ese usuario necesita permisos de clientes, artículos, remisiones de venta y guías.</p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <input value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="API key de Effi (32 a 40 caracteres)" style={{ ...inp, flex: 1, minWidth: 240, fontFamily: "'JetBrains Mono',monospace" }} />
            <button onClick={conectar} disabled={cargando || apiKey.trim().length < 32} style={{ ...btn, opacity: cargando || apiKey.trim().length < 32 ? 0.6 : 1 }}>Conectar Effi</button>
          </div>
        </div>
      )}

      {auto && (
        <div style={{ border: '1px solid var(--df-purple-border)', borderRadius: 12, padding: '12px 14px', background: 'var(--df-purple-subtle)', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <style>{`@keyframes dfAutoGira { to { transform: rotate(360deg) } } @keyframes dfAutoEntra { from { opacity: 0; transform: translateX(-6px) } to { opacity: 1; transform: none } } @keyframes dfAutoBarra { 0% { background-position: 0 0 } 100% { background-position: 40px 0 } }`}</style>
          <div style={{ fontWeight: 800, fontSize: 13.5, color: 'var(--df-purple)' }}><IcoTexto n="rapido" tam={14} />Conexión automática</div>
          {PASOS_AUTO.map((p, i) => {
            const e = auto[p.id];
            const ico = e.estado === 'corriendo' ? <span style={{ display: 'inline-block', animation: 'dfAutoGira .9s linear infinite' }}>⟳</span> : e.estado === 'ok' ? <Icono nombre="ok" tam={16} color="var(--df-success)" /> : e.estado === 'aviso' ? <Icono nombre="alerta" tam={16} color="#B45309" /> : '○';
            return (
              <div key={p.id} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', opacity: e.estado === 'espera' ? 0.5 : 1, animation: `dfAutoEntra .4s ${i * 0.08}s both` }}>
                <span style={{ width: 22, textAlign: 'center', fontSize: 15 }}>{ico}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700 }}><IcoTexto n={p.icono} tam={14} degradado />{p.titulo}</div>
                  {e.estado === 'corriendo' && <div style={{ marginTop: 5, height: 4, borderRadius: 999, background: 'repeating-linear-gradient(90deg, var(--df-purple) 0 20px, transparent 20px 40px)', animation: 'dfAutoBarra .6s linear infinite', opacity: 0.6 }} />}
                  {e.detalle && <div style={{ fontSize: 12, color: e.estado === 'aviso' ? 'var(--df-warning)' : 'var(--df-text-muted)', marginTop: 2, lineHeight: 1.45 }}>{e.detalle}</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {msg && <div style={{ fontSize: 12.5, fontWeight: 600, color: msg.startsWith('✓') ? 'var(--df-purple)' : msg.includes('…') ? 'var(--df-text-muted)' : 'var(--df-danger-dark)' }}>{msg}</div>}

      {est.conectado && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Siempre visible (aunque Effi rechace la clave y no carguen las listas). */}
          <div style={{ border: '1px solid var(--df-border)', borderRadius: 12, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, color: 'var(--df-text-muted)', flex: 1, minWidth: 200 }}>API key ····{est.apiKeyFin} · vence cada 360 días. Si la renovaste en Effi, cámbiala aquí.</span>
              <button onClick={() => setCambiandoKey((v) => !v)} style={btnSec}>{cambiandoKey ? 'Cancelar' : 'Cambiar API key'}</button>
              <button onClick={desconectar} style={{ ...btnSec, color: 'var(--df-danger)', borderColor: 'var(--df-danger-border)' }}>Desconectar</button>
            </div>
            {cambiandoKey && (
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <input value={nuevaKey} onChange={(e) => setNuevaKey(e.target.value)} placeholder="Nueva API key de Effi (32 a 40 caracteres)" style={{ ...inp, flex: 1, minWidth: 240, fontFamily: "'JetBrains Mono',monospace" }} />
                <button onClick={cambiarKey} disabled={cargando || nuevaKey.trim().length < 32} style={{ ...btn, opacity: cargando || nuevaKey.trim().length < 32 ? 0.6 : 1 }}>Guardar nueva API key</button>
              </div>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button onClick={() => void autoconfigurar()} disabled={!!auto && Object.values(auto).some((x) => x.estado === 'corriendo')} style={{ ...btn, background: 'linear-gradient(90deg, var(--df-purple), #6366F1)' }}><IcoTexto n="rapido" />Configurar todo automático</button>
            <span style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>Elige la configuración, detecta tus convenios y conecta tus productos con su stock. No cambia lo que ya elegiste.</span>
          </div>
          <VerificacionEffi />
          {!listas ? <div style={{ color: 'var(--df-text-muted)', fontSize: 13 }}>{msg && !msg.startsWith('✓') && !msg.includes('…') ? 'No se pudo leer tu configuración de Effi. Si renovaste la API key en Effi, cámbiala arriba con «Cambiar API key».' : 'Leyendo tu configuración de Effi…'}</div> : (
            <>
              {/* 1. Remisión */}
              <div>
                <div style={titulo}>1 · De dónde sale la remisión</div>
                <p style={ayuda}>Cada pedido se crea en Effi como <b>remisión de venta</b>. El cliente se registra con tipo de documento <b>Cédula</b> y su <b>celular</b> como número.</p>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 12 }}>
                  <Select label="Sucursal" value={cfg.sucursal || ''} onChange={(v) => set({ sucursal: v, bodega: '' })} opciones={listas.sucursales} />
                  <Select label="Bodega" value={cfg.bodega || ''} onChange={(v) => set({ bodega: v })} opciones={bodegas} />
                  <Select label="Centro de costos" value={cfg.centroCostos || ''} onChange={(v) => set({ centroCostos: v })} opciones={listas.centrosCostos} />
                  <Select label="Forma de pago (contra entrega)" value={cfg.formaPago || ''} onChange={(v) => set({ formaPago: v })} opciones={listas.formasPago.map((f) => ({ id: f.id, nombre: `${f.nombre} · ${f.contado ? 'contado' : 'crédito'}` }))} />
                  {forma?.contado && <Select label="Medio de pago" value={cfg.medioPago || ''} onChange={(v) => set({ medioPago: v })} opciones={listas.mediosPago} />}
                  {forma?.contado && <Select label="Caja" value={cfg.caja || ''} onChange={(v) => set({ caja: v })} opciones={listas.cajas} vacio="(si el medio es efectivo)" />}
                  {forma?.contado && <Select label="Cuenta bancaria" value={cfg.cuenta || ''} onChange={(v) => set({ cuenta: v })} opciones={listas.cuentas} vacio="(si el medio es banco)" />}
                  <div>
                    <label style={lbl}>Artículo flete (ID en Effi)</label>
                    <input value={cfg.articuloFlete || ''} onChange={(e) => set({ articuloFlete: e.target.value.replace(/\D/g, '') })} placeholder="Opcional: cobra el envío" style={inp} />
                  </div>
                  <div>
                    <label style={lbl}>Días para la entrega</label>
                    <input type="number" min={0} value={cfg.diasEntrega ?? 3} onChange={(e) => set({ diasEntrega: Number(e.target.value) })} style={inp} />
                  </div>
                </div>
                {forma && !forma.contado && <p style={{ ...ayuda, margin: '10px 0 0' }}>Con forma de pago a <b>crédito</b> la remisión queda con saldo por cobrar, y ese saldo es el valor del recaudo de la guía.</p>}
                <div style={{ marginTop: 14, background: 'var(--df-bg)', border: '1px solid var(--df-border)', borderRadius: 10, padding: 12 }}>
                  <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 3 }}>Convenio dropshipping</div>
                  <p style={{ ...ayuda, margin: '0 0 10px' }}>Si vendes artículos de un <b>proveedor dropshipping</b> en Effi, la remisión debe llevar el convenio: así Effi <b>no exige stock en tu bodega</b> (lo despacha el proveedor). DealFlow elige <b>solo</b> el convenio de cada producto según sus ventas anteriores en Effi (y lo aprende de cada envío); el que pongas aquí se usa solo para productos de proveedor que todavía no tienen ventas. Los tuyos siguen como mercancía propia.</p>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <input value={cfg.convenioDropshipping || ''} onChange={(e) => set({ convenioDropshipping: e.target.value.replace(/[^A-Za-z0-9_-]/g, '') })} placeholder="Código del convenio" style={{ ...inp, width: 200, flex: '0 0 auto' }} />
                    <button onClick={detectarConvenios} disabled={buscandoConv} style={btnSec}>{buscandoConv ? 'Buscando…' : <><IcoTexto n="buscar" tam={13} />Detectar en Effi</>}</button>
                  </div>
                  {(() => {
                    // Todos los convenios: los agregados a mano + los detectados en Effi (sin repetir).
                    const propios = cfg.convenios || [];
                    const todos = [...propios.map((c) => ({ ...c, manual: true })), ...(convenios || []).filter((c) => !propios.some((p) => p.id === c.id))];
                    // Los convenios se guardan AL INSTANTE (antes solo con "Guardar" y no llegaban al pedido).
                    const guardarConvenios = (convenios: { id: string; nombre: string }[], extra: Partial<EffiApiEstado> = {}) => {
                      set({ convenios, ...extra });
                      void apiEffiApiConfig({ convenios, ...extra }).then((r) => setMsg(r.error ? r.error : '✓ Convenios guardados.'));
                    };
                    const quitar = (id: string) => guardarConvenios(propios.filter((p) => p.id !== id), cfg.convenioDropshipping === id ? { convenioDropshipping: '' } : {});
                    const agregar = () => {
                      const id = nuevoConv.id.replace(/[^A-Za-z0-9_-]/g, '');
                      if (!id || propios.some((p) => p.id === id)) return;
                      guardarConvenios([...propios, { id, nombre: nuevoConv.nombre.trim() || `Convenio ${id}` }]);
                      setNuevoConv({ id: '', nombre: '' });
                    };
                    return (
                      <div style={{ marginTop: 10 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>Tus convenios {todos.length ? `(${todos.length})` : ''}</div>
                        {convenios && convenios.length === 0 && !propios.length && <div style={{ fontSize: 12.5, color: 'var(--df-text-muted)', marginBottom: 6 }}>No encontramos remisiones con convenio en tu Effi. Agrégalos abajo (los ves en Effi → Dropshipping → Convenios).</div>}
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {todos.map((c) => (
                            <span key={c.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, border: `1px solid ${cfg.convenioDropshipping === c.id ? 'var(--df-purple)' : 'var(--df-border)'}`, borderRadius: 8, padding: '3px 4px 3px 9px', fontSize: 12, background: 'var(--df-surface)' }}>
                              <button onClick={() => guardarConvenios(propios.some((x) => x.id === c.id) ? propios : [...propios, { id: c.id, nombre: c.nombre }], { convenioDropshipping: c.id })} title="Usar por defecto para productos de proveedor sin ventas" style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, color: 'var(--df-text)' }}>{cfg.convenioDropshipping === c.id ? '★ ' : ''}{c.nombre} · <b>{c.id}</b></button>
                              {c.manual ? <button onClick={() => quitar(c.id)} title="Quitar" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--df-text-faint)', fontSize: 13, padding: '0 3px' }}>×</button> : <span style={{ fontSize: 10.5, color: 'var(--df-text-faint)', padding: '0 4px' }}>detectado</span>}
                            </span>
                          ))}
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                          <input value={nuevoConv.nombre} onChange={(e) => setNuevoConv((v) => ({ ...v, nombre: e.target.value }))} placeholder="Nombre (ej. Proveedor Ana)" style={{ ...inp, width: 190, flex: '0 0 auto' }} />
                          <input value={nuevoConv.id} onChange={(e) => setNuevoConv((v) => ({ ...v, id: e.target.value.replace(/[^A-Za-z0-9_-]/g, '') }))} onKeyDown={(e) => e.key === 'Enter' && agregar()} placeholder="Código del convenio" style={{ ...inp, width: 160, flex: '0 0 auto' }} />
                          <button onClick={agregar} disabled={!nuevoConv.id} style={{ ...btnSec, opacity: nuevoConv.id ? 1 : 0.6 }}>＋ Agregar convenio</button>
                        </div>
                        <p style={{ ...ayuda, margin: '6px 0 0', fontSize: 11.5 }}>Toca un convenio para dejarlo <b>por defecto</b> (★). Se guardan solos.</p>
                      </div>
                    );
                  })()}
                  <p style={{ ...ayuda, margin: '8px 0 0', fontSize: 11.5 }}>Si lo dejas vacío y el pedido trae artículos de proveedor, DealFlow intenta detectarlo solo la primera vez.</p>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 12, fontSize: 13, cursor: 'pointer' }}>
                  <input type="checkbox" checked={!!cfg.autoDespacho} onChange={(e) => set({ autoDespacho: e.target.checked })} />
                  <span><b>Enviar solo a Effi</b> cada pedido que cierre el bot, sin tocar ningún botón.</span>
                </label>
              </div>

              {/* 2. Guía */}
              <div style={seccion}>
                <div style={titulo}>
                  2 · Guía de transporte
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12.5, marginLeft: 'auto', cursor: 'pointer' }}>
                    <input type="checkbox" checked={guia.activa} onChange={(e) => setGuia({ activa: e.target.checked })} /> Crear la guía automáticamente
                  </label>
                </div>
                <p style={ayuda}>Si la activas, apenas se crea la remisión DealFlow también crea la guía con la transportadora que elijas, y le avisa la guía al cliente por WhatsApp. Si no, la generas tú dentro de Effi.</p>
                {guia.activa && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 12 }}>
                    <Select label="Transportadora" value={guia.transportadora} onChange={(v) => setGuia({ transportadora: v, servicio: servicioMasLiviano(listas.transportadoras.find((t) => t.id === v)?.servicios), formaPagoFlete: '' })} opciones={listas.transportadoras.map((t) => ({ id: t.id, nombre: t.effi ? `${t.nombre} (Effi: ${t.effi})` : t.nombre }))} />
                    <Select label="Servicio" value={guia.servicio} onChange={(v) => setGuia({ servicio: v })} opciones={transp?.servicios || []} />
                    <Select label="Pago del flete" value={guia.formaPagoFlete} onChange={(v) => setGuia({ formaPagoFlete: v })} opciones={transp?.formasPago || []} />
                    <div><label style={lbl}>Peso (kg)</label><input type="number" min={0.1} step={0.1} value={guia.peso} onChange={(e) => setGuia({ peso: Number(e.target.value) })} style={inp} /></div>
                    <div><label style={lbl}>Peso volumétrico (kg)</label><input type="number" min={0.1} step={0.1} value={guia.volumen} onChange={(e) => setGuia({ volumen: Number(e.target.value) })} style={inp} /></div>
                    <div><label style={lbl}>Alto × ancho × largo (cm)</label>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {(['alto', 'ancho', 'largo'] as const).map((k) => <input key={k} type="number" min={1} value={guia[k]} onChange={(e) => setGuia({ [k]: Number(e.target.value) })} style={{ ...inp, padding: '9px 6px' }} />)}
                      </div>
                    </div>
                  </div>
                )}
                <div style={{ marginTop: 14, borderTop: '1px solid var(--df-border)', paddingTop: 12, maxWidth: 560 }}>
                  {listas.avisoRemitentes
                    ? <div style={{ fontSize: 12, color: 'var(--df-danger-dark)', fontWeight: 600, marginBottom: 8 }}>⚠️ {listas.avisoRemitentes}</div>
                    : <div style={{ fontSize: 11.5, color: 'var(--df-text-muted)', marginBottom: 8 }}>Effi entregó {listas.remitentes.length} bodega{listas.remitentes.length === 1 ? '' : 's'} (remitentes vigentes). Si en Effi tienes más, revisa que no estén anuladas.</div>}
                  <Select label="Remitente por defecto" vacio="Ninguno (lo eliges en cada pedido)" value={listas.remitentes.some((r) => r.id === cfg.remitenteDefecto) ? cfg.remitenteDefecto! : ''} opciones={listas.remitentes}
                    onChange={(v) => { set({ remitenteDefecto: v }); setGuia({ remitente: v }); void apiEffiApiConfig({ remitenteDefecto: v }).then((r) => setMsg(r.error ? r.error : '✓ Remitente por defecto guardado.')); }} />
                  {cfg.remitenteDefecto && !listas.remitentes.some((r) => r.id === cfg.remitenteDefecto)
                    ? <div style={{ fontSize: 11.5, color: 'var(--df-danger-dark)', marginTop: 4 }}>El remitente guardado (#{cfg.remitenteDefecto}) ya no existe en tu Effi: elige otro.</div>
                    : <div style={{ fontSize: 11.5, color: 'var(--df-text-muted)', marginTop: 4 }}>Para tu mercancía propia. Los pedidos de un proveedor salen desde la bodega de ese proveedor (abajo), no desde esta.</div>}
                </div>
                <RemitentesConvenio alCambiar={recargarListas} remitentes={listas.remitentes} version={JSON.stringify(cfg.convenios || [])}
                  alRenombrar={(id, nombre) => {
                    // El nombre que pones aquí también queda en "Tus convenios" (y al revés).
                    const lista = cfg.convenios || [];
                    set({ convenios: lista.some((c) => c.id === id) ? lista.map((c) => (c.id === id ? { ...c, nombre } : c)) : [...lista, { id, nombre }] });
                  }} />
                <NombresBodegas alCambiar={recargarListas} remitentes={listas.remitentes as (typeof listas.remitentes[number] & { alias?: string; ciudad?: string; direccion?: string; proveedores?: string[]; productos?: string[]; nit?: string })[]} />
              </div>

              <div style={{ display: 'flex', gap: 10 }}>
                <button onClick={guardar} disabled={cargando} style={btn}>Guardar configuración</button>
              </div>

              {/* Novedades de envío */}
              <div style={seccion}>
                <div style={titulo}><IcoTexto n="alerta" tam={16} degradado />Novedades de envío</div>
                <p style={ayuda}>Cuando la transportadora no puede entregar (cliente ausente, dirección errada…), DealFlow lo detecta en Effi, pone el pedido en <b>Novedad</b> y te lo muestra en Pedidos.</p>
                {([
                  ['avisarCliente', 'Avisarle al cliente por WhatsApp', 'Si pasaron más de 24 h desde su último mensaje, va con la plantilla aprobada «novedad_envio_pedido».'],
                  ['botGestiona', 'Que el asistente resuelva la novedad con el cliente', 'Le pregunta si se lo vuelven a llevar, a qué dirección y qué día, y deja la solución lista.'],
                  ['autoEnviar', 'Enviar la solución a Effi automáticamente', 'Si lo apagas, la solución queda lista en el pedido y tú la confirmas con un botón.'],
                ] as const).map(([k, t, d]) => {
                  const nv = cfg.novedades || { avisarCliente: true, botGestiona: true, autoEnviar: false };
                  return (
                    <label key={k} style={{ display: 'flex', alignItems: 'flex-start', gap: 9, marginTop: 8, fontSize: 13, cursor: 'pointer', opacity: k === 'autoEnviar' && !nv.botGestiona ? 0.5 : 1 }}>
                      <input type="checkbox" style={{ marginTop: 3 }} checked={!!nv[k]} disabled={k === 'autoEnviar' && !nv.botGestiona} onChange={(e) => set({ novedades: { ...nv, [k]: e.target.checked } })} />
                      <span><b>{t}</b><br /><span style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>{d}</span></span>
                    </label>
                  );
                })}
              </div>

              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 9, margin: '-4px 0 14px', fontSize: 13, cursor: 'pointer' }}>
                <input type="checkbox" style={{ marginTop: 3 }} checked={!!cfg.devolucionAuto} onChange={(e) => set({ devolucionAuto: e.target.checked })} />
                <span><b>Registrar la devolución en Effi automáticamente</b><br /><span style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>Cuando un pedido quede «Devuelto», DealFlow crea la devolución de venta y la mercancía vuelve a tu bodega. Si lo apagas, lo haces con un botón dentro del pedido.</span></span>
              </label>

              {/* 3. Productos: el vínculo se hace en cada producto (Productos → Variantes). */}
              <div style={seccion}>
                <div style={titulo}>3 · Productos</div>
                <p style={ayuda}><b><IcoTexto n="rapido" tam={13} />Todo es automático.</b> En los productos que se despachan por Effi, DealFlow vincula solo cada variante con su artículo (por referencia o por nombre + talla/color), al guardar el producto, al abrirlo y cada 30 min, y también las variantes nuevas. Si el producto es de un proveedor, usa el artículo vinculado al proveedor. Si hay dos artículos iguales en Effi, <b>no adivina</b>: te los muestra en el producto para que elijas con un clic. <b>Lo que elijas a mano nunca se cambia.</b> El stock llega solo de Effi cada 30 min. Para desconectar un producto entero: <b>Productos → el producto → Variantes → Effi → Quitar todo</b>.</p>
              </div>

              {/* 4. Webhooks */}
              <div style={seccion}>
                <div style={titulo}>4 · Webhooks <span style={{ fontWeight: 600, fontSize: 12, color: 'var(--df-text-faint)' }}>(opcional)</span></div>
                <p style={{ ...ayuda, background: 'var(--df-purple-subtle)', borderRadius: 8, padding: '8px 10px', color: 'var(--df-text-body)' }}>✓ <b>No necesitas crearlos.</b> DealFlow consulta a Effi solo: el estado de tus guías y las novedades cada 4 min, y el registro de todas tus guías cada 20 min. Effi no deja que otra app cree webhooks por ti; si los creas tú, los cambios llegan <b>al instante</b> en vez de cada pocos minutos.</p>
                <p style={ayuda}>En Effi ve a <b>Integraciones → Webhooks → Crear webhook</b> y crea uno por cada evento de la lista con esta misma URL (usa <b>Duplicar</b>). Plataforma destino: <b>Otra</b>. Cada webhook trae su propio <b>secreto</b>, que Effi muestra una sola vez al crearlo: pega aquí el de cada uno.</p>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
                  <code style={{ flex: 1, minWidth: 0, background: 'var(--df-bg)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '9px 11px', fontSize: 12, wordBreak: 'break-all' }}>{est.webhookUrl}</code>
                  <button onClick={() => copiar(est.webhookUrl || '', 'url')} style={btnSec}>{copiado === 'url' ? '✓ Copiada' : 'Copiar'}</button>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                  {EVENTOS_RECOMENDADOS.map((e) => <span key={e} style={{ fontSize: 11.5, fontWeight: 600, background: 'var(--df-purple-subtle)', color: 'var(--df-purple)', borderRadius: 999, padding: '4px 10px' }}>{e}</span>)}
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <input value={secreto} onChange={(e) => setSecreto(e.target.value)} placeholder={est.webhookSecretos ? `${est.webhookSecretos} secreto(s) guardado(s) ✓ · pega el de otro webhook` : 'Secreto del webhook (64 caracteres)'} style={{ ...inp, flex: 1, minWidth: 220, fontFamily: "'JetBrains Mono',monospace" }} />
                  <button onClick={guardarSecreto} disabled={secreto.trim().length < 32} style={{ ...btnSec, opacity: secreto.trim().length < 32 ? 0.6 : 1 }}>Guardar secreto</button>
                  <button onClick={cargarEventos} style={{ ...btnSec, border: 'none', color: 'var(--df-purple)', textDecoration: 'underline' }}>{verEventos ? 'Ocultar avisos' : 'Ver últimos avisos'}</button>
                </div>
                {verEventos && (
                  <div style={{ marginTop: 10, border: '1px solid var(--df-border)', borderRadius: 10, maxHeight: 240, overflowY: 'auto' }}>
                    {eventos.length === 0 ? <div style={{ padding: 12, fontSize: 12.5, color: 'var(--df-text-muted)' }}>Todavía no ha llegado ningún aviso de Effi.</div> : eventos.map((e) => (
                      <div key={e.id} style={{ padding: '8px 12px', borderBottom: '1px solid var(--df-border)', fontSize: 12 }}>
                        <span style={{ color: 'var(--df-text-faint)', fontFamily: "'JetBrains Mono',monospace" }}>{e.created_at.slice(5, 16)}</span> · {e.resumen || e.evento}
                      </div>
                    ))}
                  </div>
                )}
              </div>

            </>
          )}
        </div>
      )}
      </div>
    </IntegracionFila>
  );
}
