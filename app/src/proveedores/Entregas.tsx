import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Icono, IcoTexto } from '../components/Icono';

/*
 * «Entregas» del portal de proveedores (logística propia, ej. Haney en Bogotá).
 * El proveedor ve los pedidos que le tocan entregar con sus mensajeros, le llega una
 * notificación al celular por cada uno nuevo y los marca: En ruta → Entregado o Novedad.
 * La tienda ve el mismo estado y al cliente le llegan los avisos por WhatsApp.
 */

type EstadoEntrega = 'nuevo' | 'en_ruta' | 'entregado' | 'novedad' | 'cancelado';
interface Entrega {
  id: string; numero: number; tienda: string; cliente: string; tel: string; ciudad: string; barrio: string; direccion: string; indicaciones: string;
  total: number; estado: EstadoEntrega; novedad: string; desde: string; creado: string; items: { qty: number; nombre: string }[];
}
type Api = <T>(ruta: string, opts?: { method?: string; body?: unknown }) => Promise<{ data?: T; error?: string; status: number }>;

const ESTADO: Record<EstadoEntrega, { label: string; color: string; bg: string }> = {
  nuevo: { label: 'Por entregar', color: '#B45309', bg: 'rgba(245,158,11,.16)' },
  en_ruta: { label: 'En ruta', color: '#1D4ED8', bg: 'rgba(59,130,246,.15)' },
  novedad: { label: 'Novedad', color: '#DC2626', bg: 'rgba(239,68,68,.14)' },
  entregado: { label: 'Entregado', color: '#047857', bg: 'rgba(16,185,129,.15)' },
  cancelado: { label: 'Cancelado', color: '#64748B', bg: 'rgba(100,116,139,.14)' },
};
const MOTIVOS = ['No contestó', 'No estaba en la dirección', 'Dirección errada o incompleta', 'No tenía el dinero', 'No lo quiso recibir', 'Pidió entregarlo otro día'];
const pesos = (n: number) => '$' + Math.round(n || 0).toLocaleString('es-CO');
const hoyCO = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const diaCO = (iso: string) => new Date(new Date(iso).getTime() - 5 * 3600e3).toISOString().slice(0, 10);
const hace = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return m < 1 ? 'ahora' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.floor(m / 60)} h` : `hace ${Math.floor(m / 1440)} d`;
};
const cel10 = (t: string) => String(t || '').replace(/\D/g, '').slice(-10);

function pitido() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [0, 0.25].forEach((t) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = 880; g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.4, ctx.currentTime + t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.2);
      o.connect(g); g.connect(ctx.destination); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.22);
    });
    setTimeout(() => void ctx.close(), 900);
    navigator.vibrate?.([200, 100, 200]);
  } catch { /* sin sonido */ }
}

/** Clave pública VAPID (base64url) → bytes, para suscribirse a las notificaciones. */
function bytesClave(b64: string): Uint8Array {
  const p = '='.repeat((4 - (b64.length % 4)) % 4);
  const s = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

/** Notificaciones al celular: estado y botón para activarlas. */
function useNotificaciones(api: Api, comoAdmin: boolean) {
  const soportado = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const [estado, setEstado] = useState<'cargando' | 'activas' | 'apagadas' | 'bloqueadas' | 'no'>(soportado ? 'cargando' : 'no');
  useEffect(() => {
    if (!soportado) return;
    if (Notification.permission === 'denied') { setEstado('bloqueadas'); return; }
    void navigator.serviceWorker.ready.then((reg) => reg.pushManager.getSubscription()).then((s) => {
      setEstado(s && Notification.permission === 'granted' ? 'activas' : 'apagadas');
      // Si ya estaba suscrito, se vuelve a guardar (por si el servidor la había borrado).
      if (s && !comoAdmin) void api('/push/suscribir', { method: 'POST', body: { sub: s.toJSON() } });
    }).catch(() => setEstado('apagadas'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const activar = async (): Promise<string> => {
    if (!soportado) return 'Este navegador no recibe notificaciones.';
    if (comoAdmin) return 'En la vista de administrador no se activan notificaciones.';
    const c = await api<{ disponible: boolean; clave: string }>('/push/clave');
    if (!c.data?.disponible || !c.data.clave) return 'Las notificaciones no están disponibles en este momento.';
    const permiso = await Notification.requestPermission();
    if (permiso !== 'granted') { setEstado(permiso === 'denied' ? 'bloqueadas' : 'apagadas'); return 'Debes permitir las notificaciones.'; }
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytesClave(c.data.clave) as BufferSource }));
      const r = await api('/push/suscribir', { method: 'POST', body: { sub: sub.toJSON() } });
      if (r.error) return r.error;
      setEstado('activas');
      return '';
    } catch { return 'No pudimos activar las notificaciones en este celular.'; }
  };
  return { estado, activar };
}

export function Entregas({ api, comoAdmin, ciudades, onSalir }: { api: Api; comoAdmin: boolean; ciudades: string[]; onSalir: () => void }) {
  const [lista, setLista] = useState<Entrega[] | null>(null);
  const [error, setError] = useState('');
  const [filtro, setFiltro] = useState<'abiertas' | EstadoEntrega>('abiertas');
  const [q, setQ] = useState('');
  const [novedadDe, setNovedadDe] = useState<Entrega | null>(null);
  const [motivo, setMotivo] = useState('');
  const [ocupado, setOcupado] = useState('');
  const [aviso, setAviso] = useState('');
  const [resaltado, setResaltado] = useState(() => new URLSearchParams(location.search).get('entrega') || '');
  const vistos = useRef<Set<string> | null>(null);
  const notif = useNotificaciones(api, comoAdmin);
  const [instalar, setInstalar] = useState<{ prompt: () => Promise<void> } | null>(null);
  const esIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const instalada = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

  useEffect(() => {
    const h = (e: Event) => { e.preventDefault(); setInstalar(e as unknown as { prompt: () => Promise<void> }); };
    window.addEventListener('beforeinstallprompt', h);
    return () => window.removeEventListener('beforeinstallprompt', h);
  }, []);

  const cargar = async () => {
    const r = await api<{ activa: boolean; entregas: Entrega[] }>('/entregas');
    if (r.status === 401) return onSalir();
    if (!r.data) { setError(r.error || 'No se pudo cargar.'); return; }
    setError('');
    const nuevos = r.data.entregas.filter((e) => e.estado === 'nuevo' && vistos.current && !vistos.current.has(e.id));
    if (nuevos.length) pitido();
    vistos.current = new Set(r.data.entregas.map((e) => e.id));
    setLista(r.data.entregas);
  };
  useEffect(() => {
    void cargar();
    const t = setInterval(() => { if (!document.hidden) void cargar(); }, 20_000);
    const alVolver = () => { if (!document.hidden) void cargar(); };
    document.addEventListener('visibilitychange', alVolver);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', alVolver); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Al abrir desde la notificación, baja hasta ese pedido.
  useEffect(() => {
    if (!resaltado || !lista) return;
    const el = document.getElementById(`ent-${resaltado}`);
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => setResaltado(''), 4000); }
  }, [resaltado, lista]);

  const cambiar = async (e: Entrega, estado: 'en_ruta' | 'entregado' | 'novedad', m = '') => {
    setOcupado(e.id + estado);
    const r = await api<{ ok: true }>(`/entregas/${encodeURIComponent(e.id)}/estado`, { method: 'POST', body: { estado, motivo: m } });
    setOcupado('');
    if (r.error) { setAviso(r.error); return false; }
    setAviso(estado === 'entregado' ? `DF-${e.numero} entregado ✓` : estado === 'en_ruta' ? `DF-${e.numero} va en ruta 🛵` : `Novedad guardada en DF-${e.numero}`);
    setTimeout(() => setAviso(''), 3500);
    void cargar();
    return true;
  };

  const hoy = hoyCO();
  const cuenta = useMemo(() => {
    const l = lista || [];
    return {
      nuevo: l.filter((e) => e.estado === 'nuevo').length,
      en_ruta: l.filter((e) => e.estado === 'en_ruta').length,
      novedad: l.filter((e) => e.estado === 'novedad').length,
      entregadosHoy: l.filter((e) => e.estado === 'entregado' && diaCO(e.desde) === hoy),
      porCobrar: l.filter((e) => e.estado === 'en_ruta').reduce((s, e) => s + e.total, 0),
    };
  }, [lista, hoy]);

  const visibles = useMemo(() => {
    const nq = q.trim().toLowerCase();
    return (lista || [])
      .filter((e) => (filtro === 'abiertas' ? ['nuevo', 'en_ruta', 'novedad'].includes(e.estado) : e.estado === filtro))
      .filter((e) => !nq || `${e.numero} ${e.cliente} ${e.tel} ${e.barrio} ${e.direccion} ${e.tienda}`.toLowerCase().includes(nq))
      // Abiertas: primero las nuevas, luego en ruta y novedades; las más viejas arriba (se atienden primero).
      .sort((a, b) => filtro === 'abiertas'
        ? ['nuevo', 'novedad', 'en_ruta'].indexOf(a.estado) - ['nuevo', 'novedad', 'en_ruta'].indexOf(b.estado) || a.creado.localeCompare(b.creado)
        : b.desde.localeCompare(a.desde));
  }, [lista, filtro, q]);

  const chip = (id: typeof filtro, label: string, n?: number) => (
    <button key={id} className="pp-chip" aria-pressed={filtro === id} onClick={() => setFiltro(id)}>{label}{n !== undefined ? ` · ${n}` : ''}</button>
  );
  const accion: CSSProperties = { flex: '1 1 0', minWidth: 0, justifyContent: 'center', display: 'inline-flex', alignItems: 'center', gap: 6, padding: '11px 10px', fontSize: 14 };

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div>
        <h1 style={{ fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em', margin: '0 0 4px' }}>Entregas en {ciudades.join(', ') || 'tu ciudad'} 🛵</h1>
        <p style={{ margin: 0, color: 'var(--df-text-muted)', fontSize: 14 }}>Los pedidos de tus productos que entregas tú. Márcalos <b>en ruta</b> cuando salgan y <b>entregado</b> o <b>novedad</b> al final: la tienda y el cliente se enteran solos.</p>
      </div>

      {/* Notificaciones e instalación */}
      {notif.estado !== 'activas' && notif.estado !== 'cargando' && (
        <div className="pp-card" style={{ padding: '12px 14px', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', borderColor: '#F59E0B' }}>
          <span style={{ flex: '1 1 240px', fontSize: 13.5 }}>
            {notif.estado === 'bloqueadas' ? <>🔕 Bloqueaste las notificaciones. Actívalas en los ajustes del navegador para este sitio.</>
              : notif.estado === 'no' ? (esIOS && !instalada ? <>📲 En iPhone: toca <b>Compartir</b> → <b>Agregar a inicio</b>, abre la app desde ese ícono y aquí activas las notificaciones.</> : <>Este navegador no recibe notificaciones. Usa Chrome en Android o la app instalada en iPhone.</>)
                : <>🔔 <b>Activa las notificaciones</b> para que te suene el celular con cada pedido nuevo, aunque tengas la app cerrada.</>}
          </span>
          {notif.estado === 'apagadas' && <button className="pp-btn" style={{ background: 'var(--df-brand)', color: '#fff', borderColor: 'var(--df-brand)' }} onClick={() => void notif.activar().then((e) => { if (e) setAviso(e); })}>Activar notificaciones</button>}
        </div>
      )}
      {instalar && !instalada && (
        <div className="pp-card" style={{ padding: '12px 14px', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ flex: '1 1 240px', fontSize: 13.5 }}>📲 Instala el portal en tu celular: queda con su ícono y abre directo en tus entregas.</span>
          <button className="pp-btn" onClick={() => void instalar.prompt().then(() => setInstalar(null))}>Instalar app</button>
        </div>
      )}

      {/* Resumen */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
        {[
          ['Por entregar', String(cuenta.nuevo), ESTADO.nuevo.color],
          ['En ruta', `${cuenta.en_ruta}`, ESTADO.en_ruta.color],
          ['Con novedad', String(cuenta.novedad), ESTADO.novedad.color],
          ['Entregados hoy', `${cuenta.entregadosHoy.length} · ${pesos(cuenta.entregadosHoy.reduce((s, e) => s + e.total, 0))}`, ESTADO.entregado.color],
        ].map(([t, v, c]) => (
          <div key={t} className="pp-card" style={{ padding: '12px 14px' }}>
            <div style={{ fontSize: 12, color: 'var(--df-text-muted)', fontWeight: 700 }}>{t}</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: c }}>{v}</div>
          </div>
        ))}
      </div>
      {cuenta.porCobrar > 0 && <div style={{ fontSize: 13, color: 'var(--df-text-muted)' }}>En la calle, por cobrar: <b style={{ color: 'var(--df-text)' }}>{pesos(cuenta.porCobrar)}</b></div>}

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {chip('abiertas', 'Pendientes', cuenta.nuevo + cuenta.en_ruta + cuenta.novedad)}
        {chip('nuevo', 'Por entregar', cuenta.nuevo)}
        {chip('en_ruta', 'En ruta', cuenta.en_ruta)}
        {chip('novedad', 'Novedad', cuenta.novedad)}
        {chip('entregado', 'Entregados')}
        {chip('cancelado', 'Cancelados')}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente, barrio, pedido…" style={{ flex: '1 1 200px', minWidth: 0, border: '1px solid var(--df-border)', borderRadius: 999, padding: '8px 14px', font: 'inherit', fontSize: 13.5, background: 'var(--df-surface)', color: 'var(--df-text-body)' }} />
      </div>

      {error && <div style={{ color: 'var(--df-danger)', fontSize: 13.5 }}>{error}</div>}
      {!lista && !error && <div style={{ color: 'var(--df-text-muted)', padding: 30, textAlign: 'center' }}>Cargando tus entregas…</div>}
      {lista && !visibles.length && <div className="pp-card" style={{ padding: 30, textAlign: 'center', color: 'var(--df-text-muted)' }}>{filtro === 'abiertas' ? 'No tienes entregas pendientes. Cuando entre un pedido te suena el celular.' : 'Nada por aquí.'}</div>}

      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 360px), 1fr))' }}>
        {visibles.map((e) => {
          const est = ESTADO[e.estado];
          const tel = cel10(e.tel);
          const dir = [e.direccion, e.barrio, e.ciudad].filter(Boolean).join(', ');
          const abierta = ['nuevo', 'en_ruta', 'novedad'].includes(e.estado);
          return (
            <div key={e.id} id={`ent-${e.id}`} className="pp-card" style={{ padding: 14, display: 'grid', gap: 10, borderLeft: `5px solid ${est.color}`, ...(resaltado === e.id ? { boxShadow: `0 0 0 3px ${est.color}` } : {}), opacity: e.estado === 'cancelado' ? 0.7 : 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <b style={{ fontSize: 17 }}>DF-{e.numero}</b>
                <span style={{ fontSize: 12, fontWeight: 800, color: est.color, background: est.bg, borderRadius: 999, padding: '2px 9px' }}>{est.label}</span>
                <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--df-text-muted)' }}>{hace(abierta ? e.creado : e.desde)}</span>
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15.5 }}>{e.cliente}</div>
                <div style={{ fontSize: 14, marginTop: 2 }}><IcoTexto n="ubicacion" />{dir || 'Sin dirección'}</div>
                {e.indicaciones && <div style={{ fontSize: 12.5, marginTop: 6, background: '#FEF9C3', color: '#713F12', borderRadius: 8, padding: '6px 9px' }}>📝 {e.indicaciones}</div>}
              </div>
              <div style={{ fontSize: 13.5, color: 'var(--df-text-body)' }}>{e.items.map((i) => `${i.qty} × ${i.nombre}`).join(' · ')}</div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12.5, color: 'var(--df-text-muted)' }}>Cobrar</span>
                <b style={{ fontSize: 19 }}>{pesos(e.total)}</b>
                <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--df-text-muted)' }}>{e.tienda}</span>
              </div>
              {e.estado === 'novedad' && e.novedad && <div style={{ fontSize: 13, color: ESTADO.novedad.color, fontWeight: 700 }}>⚠️ {e.novedad}</div>}
              {e.estado === 'cancelado' && <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--df-danger)' }}>La tienda canceló este pedido: no lo entregues.</div>}

              {abierta && (
                <>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {tel && <a className="pp-btn" style={{ ...accion, textDecoration: 'none' }} href={`tel:+57${tel}`}><Icono nombre="llamar" tam={15} />Llamar</a>}
                    {tel && <a className="pp-btn" style={{ ...accion, textDecoration: 'none' }} href={`https://wa.me/57${tel}?text=${encodeURIComponent(`Hola ${e.cliente.split(' ')[0]}, te escribo por tu pedido DF-${e.numero} 📦`)}`} target="_blank" rel="noreferrer"><Icono nombre="chat" tam={15} />WhatsApp</a>}
                    {dir && <a className="pp-btn" style={{ ...accion, textDecoration: 'none' }} href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(dir)}`} target="_blank" rel="noreferrer"><Icono nombre="ubicacion" tam={15} />Mapa</a>}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {e.estado !== 'en_ruta' && (
                      <button className="pp-btn" disabled={!!ocupado || comoAdmin} style={{ ...accion, background: ESTADO.en_ruta.color, color: '#fff', borderColor: ESTADO.en_ruta.color }} onClick={() => void cambiar(e, 'en_ruta')}>
                        {e.estado === 'novedad' ? 'Volver a intentar' : 'Salió a entregar'}
                      </button>
                    )}
                    <button className="pp-btn" disabled={!!ocupado || comoAdmin} style={{ ...accion, background: ESTADO.entregado.color, color: '#fff', borderColor: ESTADO.entregado.color }}
                      onClick={() => { if (confirm(`¿Entregaste el pedido DF-${e.numero} y cobraste ${pesos(e.total)}?`)) void cambiar(e, 'entregado'); }}>✓ Entregado</button>
                    <button className="pp-btn" disabled={!!ocupado || comoAdmin} style={{ ...accion, color: ESTADO.novedad.color, borderColor: ESTADO.novedad.color }} onClick={() => { setNovedadDe(e); setMotivo(''); }}>Novedad</button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* Novedad: qué pasó */}
      {novedadDe && (
        <div className="pp-cajon" style={{ alignItems: 'flex-end', justifyContent: 'center' }} onClick={() => setNovedadDe(null)}>
          <div onClick={(ev) => ev.stopPropagation()} style={{ width: 'min(520px, 100%)', height: 'auto', maxHeight: '90dvh', borderRadius: '18px 18px 0 0', padding: 18, display: 'grid', gap: 10 }}>
            <b style={{ fontSize: 17 }}>¿Qué pasó con DF-{novedadDe.numero}?</b>
            <span style={{ fontSize: 13, color: 'var(--df-text-muted)' }}>Al cliente le llega un mensaje para volver a coordinar la entrega.</span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {MOTIVOS.map((m) => <button key={m} className="pp-chip" aria-pressed={motivo === m} onClick={() => setMotivo(m)}>{m}</button>)}
            </div>
            <textarea value={motivo} onChange={(ev) => setMotivo(ev.target.value)} maxLength={160} rows={2} placeholder="O escribe qué pasó…" style={{ border: '1px solid var(--df-border)', borderRadius: 10, padding: 10, font: 'inherit', fontSize: 14, background: 'var(--df-surface)', color: 'var(--df-text)' }} />
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="pp-btn" disabled={motivo.trim().length < 3 || !!ocupado} style={{ flex: 1, background: ESTADO.novedad.color, color: '#fff', borderColor: ESTADO.novedad.color, padding: 12 }}
                onClick={() => void cambiar(novedadDe, 'novedad', motivo.trim()).then((ok) => { if (ok) setNovedadDe(null); })}>Guardar novedad</button>
              <button className="pp-btn" style={{ padding: 12 }} onClick={() => setNovedadDe(null)}>Cancelar</button>
            </div>
          </div>
        </div>
      )}

      {aviso && <div role="status" style={{ position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', zIndex: 99, background: '#0F172A', color: '#fff', padding: '10px 16px', borderRadius: 12, fontWeight: 700, fontSize: 14, boxShadow: '0 10px 30px -10px rgba(0,0,0,.5)' }}>{aviso}</div>}
    </div>
  );
}
