import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { Icono, IcoTexto } from './Icono';
import { notificar, confirmar } from './dialogs';
import { apiConector, apiCrearClaveConector, apiQuitarConector, apiReporteDiario, apiGuardarReporteDiario, type ConectorInfo } from '../lib/api';

/** Reporte de cada mañana: interruptor + vista previa de lo que llegaría hoy. */
function ReporteDiario() {
  const [r, setR] = useState<{ activo: boolean; reporte: { lineas: string[] } } | null>(null);
  useEffect(() => { void apiReporteDiario().then((x) => { if (x.data) setR(x.data); }); }, []);
  if (!r) return null;
  const cambiar = async (activo: boolean, probar = false) => {
    const x = await apiGuardarReporteDiario(activo, probar);
    if (x.error) { notificar(x.error, 'error'); return; }
    setR({ ...r, activo: !!x.data?.activo });
    notificar(probar ? 'Te lo enviamos ahora a tu correo y a tu celular.' : activo ? 'Listo: desde mañana te llega a las 7 a. m.' : 'Reporte apagado.', 'ok');
  };
  return (
    <div style={card}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontWeight: 800, fontSize: 14 }}><IcoTexto n="campana" tam={15} degradado />Tu reporte cada mañana</div>
          <div style={{ fontSize: 12.5, color: 'var(--df-text-muted)' }}>A las 7 a. m. te llega al correo y como notificación al celular: cómo te fue ayer y qué tienes pendiente hoy.</div>
        </div>
        <button style={r.activo ? btn : btnPrin} onClick={() => void cambiar(!r.activo)}>{r.activo ? 'Apagar' : 'Activar'}</button>
        <button style={btn} onClick={() => void cambiar(r.activo, true)}>Enviarme uno ahora</button>
      </div>
      <div style={{ marginTop: 10, background: 'var(--df-bg)', border: '1px solid var(--df-border)', borderRadius: 10, padding: '10px 12px', fontSize: 12.5, lineHeight: 1.6, color: 'var(--df-text-body)' }}>
        {r.reporte.lineas.map((l) => <div key={l}>{l}</div>)}
      </div>
    </div>
  );
}

/**
 * «Usa DealFlow desde Claude»: la dirección del conector (MCP), cómo agregarlo en Claude,
 * las claves para Claude Code / Desktop, las conexiones activas y lo último que hizo la IA.
 * Sirve para las tiendas (Integraciones) y para el equipo DealFlow (Administración).
 */

const card: CSSProperties = { background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 14, padding: 18, boxShadow: '0 1px 2px rgba(15,23,42,.04)' };
const btn: CSSProperties = { border: '1px solid var(--df-border)', background: 'var(--df-surface)', color: 'var(--df-text-body)', borderRadius: 9, padding: '8px 12px', font: 'inherit', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 6 };
const btnPrin: CSSProperties = { ...btn, background: 'var(--df-brand)', borderColor: 'var(--df-brand)', color: '#fff' };
const codigo: CSSProperties = { flex: 1, minWidth: 0, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12.5, background: 'var(--df-bg)', border: '1px solid var(--df-border)', borderRadius: 9, padding: '9px 11px', overflowX: 'auto', whiteSpace: 'nowrap', color: 'var(--df-text-strong)' };
const fecha = (s?: string | null) => { if (!s) return '—'; const d = new Date(s.replace(' ', 'T') + (s.endsWith('Z') ? '' : 'Z')); return Number.isNaN(d.getTime()) ? s : d.toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); };
const copiar = (t: string, que = 'Copiado.') => { void navigator.clipboard?.writeText(t); notificar(que, 'ok'); };

const EJEMPLOS_TIENDA = [
  '¿Cómo voy hoy? Compárame con la semana pasada.',
  '¿Qué pedidos tengo por despachar? Despacha los de Medellín por Effi.',
  '¿Qué chats están esperando respuesta? Propónme qué contestar.',
  'Sube la camisa de lino a $64.900 y pon 12 unidades en talla M.',
  'Crea una landing para el producto más vendido y déjala en borrador.',
  'Enséñale al bot que los envíos a Bogotá llegan en 2 días.',
];
const EJEMPLOS_EQUIPO = [
  '¿Qué cuentas vencen esta semana? Mándales el recordatorio.',
  '¿Cómo va la tienda Luna Accesorios? ¿Tiene pedidos sin despachar?',
  'Muéstrame la línea de tiempo del pedido DF-1192 de la tienda X.',
  '¿Qué tiendas gastan más en IA?',
];

export function ConectorClaude({ equipo = false }: { equipo?: boolean }) {
  const [info, setInfo] = useState<ConectorInfo | null>(null);
  const [nueva, setNueva] = useState<string>('');
  const [cargando, setCargando] = useState(false);
  const vista = equipo ? 'equipo' : 'tienda';
  const cargar = () => void apiConector(vista).then((r) => { if (r.data) setInfo(r.data); });
  useEffect(cargar, []);

  async function crearClave() {
    setCargando(true);
    const r = await apiCrearClaveConector('Claude Code / Desktop', vista);
    setCargando(false);
    if (r.error || !r.data) { notificar(r.error || 'No se pudo crear la clave.', 'error'); return; }
    setNueva(r.data.clave);
    cargar();
  }
  async function quitar(id: string, nombre: string) {
    if (!(await confirmar({ titulo: 'Desconectar', mensaje: `«${nombre}» dejará de tener acceso a DealFlow. ¿Seguro?`, aceptar: 'Desconectar', peligro: true }))) return;
    const r = await apiQuitarConector(id, vista);
    if (r.error) { notificar(r.error, 'error'); return; }
    notificar('Desconectado.', 'ok');
    cargar();
  }

  const url = info?.url || `${location.origin}/mcp`;
  const ejemplos = equipo ? EJEMPLOS_EQUIPO : EJEMPLOS_TIENDA;
  const comando = `claude mcp add --transport http dealflow ${url} --header "Authorization: Bearer ${nueva || 'TU_CLAVE'}"`;

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ ...card, background: 'linear-gradient(135deg, color-mix(in srgb, #D97757 10%, var(--df-surface)), var(--df-surface))' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <span style={{ width: 36, height: 36, borderRadius: 10, background: '#D97757', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><Icono nombre="ia" tam={20} /></span>
          <div>
            <div style={{ fontWeight: 800, fontSize: 16 }}>Usa DealFlow desde Claude <span style={{ fontSize: 12, fontWeight: 800, color: "#fff", background: "var(--df-brand)", borderRadius: 99, padding: "2px 9px", marginLeft: 6, verticalAlign: "middle" }}>Gratis</span></div>
            <div style={{ fontSize: 12.5, color: 'var(--df-text-muted)' }}>Pregúntale a Claude por tus ventas, pedidos y chats, y pídele que haga cosas por ti.</div>
          </div>
        </div>
        <p style={{ fontSize: 13, color: 'var(--df-text-body)', lineHeight: 1.55, margin: '8px 0 12px' }}>
          Claude entra con <b>tu cuenta</b> y solo ve lo tuyo{equipo ? ': como equipo DealFlow, también puede trabajar en cualquier tienda' : ''}. Lo que le llega a un cliente (mensajes, despachos, remarketing, publicar una landing) <b>siempre te lo pregunta antes</b>. <b>SKY</b>, el asistente del panel, también puede hacer todo esto ahora.
        </p>
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--df-text-muted)', marginBottom: 5 }}>Dirección del conector</div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <div style={codigo}>{url}</div>
          <button style={btnPrin} onClick={() => copiar(url, 'Dirección copiada.')}><Icono nombre="copiar" tam={14} />Copiar</button>
        </div>
        {!equipo && (
          <details style={{ marginTop: 10, fontSize: 12.5, color: 'var(--df-text-body)', lineHeight: 1.55 }}>
            <summary style={{ cursor: 'pointer', fontWeight: 700 }}>¿Tienes varias tiendas?</summary>
            <div style={{ marginTop: 6 }}>
              <b>Si están en «Mis tiendas» (mismo correo):</b> con un solo conector Claude trabaja en todas. Dile, por ejemplo, «¿cómo va mi tienda Aurora?».<br />
              <b>Si otra tienda tiene otro correo:</b> en Claude agrega otro conector con esta dirección e inicia sesión con ese correo:
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
                <div style={codigo}>{`${url}/2`}</div>
                <button style={btn} onClick={() => copiar(`${url}/2`, 'Dirección copiada.')}><Icono nombre="copiar" tam={14} />Copiar</button>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--df-text-muted)', marginTop: 4 }}>Para una tercera cuenta usa …/mcp/3, y así hasta …/mcp/9. Ponle a cada conector el nombre de su tienda.</div>
            </div>
          </details>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14 }}>
        <div style={card}>
          <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 8 }}><IcoTexto n="chat" tam={15} degradado />En Claude (web, escritorio o celular)</div>
          <ol style={{ margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 1.7, color: 'var(--df-text-body)' }}>
            <li>En Claude abre <b>Configuración → Conectores</b>.</li>
            <li>Toca <b>Agregar conector personalizado</b>.</li>
            <li>Nombre: <b>DealFlow</b>. Pega la dirección de arriba y guarda.</li>
            <li>Toca <b>Conectar</b>: se abre DealFlow, entra con tu cuenta y da <b>Permitir</b>.</li>
            <li>Listo. En un chat nuevo pregúntale «¿cómo voy hoy?».</li>
          </ol>
          <div style={{ fontSize: 11.5, color: 'var(--df-text-faint)', marginTop: 8 }}>En los planes de empresa de Claude, quien administra la cuenta debe agregar el conector primero.</div>
        </div>
        <div style={card}>
          <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 8 }}><IcoTexto n="ia" tam={15} degradado />Qué le puedes pedir</div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.7, color: 'var(--df-text-body)' }}>
            {ejemplos.map((e) => <li key={e}>«{e}»</li>)}
          </ul>
          <div style={{ fontSize: 11.5, color: 'var(--df-text-faint)', marginTop: 8 }}>También trae atajos listos: reporte del día, qué tengo pendiente, ayúdame con los chats, crear una landing y mejorar mi bot.</div>
        </div>
      </div>

      {!equipo && <ReporteDiario />}

      <div style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div style={{ fontWeight: 800, fontSize: 14 }}><IcoTexto n="candado" tam={15} degradado />Claves para Claude Code y otras apps</div>
            <div style={{ fontSize: 12.5, color: 'var(--df-text-muted)' }}>Si tu app no muestra la pantalla de «Permitir», conéctala con una clave. Trátala como una contraseña.</div>
          </div>
          {!info?.comoEquipo && <button style={btn} onClick={() => void crearClave()} disabled={cargando}>{cargando ? 'Creando…' : '+ Crear clave'}</button>}
        </div>
        {nueva && (
          <div style={{ border: '1px solid var(--df-brand-border, var(--df-border))', background: 'var(--df-brand-subtle-2, var(--df-bg))', borderRadius: 10, padding: 12, marginTop: 8, display: 'grid', gap: 8 }}>
            <div style={{ fontSize: 12.5, fontWeight: 700 }}>Copia tu clave ahora: no la volverás a ver.</div>
            <div style={{ display: 'flex', gap: 8 }}><div style={codigo}>{nueva}</div><button style={btnPrin} onClick={() => copiar(nueva, 'Clave copiada.')}>Copiar</button></div>
            <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>En Claude Code, pega esto en la terminal:</div>
            <div style={{ display: 'flex', gap: 8 }}><div style={codigo}>{comando}</div><button style={btn} onClick={() => copiar(comando, 'Comando copiado.')}>Copiar</button></div>
          </div>
        )}
      </div>

      <div style={card}>
        <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 8 }}><IcoTexto n="ok" tam={15} degradado />Conexiones activas</div>
        {!info ? <div style={{ fontSize: 13, color: 'var(--df-text-muted)' }}>Cargando…</div>
          : !info.conexiones.length ? <div style={{ fontSize: 13, color: 'var(--df-text-muted)' }}>Todavía no has conectado Claude.</div>
          : (
            <div style={{ display: 'grid', gap: 8 }}>
              {info.conexiones.map((c) => (
                <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, border: '1px solid var(--df-border)', borderRadius: 10, padding: '9px 12px' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5 }}>{c.nombre || 'Claude'} <span style={{ fontWeight: 600, fontSize: 11.5, color: 'var(--df-text-faint)' }}>· {c.tipo === 'clave' ? 'clave' : 'conectado con Permitir'}{c.tienda ? ` · ${c.tienda}` : ''}</span></div>
                    <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>Desde {fecha(c.creado)} · último uso {fecha(c.ultimo_uso)} · {c.usos} consultas</div>
                  </div>
                  <button style={{ ...btn, color: 'var(--df-danger, #dc2626)' }} onClick={() => void quitar(c.id, c.nombre || 'Claude')}>Desconectar</button>
                </div>
              ))}
            </div>
          )}
      </div>

      {!!info?.acciones.length && (
        <div style={card}>
          <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 8 }}><IcoTexto n="registro" tam={15} degradado />Lo último que hizo la IA por ti</div>
          <div style={{ display: 'grid', gap: 4 }}>
            {info.acciones.map((a, i) => {
              const h = info.herramientas.find((x) => x.nombre === a.herramienta);
              return (
                <div key={i} style={{ display: 'flex', gap: 10, fontSize: 12.5, padding: '5px 0', borderBottom: '1px dashed var(--df-border)' }}>
                  <span style={{ color: 'var(--df-text-faint)', minWidth: 110 }}>{fecha(a.created_at)}</span>
                  <span style={{ fontWeight: 700, minWidth: 54 }}>{a.via === 'sky' ? 'SKY' : 'Claude'}</span>
                  <span style={{ flex: 1 }}>{h?.titulo || a.herramienta}{!a.ok && <span style={{ color: 'var(--df-danger, #dc2626)' }}> · no se pudo: {a.detalle}</span>}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {info && (
        <details style={card}>
          <summary style={{ cursor: 'pointer', fontWeight: 800, fontSize: 14 }}>Todo lo que puede hacer ({info.herramientas.length} funciones)</summary>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 6, marginTop: 10 }}>
            {info.herramientas.map((h) => (
              <div key={h.nombre} style={{ fontSize: 12.5, display: 'flex', gap: 6, alignItems: 'baseline' }}>
                <span title={h.tipo === 'leer' ? 'Solo consulta' : h.tipo === 'cliente' ? 'Le llega a un cliente: te pregunta antes' : 'Hace un cambio'} style={{ width: 8, height: 8, borderRadius: 99, flexShrink: 0, background: h.tipo === 'leer' ? '#60A5FA' : h.tipo === 'cliente' ? '#F59E0B' : '#34D399' }} />
                <span>{h.titulo}{h.alcance !== 'tienda' && <span style={{ color: 'var(--df-text-faint)' }}> · {h.alcance === 'super' ? 'solo superadmin' : 'equipo DealFlow'}</span>}</span>
              </div>
            ))}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--df-text-faint)', marginTop: 10 }}>Azul: solo consulta · Verde: hace un cambio · Naranja: le llega a un cliente (te pregunta antes).</div>
        </details>
      )}
    </div>
  );
}
