import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icono, IcoTexto } from '../../components/Icono';
import { notificar } from '../../components/dialogs';
import { MembresiaCard, DominioCard } from '../Landings';
import {
  apiRestauranteEnLinea, apiGuardarRestauranteEnLinea, apiImagenLanding, apiQrPrevia, apiVistaCarta,
  type RestauranteEnLinea as Datos, type TiendaConfig, type WebCarta, type DisenoQR,
} from '../../lib/api';
import { card, titulo, ayuda, inp, btnS, btnP, etiqueta, h1, sub, fotoLiviana } from './estilos';

const COLORES = ['#E8590C', '#DC2626', '#D97706', '#16A34A', '#0D9488', '#2563EB', '#7C3AED', '#DB2777', '#18181B'];
const COLORES_QR = ['#111111', '#7C2D12', '#991B1B', '#14532D', '#1E3A8A', '#4C1D95', '#831843', '#3F2D1D'];
const FONDOS_QR = ['#FFFFFF', '#FFF7ED', '#FEF3C7', '#ECFDF5', '#EFF6FF', '#FDF2F8'];
const ESTILOS: { id: WebCarta['estilo']; nombre: string; fuente: string; nota: string }[] = [
  { id: 'moderno', nombre: 'Moderno', fuente: "'Plus Jakarta Sans', sans-serif", nota: 'Limpio y actual' },
  { id: 'elegante', nombre: 'Elegante', fuente: "'Playfair Display', serif", nota: 'Para restaurantes a manteles' },
  { id: 'divertido', nombre: 'Divertido', fuente: "'Fredoka', sans-serif", nota: 'Comidas rápidas y antojos' },
];

/** Las letras de los estilos, para que la muestra del panel se vea como la carta. */
function useFuentesMuestra() {
  useEffect(() => {
    if (document.getElementById('df-fuentes-carta')) return;
    const l = document.createElement('link');
    l.id = 'df-fuentes-carta'; l.rel = 'stylesheet';
    l.href = 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@700;800&family=Playfair+Display:wght@700&family=Fredoka:wght@600&display=swap';
    document.head.appendChild(l);
  }, []);
}
function useAncho(min: number) {
  const q = `(min-width: ${min}px)`;
  const [ok, setOk] = useState(() => window.matchMedia(q).matches);
  useEffect(() => { const m = window.matchMedia(q); const f = (e: MediaQueryListEvent) => setOk(e.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, [q]);
  return ok;
}

/**
 * Restaurante en línea: la carta pública con carrito (dirección gratis o dominio propio), cómo se ve
 * (marca, estilo, secciones, información del local), el diseño de sus QR y una vista previa en vivo.
 */
export function EnLinea() {
  useFuentesMuestra();
  const ancho = useAncho(1240);
  const [d, setD] = useState<Datos | null>(null);
  const [t, setT] = useState<TiendaConfig | null>(null);
  const [w, setW] = useState<WebCarta | null>(null);
  const [cambios, setCambios] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [vista, setVista] = useState('');
  const [qr, setQr] = useState<{ img: string; legible: boolean } | null>(null);

  const cargar = async () => {
    const r = await apiRestauranteEnLinea();
    if (!r.data) return notificar(r.error || 'No se pudo cargar.', 'error');
    setD(r.data); setT(r.data.tienda); setW(r.data.web); setCambios(false);
    setQr({ img: r.data.qr, legible: true });
  };
  useEffect(() => {
    void cargar();
    if (new URLSearchParams(window.location.search).get('pago') === 'ok') notificar('✓ Pago recibido. Tu restaurante en línea queda activo en unos segundos.', 'ok', 6000);
  }, []);

  // Vista previa en vivo: se vuelve a dibujar un momento después de cada cambio.
  useEffect(() => {
    if (!t || !w || !ancho) return;
    const id = setTimeout(() => { void apiVistaCarta({ tienda: t, web: w }).then((h) => { if (h) setVista(h); }); }, 600);
    return () => clearTimeout(id);
  }, [t, w, ancho]);
  // Muestra del QR con el diseño elegido.
  const claveQr = w ? JSON.stringify([w.qr, t?.logo]) : '';
  useEffect(() => {
    if (!w || !t || !cambios) return;
    const id = setTimeout(() => { void apiQrPrevia(w.qr, t.logo).then((r) => { if (r.data) setQr({ img: r.data.qr, legible: r.data.legible }); }); }, 400);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveQr]);

  if (!d || !t || !w) return <div style={{ padding: 28, color: 'var(--df-text-muted)' }}>Cargando…</div>;

  const enLinea = d.membresia.activa || d.membresia.enGracia || d.membresia.cortesia;
  const setTienda = (p: Partial<TiendaConfig>) => { setT({ ...t, ...p }); setCambios(true); };
  const setWeb = (p: Partial<WebCarta>) => { setW({ ...w, ...p }); setCambios(true); };
  const setQrD = (p: Partial<DisenoQR>) => setWeb({ qr: { ...w.qr, ...p } });
  const guardar = async () => {
    setGuardando(true);
    const r = await apiGuardarRestauranteEnLinea({ tienda: t, web: w });
    setGuardando(false);
    if (!r.data) return notificar(r.error || 'No se pudo guardar.', 'error');
    setT(r.data.tienda); setW(r.data.web); setD({ ...d, tienda: r.data.tienda, web: r.data.web, qr: r.data.qr }); setCambios(false);
    notificar('Listo: tu carta en línea ya se ve así. Los QR de las mesas también tienen el diseño nuevo.');
  };
  const copiar = () => { void navigator.clipboard?.writeText(d.url).then(() => notificar('✓ Enlace copiado.')).catch(() => {}); };

  const ajustes = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
      <div style={card}>
        <div style={titulo}>Tu dirección</div>
        <code style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 13, background: 'var(--df-surface-2)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '9px 11px', overflowWrap: 'anywhere' }}>{d.url}</code>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button onClick={copiar} style={btnS}><IcoTexto n="copiar" tam={13} />Copiar enlace</button>
          {enLinea ? <a href={d.url} target="_blank" rel="noopener" style={{ ...btnS, textDecoration: 'none' }}><IcoTexto n="enlace" tam={13} />Abrir</a> : null}
          <a href="/api/restaurante/vista" target="_blank" rel="noopener" style={{ ...btnS, textDecoration: 'none' }}><IcoTexto n="ver" tam={13} />Ver en otra pestaña</a>
        </div>
        <div style={ayuda}>Ponlo en la biografía de Instagram, en tu estado de WhatsApp y en tus anuncios. {!enLinea && <b>Mientras no actives la membresía, la dirección muestra «Restaurante en pausa».</b>}</div>
      </div>

      <div style={card}>
        <div style={titulo}>Tu marca</div>
        <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
          <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
            <div><label style={etiqueta} htmlFor="tn">Nombre del restaurante</label><input id="tn" value={t.nombre} onChange={(e) => setTienda({ nombre: e.target.value })} style={inp} /></div>
            <div><label style={etiqueta} htmlFor="td">Frase corta</label><textarea id="td" value={t.descripcion} onChange={(e) => setTienda({ descripcion: e.target.value })} rows={2} maxLength={200} placeholder="Ej: Hamburguesas artesanales y alitas desde 2015." style={{ ...inp, resize: 'vertical' }} /></div>
            <div><label style={etiqueta} htmlFor="ta">Aviso destacado (opcional)</label><input id="ta" value={t.anuncios[0] && !['ENVÍO GRATIS', 'PAGO CONTRA ENTREGA'].includes(t.anuncios[0]) ? t.anuncios[0] : ''} onChange={(e) => setTienda({ anuncios: e.target.value ? [e.target.value] : [] })} maxLength={60} placeholder="Ej: 2x1 en hamburguesas los martes 🍔" style={inp} /></div>
            <div>
              <span style={etiqueta}>Color principal</span>
              <Paleta colores={COLORES} valor={t.colorBoton} onChange={(c) => setTienda({ colorBoton: c })} />
            </div>
          </div>
          <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
            <Imagen titulo="Logo" url={t.logo} cuadrada onChange={(u) => setTienda({ logo: u })} ayudaTxt="Sale en la carta y en el centro de tus QR." />
            <Imagen titulo="Foto de portada" url={t.banner} onChange={(u) => setTienda({ banner: u })} ayudaTxt="Una foto horizontal de tu local o de tus platos. Sin foto, la portada usa tu color." />
          </div>
        </div>
      </div>

      <div style={card}>
        <div style={titulo}>Diseño de la carta</div>
        <div>
          <span style={etiqueta}>Estilo</span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
            {ESTILOS.map((e) => (
              <Opcion key={e.id} activa={w.estilo === e.id} onClick={() => setWeb({ estilo: e.id })}>
                <span style={{ fontFamily: e.fuente, fontSize: 26, fontWeight: 700, lineHeight: 1, color: t.colorBoton }}>Aa</span>
                <b style={{ fontSize: 13 }}>{e.nombre}</b>
                <span style={{ ...ayuda, fontSize: 11.5 }}>{e.nota}</span>
              </Opcion>
            ))}
          </div>
        </div>
        <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
          <div>
            <span style={etiqueta}>Platos</span>
            <Segmentos valor={w.vista} onChange={(v) => setWeb({ vista: v })} opciones={[{ v: 'lista', t: '☰ Lista' }, { v: 'cuadricula', t: '▦ Cuadrícula' }]} />
          </div>
          <div>
            <span style={etiqueta}>Portada</span>
            <Segmentos valor={w.portada} onChange={(v) => setWeb({ portada: v })} opciones={[{ v: 'grande', t: 'Grande' }, { v: 'compacta', t: 'Compacta' }]} />
          </div>
          <div>
            <span style={etiqueta}>Fondo</span>
            <Segmentos valor={w.tema} onChange={(v) => setWeb({ tema: v })} opciones={[{ v: 'claro', t: '☀️ Claro' }, { v: 'oscuro', t: '🌙 Oscuro' }]} />
          </div>
        </div>
        <div style={ayuda}>«Cuadrícula» luce más cuando tus platos tienen foto. Los que no tienen foto muestran un dibujo según el plato (🍔 🍕 🥤…).</div>
      </div>

      <div style={card}>
        <div style={titulo}>Qué se muestra</div>
        <Interruptor on={w.recomendados} onChange={(v) => setWeb({ recomendados: v })} titulo="Recomendados arriba" texto="Un carrusel con los platos que marcaste como «Recomendado» en la Carta." />
        <Interruptor on={w.buscador} onChange={(v) => setWeb({ buscador: v })} titulo="Buscador" texto="Para encontrar un plato rápido (sale cuando tienes más de 5 platos)." />
        <Interruptor on={w.whatsappFlotante} onChange={(v) => setWeb({ whatsappFlotante: v })} titulo="Botón de WhatsApp" texto="Un botón verde en la esquina para que te escriban." />
      </div>

      <div style={card}>
        <div style={titulo}>Información del local</div>
        <div style={ayuda}>Sale al final de la carta, junto con tu horario (si lo activaste en «Mi restaurante»).</div>
        <div><label style={etiqueta} htmlFor="ws">Sobre nosotros</label><textarea id="ws" value={w.sobre} onChange={(e) => setWeb({ sobre: e.target.value })} rows={3} maxLength={500} placeholder="Ej: Somos una parrilla de barrio desde 2015. Carnes al carbón, porciones generosas y buena música." style={{ ...inp, resize: 'vertical' }} /></div>
        <div><label style={etiqueta} htmlFor="wd">Dirección del local</label><input id="wd" value={w.direccion} onChange={(e) => setWeb({ direccion: e.target.value })} maxLength={120} placeholder="Ej: Cra 70 # 44-21, Laureles (agrega el botón «Cómo llegar»)" style={inp} /></div>
        <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
          <div><label style={etiqueta} htmlFor="wi">Instagram</label><input id="wi" value={w.instagram} onChange={(e) => setWeb({ instagram: e.target.value })} placeholder="@turestaurante" style={inp} /></div>
          <div><label style={etiqueta} htmlFor="wf">Facebook</label><input id="wf" value={w.facebook} onChange={(e) => setWeb({ facebook: e.target.value })} placeholder="turestaurante" style={inp} /></div>
          <div><label style={etiqueta} htmlFor="wt">TikTok</label><input id="wt" value={w.tiktok} onChange={(e) => setWeb({ tiktok: e.target.value })} placeholder="@turestaurante" style={inp} /></div>
        </div>
        <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
          <div><label style={etiqueta} htmlFor="tw">WhatsApp del restaurante</label><input id="tw" value={t.whatsapp} onChange={(e) => setTienda({ whatsapp: e.target.value.replace(/\D/g, '') })} inputMode="numeric" placeholder="573001234567 (vacío = el número conectado)" style={inp} /></div>
          <div><label style={etiqueta} htmlFor="tp">Píxel de Meta (opcional)</label><input id="tp" value={t.pixelMeta} onChange={(e) => setTienda({ pixelMeta: e.target.value.replace(/\D/g, '') })} inputMode="numeric" placeholder="Para medir tus anuncios" style={inp} /></div>
        </div>
      </div>

      <div style={card}>
        <div style={titulo}>Diseño de tus QR</div>
        <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 220px', gap: 16, alignItems: 'start' }}>
          <div style={{ display: 'grid', gap: 12 }}>
            <div>
              <span style={etiqueta}>Forma de los puntos</span>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                {([['cuadrado', 'Cuadrados'], ['redondo', 'Redondeados'], ['puntos', 'Círculos']] as const).map(([v, n]) => (
                  <Opcion key={v} activa={w.qr.estilo === v} onClick={() => setQrD({ estilo: v })}><MuestraPuntos estilo={v} color={w.qr.color} /><b style={{ fontSize: 12.5 }}>{n}</b></Opcion>
                ))}
              </div>
            </div>
            <div><span style={etiqueta}>Color de los puntos</span><Paleta colores={COLORES_QR} valor={w.qr.color} onChange={(c) => setQrD({ color: c })} /></div>
            <div><span style={etiqueta}>Fondo</span><Paleta colores={FONDOS_QR} valor={w.qr.fondo} onChange={(c) => setQrD({ fondo: c })} /></div>
            <Interruptor on={w.qr.logo} onChange={(v) => setQrD({ logo: v })} titulo="Logo en el centro" texto={t.logo ? 'Tu logo va en la mitad del QR.' : 'Primero sube tu logo en «Tu marca».'} />
            <div><label style={etiqueta} htmlFor="qt">Texto al imprimir los QR de las mesas</label><input id="qt" value={w.qr.texto} onChange={(e) => setQrD({ texto: e.target.value })} maxLength={60} placeholder="Escanea y pide desde tu mesa" style={inp} /></div>
          </div>
          <div style={{ display: 'grid', gap: 8, justifyItems: 'center', textAlign: 'center' }}>
            <div style={{ background: w.qr.fondo, borderRadius: 16, padding: 10, border: '1px solid var(--df-border)', boxShadow: '0 12px 30px -18px rgba(0,0,0,.5)' }}>
              {qr ? <img src={qr.img} alt="Muestra de tu QR" style={{ width: 180, height: 180, display: 'block' }} /> : <div style={{ width: 180, height: 180 }} />}
            </div>
            {qr && !qr.legible && <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--df-danger-dark)' }}>Con esos colores el QR no se lee bien: se usará negro sobre blanco. Elige puntos más oscuros que el fondo.</div>}
            {qr && <a href={qr.img} download="QR carta.png" style={{ ...btnS, textDecoration: 'none' }}><IcoTexto n="descargar" tam={13} />Descargar QR de la carta</a>}
            <span style={{ ...ayuda, fontSize: 11.5 }}>Este diseño se usa en el QR de tu carta y en el de cada mesa. Pruébalo con tu celular antes de imprimir.</span>
          </div>
        </div>
      </div>

      <DominioCard d={d.dominio} landings={[]} enLinea={enLinea} onCambio={(x) => setD({ ...d, dominio: x })} restaurante />
    </div>
  );

  return (
    <section data-screen-label="Restaurante en línea" style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: ancho ? 1320 : 980, paddingBottom: 70 }}>
      <div>
        <h1 style={h1}>Restaurante en línea</h1>
        <p style={sub}>Tu carta en internet: el cliente elige sus platos, arma su pedido y lo envía. Llega directo a Pedidos y a la Cocina. Se paga al recibir.</p>
      </div>

      <MembresiaCard m={d.membresia} restaurante />

      {ancho ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 400px', gap: 18, alignItems: 'start' }}>
          {ajustes}
          <div style={{ position: 'sticky', top: 12, display: 'grid', gap: 8, justifyItems: 'center' }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--df-text-muted)' }}>Así la ven tus clientes {cambios && <span style={{ color: 'var(--df-warning)' }}>· sin guardar</span>}</div>
            <div style={{ width: 380, height: 'min(760px, calc(100vh - 130px))', borderRadius: 38, padding: 10, background: '#0b0b0f', boxShadow: '0 30px 60px -25px rgba(0,0,0,.6), inset 0 0 0 2px #2a2a33' }}>
              <iframe title="Vista previa de la carta" srcDoc={vista || '<p style="font-family:sans-serif;color:#888;text-align:center;margin-top:40%">Cargando vista previa…</p>'} style={{ width: '100%', height: '100%', border: 0, borderRadius: 30, background: '#fff' }} />
            </div>
          </div>
        </div>
      ) : ajustes}

      {cambios && (
        <div style={{ position: 'sticky', bottom: 12, display: 'flex', justifyContent: 'flex-end', gap: 8, zIndex: 5 }}>
          <button onClick={() => void cargar()} style={{ ...btnS, padding: '10px 16px' }}>Descartar</button>
          <button onClick={() => void guardar()} disabled={guardando} className="df-btn-primary" style={{ ...btnP, boxShadow: '0 10px 24px -10px rgba(0,0,0,.4)' }}>{guardando ? 'Guardando…' : 'Guardar cambios'}</button>
        </div>
      )}
    </section>
  );
}

function Opcion({ activa, onClick, children }: { activa: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} aria-pressed={activa} style={{ display: 'grid', justifyItems: 'center', gap: 5, padding: '12px 8px', borderRadius: 12, cursor: 'pointer', fontFamily: 'inherit', color: 'var(--df-text-strong)', textAlign: 'center',
      background: activa ? 'var(--df-brand-subtle)' : 'var(--df-surface)', border: activa ? '2px solid var(--df-brand)' : '1px solid var(--df-border)' }}>
      {children}
    </button>
  );
}

function Segmentos<T extends string>({ valor, opciones, onChange }: { valor: T; opciones: { v: T; t: string }[]; onChange: (v: T) => void }) {
  return (
    <div style={{ display: 'flex', gap: 4, background: 'var(--df-surface-2)', border: '1px solid var(--df-border)', borderRadius: 10, padding: 3 }}>
      {opciones.map((o) => (
        <button key={o.v} onClick={() => onChange(o.v)} aria-pressed={valor === o.v} style={{ flex: 1, border: 0, borderRadius: 8, padding: '7px 6px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', whiteSpace: 'nowrap',
          background: valor === o.v ? 'var(--df-surface)' : 'transparent', color: valor === o.v ? 'var(--df-text-strong)' : 'var(--df-text-muted)', boxShadow: valor === o.v ? '0 1px 3px rgba(0,0,0,.15)' : 'none' }}>{o.t}</button>
      ))}
    </div>
  );
}

function Interruptor({ on, onChange, titulo: tit, texto }: { on: boolean; onChange: (v: boolean) => void; titulo: string; texto: string }) {
  return (
    <button onClick={() => onChange(!on)} role="switch" aria-checked={on} style={{ display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left', background: 'none', border: 0, padding: 0, cursor: 'pointer', fontFamily: 'inherit', color: 'var(--df-text)' }}>
      <span style={{ position: 'relative', width: 40, height: 23, borderRadius: 999, background: on ? 'var(--df-brand)' : 'var(--df-border)', flexShrink: 0, transition: 'background .2s' }}>
        <span style={{ position: 'absolute', top: 2, left: on ? 19 : 2, width: 19, height: 19, borderRadius: '50%', background: '#fff', transition: 'left .2s', boxShadow: '0 1px 3px rgba(0,0,0,.3)' }} />
      </span>
      <span style={{ flex: 1 }}><b style={{ fontSize: 13.5, display: 'block', color: 'var(--df-text-strong)' }}>{tit}</b><span style={{ ...ayuda, fontSize: 12 }}>{texto}</span></span>
    </button>
  );
}

function Paleta({ colores, valor, onChange }: { colores: string[]; valor: string; onChange: (c: string) => void }) {
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      {colores.map((c) => (
        <button key={c} onClick={() => onChange(c)} aria-label={`Color ${c}`} style={{ width: 28, height: 28, borderRadius: '50%', background: c, cursor: 'pointer',
          border: valor.toLowerCase() === c.toLowerCase() ? '3px solid var(--df-brand)' : '2px solid var(--df-surface)', boxShadow: '0 0 0 1px var(--df-border)' }} />
      ))}
      <input type="color" value={valor} onChange={(e) => onChange(e.target.value)} aria-label="Otro color" title="Otro color" style={{ width: 34, height: 30, border: 0, background: 'none', cursor: 'pointer' }} />
    </div>
  );
}

/** Dibujito de la forma de los puntos del QR. */
function MuestraPuntos({ estilo, color }: { estilo: DisenoQR['estilo']; color: string }) {
  const m = [[1, 1, 0], [0, 1, 1], [1, 0, 1]];
  return (
    <svg width="34" height="34" viewBox="0 0 3 3" aria-hidden="true">
      {m.flatMap((f, y) => f.map((v, x) => (v ? (estilo === 'puntos'
        ? <circle key={`${x}${y}`} cx={x + 0.5} cy={y + 0.5} r={0.42} fill={color} />
        : <rect key={`${x}${y}`} x={x + 0.05} y={y + 0.05} width={0.9} height={0.9} rx={estilo === 'redondo' ? 0.3 : 0} fill={color} />) : null)))}
    </svg>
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
