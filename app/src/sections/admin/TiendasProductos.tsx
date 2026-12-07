import { useEffect, useMemo, useState } from 'react';
import { Icono, IcoTexto } from '../../components/Icono';
import { Dropdown } from '../../components/Dropdown';
import { notificar, confirmar } from '../../components/dialogs';
import { apiSuperStoreProducts, apiCopiarProducto, apiCopiarAsistente, apiSuperBiblioteca, apiSuperABiblioteca, apiSuperBibliotecaPatch, apiSuperBibliotecaQuitar, type DetalleTiendaAdmin, type BibliotecaAdminItem } from '../../lib/api';
import { fmt } from '../../lib/format';
import type { DealFlowState } from '../../hooks/useDealFlowState';

const NOMBRE_TIPO: Record<string, string> = { ecommerce: 'Tienda online', restaurante: 'Restaurante' };
const tarjeta: React.CSSProperties = { background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 12, padding: 16, boxShadow: '0 1px 2px rgba(15,23,42,.04)' };
const lbl: React.CSSProperties = { color: 'var(--df-text-muted)', fontSize: 12, fontWeight: 600, marginBottom: 5 };
const btn: React.CSSProperties = { border: '1px solid var(--df-border)', background: 'var(--df-surface)', color: 'var(--df-text-body)', borderRadius: 8, padding: '7px 12px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', whiteSpace: 'nowrap' };

/**
 * Tiendas y productos (admin y superadmin): ver una tienda con sus productos, enviar un producto
 * a otra tienda o copiarle la configuración del asistente. Solo el superadmin manda productos a la
 * Biblioteca (la ven todas las tiendas) y la administra.
 */
export function TiendasProductos({ df }: { df: DealFlowState }) {
  const [tiendaId, setTiendaId] = useState('');
  const [buscar, setBuscar] = useState('');
  const [det, setDet] = useState<DetalleTiendaAdmin | null>(null);
  const [cargando, setCargando] = useState(false);
  // Producto que se está enviando (id) y tienda destino elegida.
  const [enviando, setEnviando] = useState<string | null>(null);
  const [destinoProd, setDestinoProd] = useState('');
  const [destinoAsist, setDestinoAsist] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [biblio, setBiblio] = useState<BibliotecaAdminItem[] | null>(null);
  const cargarBiblio = () => { if (df.isSuperadmin) void apiSuperBiblioteca().then((r) => setBiblio(r.data?.productos || [])); };
  useEffect(cargarBiblio, [df.isSuperadmin]);

  const cargar = (id: string) => {
    setDet(null); setEnviando(null);
    if (!id) return;
    setCargando(true);
    void apiSuperStoreProducts(id).then((r) => {
      setCargando(false);
      if (r.error || !r.data) return notificar(r.error || 'No se pudo abrir la tienda.', 'error');
      setDet(r.data);
    });
  };
  useEffect(() => { cargar(tiendaId); setDestinoAsist(''); }, [tiendaId]);

  const otras = useMemo(() => df.superStores.filter((s) => s.id !== tiendaId), [df.superStores, tiendaId]);
  const opcionesTienda = (lista: typeof otras, vacio: string) => [{ value: '', label: vacio }, ...lista.map((s) => ({ value: s.id, label: `${s.tienda} · ${NOMBRE_TIPO[s.tipo || 'ecommerce'] || 'Tienda online'}${s.oculta ? ' · 🔒 Oculta' : ''}` }))];
  const productos = (det?.productos || []).filter((p) => !buscar.trim() || p.nombre.toLowerCase().includes(buscar.trim().toLowerCase()));
  const nombreDe = (id: string) => df.superStores.find((s) => s.id === id)?.tienda || 'la tienda';

  const enviarProducto = async (pid: string, nombre: string) => {
    if (!destinoProd) return notificar('Elige la tienda a la que va el producto.', 'info');
    if (!(await confirmar({ titulo: `¿Enviar «${nombre}»?`, mensaje: `Se crea una copia completa (fotos, reglas y opciones) en ${nombreDe(destinoProd)}. En esta tienda no cambia nada.`, aceptar: 'Enviar' }))) return;
    setOcupado(true);
    const r = await apiCopiarProducto(pid, destinoProd);
    setOcupado(false);
    if (r.error) return notificar(r.error, 'error');
    notificar(`✓ «${nombre}» quedó en ${nombreDe(destinoProd)}.`, 'ok');
    setEnviando(null); setDestinoProd('');
  };

  const aBiblioteca = async (pid: string, nombre: string) => {
    if (!(await confirmar({ titulo: `¿Mandar «${nombre}» a la Biblioteca?`, mensaje: 'Queda una copia completa (fotos, reglas, combos y opciones) en la Biblioteca, gratis para que cualquier tienda la importe a su catálogo. En esta tienda no cambia nada.', aceptar: 'Mandar a la Biblioteca' }))) return;
    setOcupado(true);
    const r = await apiSuperABiblioteca(pid);
    setOcupado(false);
    if (r.error) return notificar(r.error, 'error');
    notificar(`✓ «${nombre}» ya está en la Biblioteca.`, 'ok');
    cargarBiblio();
  };
  const cambiarBiblio = async (it: BibliotecaAdminItem, patch: { activo?: boolean }) => {
    const r = await apiSuperBibliotecaPatch(it.id, patch);
    if (r.error) return notificar(r.error, 'error');
    cargarBiblio();
  };
  const quitarBiblio = async (it: BibliotecaAdminItem) => {
    if (!(await confirmar({ titulo: `¿Quitar «${it.nombre}» de la Biblioteca?`, mensaje: 'Las tiendas ya no lo verán. Las que ya lo importaron lo conservan en su catálogo.', aceptar: 'Quitar', peligro: true }))) return;
    const r = await apiSuperBibliotecaQuitar(it.id);
    if (r.error) return notificar(r.error, 'error');
    cargarBiblio();
  };

  const copiarAsistente = async () => {
    if (!det || !destinoAsist) return notificar('Elige la tienda que recibe el asistente.', 'info');
    if (!(await confirmar({ titulo: `¿Copiar el asistente a ${nombreDe(destinoAsist)}?`, mensaje: `${nombreDe(destinoAsist)} queda con el mismo nombre, instrucciones, reglas, estilo, información del negocio y preguntas frecuentes que ${det.tienda.nombre}. Lo que tenía se reemplaza. No se copian la clave de IA ni el seguimiento.`, aceptar: 'Copiar', peligro: true }))) return;
    setOcupado(true);
    const r = await apiCopiarAsistente(det.tienda.id, destinoAsist);
    setOcupado(false);
    if (r.error) return notificar(r.error, 'error');
    notificar(`✓ ${nombreDe(destinoAsist)} ya tiene el asistente de ${det.tienda.nombre}.`, 'ok');
    setDestinoAsist('');
  };

  const t = det?.tienda;
  const a = det?.asistente;
  const mismoTipo = otras.filter((s) => (s.tipo || 'ecommerce') === (t?.tipo || 'ecommerce'));

  return (
    <section data-screen-label="Tiendas y productos">
      <h1 style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', margin: 0 }}>Tiendas y productos</h1>
      <p style={{ color: 'var(--df-text-muted)', fontSize: 14, margin: '4px 0 16px' }}>Mira una tienda y sus productos. Desde aquí puedes enviar un producto a otra tienda o copiarle el asistente.{df.isSuperadmin ? ' También mandas productos a la Biblioteca.' : ''}</p>

      <div style={{ ...tarjeta, marginBottom: 14, maxWidth: 520 }}>
        <div style={lbl}>Tienda</div>
        <Dropdown value={tiendaId} onChange={setTiendaId} placeholder="Elige una tienda…"
          options={[{ value: '', label: 'Elige una tienda…' }, ...df.superStores.map((s) => ({ value: s.id, label: `${s.tienda} · ${s.correo}${s.oculta ? ' · 🔒 Oculta' : ''}` }))]} />
        <div style={{ color: 'var(--df-text-faint)', fontSize: 11.5, marginTop: 8, lineHeight: 1.45 }}>
          {df.isSuperadmin ? `Ves todas las tiendas: ${df.superStores.filter((s) => !s.oculta).length} pública(s) y ${df.superStores.filter((s) => s.oculta).length} oculta(s) (🔒). El admin solo ve las públicas.` : `Ves las tiendas públicas (${df.superStores.length}).`}
        </div>
      </div>

      {df.isSuperadmin && biblio && (
        <div style={{ ...tarjeta, marginBottom: 14 }}>
          <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 2 }}>Biblioteca de productos ({biblio.length})</div>
          <div style={{ color: 'var(--df-text-muted)', fontSize: 12.5, marginBottom: biblio.length ? 12 : 0, lineHeight: 1.45 }}>
            Todas las tiendas la ven en su menú «Biblioteca» y pueden importar estos productos gratis. Solo tú mandas productos aquí: elige una tienda abajo y toca «A la Biblioteca» en el producto.
          </div>
          {biblio.length > 0 && (
            <div style={{ display: 'grid', gap: 8 }}>
              {biblio.map((it) => (
                <div key={it.id} style={{ display: 'flex', alignItems: 'center', gap: 12, border: '1px solid var(--df-border)', borderRadius: 10, padding: 8, opacity: it.activo ? 1 : 0.6 }}>
                  <div style={{ width: 40, height: 40, borderRadius: 8, background: 'var(--df-surface-2)', overflow: 'hidden', flexShrink: 0, display: 'grid', placeItems: 'center', color: 'var(--df-text-faint)' }}>
                    {it.portada ? <img src={it.portada} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Icono nombre="paquete" tam={16} />}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.nombre}</div>
                    <div style={{ color: 'var(--df-text-muted)', fontSize: 12 }}>
                      {it.gratis ? 'Gratis' : fmt(it.precioImportacion)} · {it.importos} tienda(s) lo importaron{it.activo ? '' : ' · Oculto'}
                    </div>
                  </div>
                  <button onClick={() => void cambiarBiblio(it, { activo: !it.activo })} style={btn}>{it.activo ? 'Ocultar' : 'Mostrar'}</button>
                  <button onClick={() => void quitarBiblio(it)} style={{ ...btn, color: 'var(--df-danger-dark)' }}>Quitar</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {cargando && <div style={{ color: 'var(--df-text-muted)', fontSize: 13.5 }}>Abriendo la tienda…</div>}

      {t && a && (
        <>
          <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 14, marginBottom: 14 }}>
            {/* Datos de la tienda */}
            <div style={tarjeta}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                <span style={{ width: 36, height: 36, borderRadius: 10, display: 'grid', placeItems: 'center', color: '#fff', background: t.tipo === 'restaurante' ? '#FB923C' : 'var(--df-brand)', flexShrink: 0 }}>
                  <Icono nombre={t.tipo === 'restaurante' ? 'moto' : 'tienda'} tam={18} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: 16, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.nombre}</div>
                  <div style={{ color: 'var(--df-text-faint)', fontSize: 12.5 }}>{t.correo}</div>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, fontSize: 13 }}>
                <Dato k="Tipo" v={NOMBRE_TIPO[t.tipo] || 'Tienda online'} />
                <Dato k="Plan" v={t.plan || '—'} />
                <Dato k="Estado" v={t.activa ? 'Activa' : 'Inactiva'} color={t.activa ? 'var(--df-brand-dark)' : 'var(--df-danger-dark)'} />
                <Dato k="Pedidos" v={String(t.pedidos)} />
                <Dato k={t.tipo === 'restaurante' ? 'Platos en la carta' : 'Productos'} v={String(det.productos.length)} />
                {df.isSuperadmin && <Dato k="Visibilidad" v={df.superStores.find((s) => s.id === t.id)?.oculta ? '🔒 Oculta (el admin no la ve)' : 'Pública'} />}
                <Dato k="Creada" v={t.creada ? new Date(t.creada.replace(' ', 'T') + 'Z').toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'} />
              </div>
              <button onClick={() => df.entrarATienda(t.id)} style={{ ...btn, marginTop: 14 }}><IcoTexto n="siguiente" tam={13} />Entrar a la tienda</button>
            </div>

            {/* Asistente */}
            <div style={tarjeta}>
              <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 4 }}>Asistente</div>
              <div style={{ color: 'var(--df-text-muted)', fontSize: 12.5, marginBottom: 12 }}>
                {a.nombre ? <>Se llama <b>{a.nombre}</b>. </> : 'Sin nombre. '}
                {a.reglas} regla(s){a.instrucciones ? ', con instrucciones' : ', sin instrucciones'}{a.estilo ? ' y estilo configurado' : ''}.
              </div>
              <div style={lbl}>Copiar este asistente a otra tienda</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <div style={{ flex: 1, minWidth: 200 }}>
                  <Dropdown value={destinoAsist} onChange={setDestinoAsist} placeholder="Elige la tienda que lo recibe…"
                    options={opcionesTienda(mismoTipo, mismoTipo.length ? 'Elige la tienda que lo recibe…' : 'No hay otras tiendas de este tipo')} />
                </div>
                <button onClick={() => void copiarAsistente()} disabled={!destinoAsist || ocupado} className="df-btn-primary"
                  style={{ ...btn, background: destinoAsist ? 'var(--df-brand)' : 'var(--df-surface-2)', color: destinoAsist ? '#fff' : 'var(--df-text-muted)', border: 'none', padding: '9px 14px', cursor: destinoAsist ? 'pointer' : 'default' }}>
                  <IcoTexto n="copiar" tam={13} />Copiar asistente
                </button>
              </div>
              <div style={{ color: 'var(--df-text-faint)', fontSize: 11.5, marginTop: 8, lineHeight: 1.45 }}>Solo entre tiendas del mismo tipo. Reemplaza lo que tenga la otra tienda. No copia la clave de IA ni el seguimiento.</div>
            </div>
          </div>

          {/* Productos */}
          <div style={tarjeta}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
              <div style={{ fontWeight: 800, fontSize: 15, flex: 1 }}>{t.tipo === 'restaurante' ? 'Carta' : 'Productos'} ({det.productos.length})</div>
              {det.productos.length > 6 && (
                <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar…" aria-label="Buscar producto"
                  style={{ border: '1px solid var(--df-border)', borderRadius: 8, padding: '7px 11px', fontFamily: 'inherit', fontSize: 13, width: 200, background: 'var(--df-surface)', color: 'var(--df-text-body)' }} />
              )}
            </div>
            {det.productos.length === 0 ? (
              <div style={{ color: 'var(--df-text-muted)', fontSize: 13.5, padding: '20px 0', textAlign: 'center' }}>Esta tienda todavía no tiene productos.</div>
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {productos.map((p) => (
                  <div key={p.id} style={{ border: '1px solid var(--df-border)', borderRadius: 10, padding: 10, display: 'grid', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div style={{ width: 46, height: 46, borderRadius: 9, background: 'var(--df-surface-2)', overflow: 'hidden', flexShrink: 0, display: 'grid', placeItems: 'center', color: 'var(--df-text-faint)' }}>
                        {p.foto ? <img src={p.foto} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Icono nombre="paquete" tam={18} />}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.nombre}</div>
                        <div style={{ color: 'var(--df-text-muted)', fontSize: 12.5 }}>{p.precio > 0 ? fmt(p.precio) : 'Sin precio'}{p.tipo === 'servicio' ? ' · Servicio' : ''}</div>
                      </div>
                      {df.isSuperadmin && t.tipo !== 'restaurante' && (
                        <button onClick={() => void aBiblioteca(p.id, p.nombre)} disabled={ocupado} style={btn}>
                          <IcoTexto n="biblioteca" tam={13} />A la Biblioteca
                        </button>
                      )}
                      <button onClick={() => { setEnviando(enviando === p.id ? null : p.id); setDestinoProd(''); }} aria-expanded={enviando === p.id} style={btn}>
                        <IcoTexto n="enviar" tam={13} />{enviando === p.id ? 'Cancelar' : 'Enviar a otra tienda'}
                      </button>
                    </div>
                    {enviando === p.id && (
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', paddingLeft: 58 }}>
                        <div style={{ flex: 1, minWidth: 200, maxWidth: 380 }}>
                          <Dropdown value={destinoProd} onChange={setDestinoProd} placeholder="¿A qué tienda va?" options={opcionesTienda(otras, '¿A qué tienda va?')} />
                        </div>
                        <button onClick={() => void enviarProducto(p.id, p.nombre)} disabled={!destinoProd || ocupado} className="df-btn-primary"
                          style={{ ...btn, background: destinoProd ? 'var(--df-brand)' : 'var(--df-surface-2)', color: destinoProd ? '#fff' : 'var(--df-text-muted)', border: 'none', padding: '9px 14px', cursor: destinoProd ? 'pointer' : 'default' }}>
                          {ocupado ? 'Enviando…' : 'Enviar copia'}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {productos.length === 0 && <div style={{ color: 'var(--df-text-muted)', fontSize: 13 }}>Ningún producto coincide con «{buscar}».</div>}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function Dato({ k, v, color }: { k: string; v: string; color?: string }) {
  return (
    <div style={{ background: 'var(--df-surface-2)', borderRadius: 8, padding: '8px 10px', minWidth: 0 }}>
      <div style={{ color: 'var(--df-text-muted)', fontSize: 11.5, fontWeight: 600 }}>{k}</div>
      <div style={{ fontWeight: 700, color: color || 'var(--df-text-body)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v}</div>
    </div>
  );
}
