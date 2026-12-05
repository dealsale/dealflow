import { useEffect, useRef, useState } from 'react';
import { Icono, IcoTexto } from '../../components/Icono';
import { notificar } from '../../components/dialogs';
import { MembresiaCard, DominioCard } from '../Landings';
import { apiRestauranteEnLinea, apiGuardarRestauranteEnLinea, apiImagenLanding, type RestauranteEnLinea as Datos, type TiendaConfig } from '../../lib/api';
import { card, titulo, ayuda, inp, btnS, btnP, etiqueta, h1, sub, fotoLiviana } from './estilos';

const COLORES = ['#E8590C', '#DC2626', '#D97706', '#16A34A', '#0D9488', '#2563EB', '#7C3AED', '#DB2777', '#18181B'];

/**
 * Restaurante en línea: la carta pública con carrito (dirección gratis o dominio propio), su QR
 * general para el local y las redes, y cómo se ve (logo, portada, color, tema).
 */
export function EnLinea() {
  const [d, setD] = useState<Datos | null>(null);
  const [t, setT] = useState<TiendaConfig | null>(null);
  const [tema, setTema] = useState<'claro' | 'oscuro'>('claro');
  const [cambios, setCambios] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const cargar = async () => {
    const r = await apiRestauranteEnLinea();
    if (!r.data) return notificar(r.error || 'No se pudo cargar.', 'error');
    setD(r.data); setT(r.data.tienda); setTema(r.data.tema); setCambios(false);
  };
  useEffect(() => {
    void cargar();
    if (new URLSearchParams(window.location.search).get('pago') === 'ok') notificar('✓ Pago recibido. Tu restaurante en línea queda activo en unos segundos.', 'ok', 6000);
  }, []);
  if (!d || !t) return <div style={{ padding: 28, color: 'var(--df-text-muted)' }}>Cargando…</div>;

  const enLinea = d.membresia.activa || d.membresia.enGracia || d.membresia.cortesia;
  const set = (p: Partial<TiendaConfig>) => { setT({ ...t, ...p }); setCambios(true); };
  const guardar = async () => {
    setGuardando(true);
    const r = await apiGuardarRestauranteEnLinea({ tienda: t, tema });
    setGuardando(false);
    if (!r.data) return notificar(r.error || 'No se pudo guardar.', 'error');
    setT(r.data.tienda); setTema(r.data.tema); setCambios(false);
    notificar('Listo: tu carta en línea ya se ve así.');
  };
  const copiar = () => { void navigator.clipboard?.writeText(d.url).then(() => notificar('✓ Enlace copiado.')).catch(() => {}); };

  return (
    <section data-screen-label="Restaurante en línea" style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 980, paddingBottom: 70 }}>
      <div>
        <h1 style={h1}>Restaurante en línea</h1>
        <p style={sub}>Tu carta en internet: el cliente elige sus platos, arma su pedido y lo envía. Llega directo a Pedidos y a la Cocina. Se paga al recibir.</p>
      </div>

      <MembresiaCard m={d.membresia} restaurante />

      <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr)', gap: 14 }}>
        <div style={card}>
          <div style={titulo}>Tu dirección</div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <code style={{ flex: 1, minWidth: 200, fontFamily: "'JetBrains Mono',monospace", fontSize: 13, background: 'var(--df-surface-2)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '9px 11px', overflowWrap: 'anywhere' }}>{d.url}</code>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button onClick={copiar} style={btnS}><IcoTexto n="copiar" tam={13} />Copiar enlace</button>
            {enLinea ? <a href={d.url} target="_blank" rel="noopener" style={{ ...btnS, textDecoration: 'none' }}><IcoTexto n="enlace" tam={13} />Abrir</a> : null}
            <a href="/api/restaurante/vista" target="_blank" rel="noopener" style={{ ...btnS, textDecoration: 'none' }}><IcoTexto n="ver" tam={13} />Vista previa</a>
          </div>
          <div style={ayuda}>Ponlo en la biografía de Instagram, en tu estado de WhatsApp y en tus anuncios. {!enLinea && <b>Mientras no actives la membresía, la dirección muestra «Restaurante en pausa».</b>}</div>
        </div>
        <div style={{ ...card, alignItems: 'center', textAlign: 'center' }}>
          <div style={titulo}>QR de tu carta</div>
          <img src={d.qr} alt="QR de tu carta en línea" style={{ width: 160, height: 160, background: '#fff', borderRadius: 8 }} />
          <a href={d.qr} download="QR carta.png" style={{ ...btnS, textDecoration: 'none' }}><IcoTexto n="descargar" tam={13} />Descargar QR</a>
          <div style={ayuda}>Para volantes, la puerta o la caja. Para pedir desde la mesa, usa el QR de cada mesa (en «Mesas»).</div>
        </div>
      </div>

      <div style={card}>
        <div style={titulo}>Cómo se ve</div>
        <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 14 }}>
          <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
            <div><label style={etiqueta} htmlFor="tn">Nombre del restaurante</label><input id="tn" value={t.nombre} onChange={(e) => set({ nombre: e.target.value })} style={inp} /></div>
            <div><label style={etiqueta} htmlFor="td">Frase corta</label><textarea id="td" value={t.descripcion} onChange={(e) => set({ descripcion: e.target.value })} rows={2} maxLength={200} placeholder="Ej: Hamburguesas artesanales y alitas desde 2015." style={{ ...inp, resize: 'vertical' }} /></div>
            <div><label style={etiqueta} htmlFor="ta">Aviso destacado (opcional)</label><input id="ta" value={t.anuncios[0] && !['ENVÍO GRATIS', 'PAGO CONTRA ENTREGA'].includes(t.anuncios[0]) ? t.anuncios[0] : ''} onChange={(e) => set({ anuncios: e.target.value ? [e.target.value] : [] })} maxLength={60} placeholder="Ej: 2x1 en hamburguesas los martes 🍔" style={inp} /></div>
            <div>
              <span style={etiqueta}>Color principal</span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                {COLORES.map((c) => <button key={c} onClick={() => set({ colorBoton: c })} aria-label={`Color ${c}`} style={{ width: 28, height: 28, borderRadius: '50%', background: c, border: t.colorBoton.toLowerCase() === c.toLowerCase() ? '3px solid var(--df-text-strong)' : '2px solid var(--df-surface)', boxShadow: '0 0 0 1px var(--df-border)', cursor: 'pointer' }} />)}
                <input type="color" value={t.colorBoton} onChange={(e) => set({ colorBoton: e.target.value })} aria-label="Otro color" style={{ width: 34, height: 30, border: 0, background: 'none', cursor: 'pointer' }} />
              </div>
            </div>
            <div>
              <span style={etiqueta}>Fondo</span>
              <div style={{ display: 'flex', gap: 6 }}>
                {(['claro', 'oscuro'] as const).map((x) => <button key={x} onClick={() => { setTema(x); setCambios(true); }} style={{ ...btnS, ...(tema === x ? { borderColor: 'var(--df-brand)', color: 'var(--df-brand-dark, var(--df-brand))' } : {}) }}>{x === 'claro' ? '☀️ Claro' : '🌙 Oscuro'}</button>)}
              </div>
            </div>
          </div>
          <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
            <Imagen titulo="Logo" url={t.logo} cuadrada onChange={(u) => set({ logo: u })} />
            <Imagen titulo="Foto de portada" url={t.banner} onChange={(u) => set({ banner: u })} ayudaTxt="Una foto horizontal de tu local o de tus platos." />
            <div><label style={etiqueta} htmlFor="tw">WhatsApp para «Seguir mi pedido»</label><input id="tw" value={t.whatsapp} onChange={(e) => set({ whatsapp: e.target.value.replace(/\D/g, '') })} inputMode="numeric" placeholder="573001234567 (vacío = el número conectado)" style={inp} /></div>
            <div><label style={etiqueta} htmlFor="tp">Píxel de Meta (opcional)</label><input id="tp" value={t.pixelMeta} onChange={(e) => set({ pixelMeta: e.target.value.replace(/\D/g, '') })} inputMode="numeric" placeholder="Para medir tus anuncios" style={inp} /></div>
          </div>
        </div>
      </div>

      <DominioCard d={d.dominio} landings={[]} enLinea={enLinea} onCambio={(x) => setD({ ...d, dominio: x })} restaurante />

      {cambios && (
        <div style={{ position: 'sticky', bottom: 12, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button onClick={() => void cargar()} style={{ ...btnS, padding: '10px 16px' }}>Descartar</button>
          <button onClick={() => void guardar()} disabled={guardando} className="df-btn-primary" style={{ ...btnP, boxShadow: '0 10px 24px -10px rgba(0,0,0,.4)' }}>{guardando ? 'Guardando…' : 'Guardar cambios'}</button>
        </div>
      )}
    </section>
  );
}

function Imagen({ titulo: tit, url, onChange, cuadrada = false, ayudaTxt }: { titulo: string; url: string; onChange: (u: string) => void; cuadrada?: boolean; ayudaTxt?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [subiendo, setSubiendo] = useState(false);
  const subir = async (f?: File) => {
    if (!f) return;
    setSubiendo(true);
    try {
      const r = await apiImagenLanding(await fotoLiviana(f, cuadrada ? 600 : 1600));
      if (r.data) onChange(r.data.url); else notificar(r.error || 'No se pudo subir la imagen.', 'error');
    } catch (e) { notificar(e instanceof Error ? e.message : 'No se pudo subir la imagen.', 'error'); }
    setSubiendo(false);
  };
  return (
    <div>
      <span style={etiqueta}>{tit}</span>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <div style={{ width: cuadrada ? 64 : 120, height: 64, borderRadius: 10, border: '1px solid var(--df-border)', background: 'var(--df-surface-2)', overflow: 'hidden', display: 'grid', placeItems: 'center', color: 'var(--df-text-faint)', flexShrink: 0 }}>
          {url ? <img src={url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Icono nombre="imagen" tam={18} />}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button onClick={() => ref.current?.click()} disabled={subiendo} style={btnS}><IcoTexto n="subir" tam={13} />{subiendo ? 'Subiendo…' : url ? 'Cambiar' : 'Subir'}</button>
          {url && <button onClick={() => onChange('')} style={{ ...btnS, color: 'var(--df-danger-dark)' }}>Quitar</button>}
        </div>
        <input ref={ref} type="file" accept="image/*" hidden onChange={(e) => { void subir(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {ayudaTxt && <div style={{ ...ayuda, marginTop: 4 }}>{ayudaTxt}</div>}
    </div>
  );
}
