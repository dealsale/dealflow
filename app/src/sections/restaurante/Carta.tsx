import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icono, IcoTexto } from '../../components/Icono';
import { notificar, confirmar, pedirTexto as preguntar } from '../../components/dialogs';
import { apiCarta, apiGuardarPlato, apiBorrarPlato, apiAgotado, apiCategorias, apiUpload, type Plato, type PlatoNuevo, type PrecioNombre } from '../../lib/api';
import { card, ayuda, inp, btnS, btnP, etiqueta, h1, sub, pesos, numero, miles, fotoLiviana, velo, ventana } from './estilos';

/**
 * Carta del restaurante: categorías y platos con tamaños, ingredientes que se pueden quitar,
 * adicionales con precio y «agotado hoy». El asistente y la carta en línea leen de aquí.
 */
export function Carta() {
  const [cats, setCats] = useState<string[] | null>(null);
  const [platos, setPlatos] = useState<Plato[]>([]);
  const [editando, setEditando] = useState<{ plato: Plato | null; categoria: string } | null>(null);
  const [buscar, setBuscar] = useState('');
  const cargar = async () => {
    const r = await apiCarta();
    if (!r.data) return notificar(r.error || 'No se pudo cargar la carta.', 'error');
    setCats(r.data.categorias); setPlatos(r.data.platos);
  };
  useEffect(() => { void cargar(); }, []);

  const guardarCats = async (b: Parameters<typeof apiCategorias>[0]) => {
    const r = await apiCategorias(b);
    if (!r.data) return notificar(r.error || 'No se pudo guardar.', 'error');
    await cargar();
  };
  const nuevaCategoria = async () => {
    const n = (await preguntar({ titulo: 'Nueva categoría', mensaje: 'Ej: Hamburguesas, Pizzas, Bebidas, Postres.', aceptar: 'Crear' }))?.trim();
    if (!n || !cats) return;
    if (cats.some((c) => c.toLowerCase() === n.toLowerCase())) return notificar('Ya tienes esa categoría.', 'info');
    await guardarCats({ categorias: [...cats, n] });
  };
  const renombrar = async (c: string) => {
    const a = (await preguntar({ titulo: 'Cambiar nombre', mensaje: `Nuevo nombre para «${c}».`, valor: c, aceptar: 'Guardar' }))?.trim();
    if (a && a !== c) await guardarCats({ categorias: cats || [], renombrar: { de: c, a } });
  };
  const borrarCat = async (c: string, n: number) => {
    if (!(await confirmar({ titulo: `¿Borrar «${c}»?`, mensaje: n ? `Sus ${n} plato(s) no se borran: pasan a «Otros».` : 'La categoría está vacía.', aceptar: 'Borrar', peligro: true }))) return;
    await guardarCats({ categorias: (cats || []).filter((x) => x !== c), borrar: c });
  };
  const mover = async (i: number, d: -1 | 1) => {
    if (!cats) return;
    const n = [...cats]; const j = i + d;
    if (j < 0 || j >= n.length) return;
    [n[i], n[j]] = [n[j], n[i]];
    setCats(n);
    await guardarCats({ categorias: n });
  };
  const agotar = async (p: Plato) => {
    setPlatos((ps) => ps.map((x) => (x.id === p.id ? { ...x, agotado: !p.agotado } : x)));
    const r = await apiAgotado(p.id, !p.agotado);
    if (r.error) { notificar(r.error, 'error'); void cargar(); } else notificar(!p.agotado ? `«${p.nombre}» quedó agotado: el asistente y la carta en línea ya no lo ofrecen.` : `«${p.nombre}» ya se puede pedir otra vez.`);
  };
  const borrarPlato = async (p: Plato) => {
    if (!(await confirmar({ titulo: `¿Borrar «${p.nombre}»?`, mensaje: 'Sale de la carta. Los pedidos que ya lo tienen no cambian.', aceptar: 'Borrar', peligro: true }))) return;
    const r = await apiBorrarPlato(p.id);
    if (r.error) return notificar(r.error, 'error');
    void cargar();
  };

  const filtro = buscar.trim().toLowerCase();
  const visibles = useMemo(() => platos.filter((p) => !filtro || p.nombre.toLowerCase().includes(filtro)), [platos, filtro]);
  if (!cats) return <div style={{ padding: 28, color: 'var(--df-text-muted)' }}>Cargando la carta…</div>;
  const agotados = platos.filter((p) => p.agotado).length;

  return (
    <section data-screen-label="Carta" style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 980 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          <h1 style={h1}>Carta</h1>
          <p style={sub}>Tus platos por categoría, con tamaños, adicionales y lo que se le puede quitar. El asistente y tu carta en línea usan esto.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <a href="/api/restaurante/vista" target="_blank" rel="noopener" style={{ ...btnS, textDecoration: 'none', padding: '10px 14px' }}><IcoTexto n="ver" tam={14} />Ver como cliente</a>
          <button onClick={() => void nuevaCategoria()} style={{ ...btnS, padding: '10px 14px' }}><IcoTexto n="agregar" tam={14} />Categoría</button>
          <button onClick={() => setEditando({ plato: null, categoria: cats[0] || '' })} className="df-btn-primary" style={btnP}><IcoTexto n="agregar" tam={14} />Plato</button>
        </div>
      </div>

      {platos.length > 0 && (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar un plato…" aria-label="Buscar un plato" style={{ ...inp, maxWidth: 280 }} />
          <span style={ayuda}>{platos.length} plato(s){agotados ? ` · ${agotados} agotado(s) hoy` : ''}</span>
        </div>
      )}

      {!cats.length && !platos.length && (
        <div style={{ ...card, alignItems: 'center', textAlign: 'center', padding: '40px 20px' }}>
          <Icono nombre="cafe" tam={36} degradado />
          <div style={{ fontWeight: 800, fontSize: 16 }}>Arma tu carta</div>
          <div style={{ ...ayuda, maxWidth: 420 }}>Primero crea las categorías (Hamburguesas, Bebidas…) y después agrega los platos con su foto y su precio.</div>
          <button onClick={() => void nuevaCategoria()} className="df-btn-primary" style={btnP}><IcoTexto n="agregar" tam={14} />Crear la primera categoría</button>
        </div>
      )}

      {cats.map((c, i) => {
        const ps = visibles.filter((p) => p.categoria.toLowerCase() === c.toLowerCase());
        const total = platos.filter((p) => p.categoria.toLowerCase() === c.toLowerCase()).length;
        if (filtro && !ps.length) return null;
        return (
          <div key={c} style={{ ...card, padding: 0, gap: 0, overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 14px', borderBottom: ps.length ? '1px solid var(--df-border)' : 'none', background: 'var(--df-surface-2)' }}>
              <div style={{ fontWeight: 800, fontSize: 15, flex: 1, minWidth: 0 }}>{c} <span style={{ color: 'var(--df-text-muted)', fontWeight: 600, fontSize: 12.5 }}>· {total}</span></div>
              <button onClick={() => void mover(i, -1)} disabled={i === 0} aria-label={`Subir ${c}`} title="Subir" style={{ ...btnS, padding: '5px 8px', opacity: i === 0 ? 0.4 : 1 }}>↑</button>
              <button onClick={() => void mover(i, 1)} disabled={i === cats.length - 1} aria-label={`Bajar ${c}`} title="Bajar" style={{ ...btnS, padding: '5px 8px', opacity: i === cats.length - 1 ? 0.4 : 1 }}>↓</button>
              <button onClick={() => void renombrar(c)} aria-label={`Cambiar nombre de ${c}`} title="Cambiar nombre" style={{ ...btnS, padding: '5px 8px' }}><Icono nombre="editar" tam={13} /></button>
              <button onClick={() => void borrarCat(c, total)} aria-label={`Borrar ${c}`} title="Borrar categoría" style={{ ...btnS, padding: '5px 8px', color: 'var(--df-danger-dark)' }}><Icono nombre="eliminar" tam={13} /></button>
              <button onClick={() => setEditando({ plato: null, categoria: c })} style={{ ...btnS, padding: '5px 10px' }}><IcoTexto n="agregar" tam={13} />Plato</button>
            </div>
            {ps.map((p) => (
              <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderBottom: '1px solid var(--df-border)', opacity: p.agotado ? 0.6 : 1 }}>
                <div style={{ width: 54, height: 54, borderRadius: 10, overflow: 'hidden', background: 'var(--df-surface-2)', flexShrink: 0, display: 'grid', placeItems: 'center', color: 'var(--df-text-faint)' }}>
                  {p.foto ? <img src={p.foto} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Icono nombre="foto" tam={18} />}
                </div>
                <button onClick={() => setEditando({ plato: p, categoria: p.categoria })} style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 0, padding: 0, fontFamily: 'inherit', cursor: 'pointer', color: 'inherit' }}>
                  <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    {p.nombre}
                    {p.destacado && <span style={{ fontSize: 10.5, fontWeight: 800, color: '#B45309', background: '#FEF3C7', borderRadius: 999, padding: '1px 7px' }}>★ Recomendado</span>}
                    {p.agotado && <span style={{ fontSize: 10.5, fontWeight: 800, color: 'var(--df-danger-dark)', background: 'var(--df-danger-subtle)', borderRadius: 999, padding: '1px 7px' }}>Agotado hoy</span>}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--df-text-muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {p.tamanos.length ? p.tamanos.map((t) => `${t.nombre} ${pesos(t.precio)}`).join(' · ') : pesos(p.precio)}
                    {p.adicionales.length ? ` · ${p.adicionales.length} adicional(es)` : ''}{p.quitar.length ? ` · se puede quitar ${p.quitar.length}` : ''}
                  </div>
                </button>
                <label title="Agotado hoy" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--df-text-muted)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                  <input type="checkbox" checked={p.agotado} onChange={() => void agotar(p)} /> Agotado
                </label>
                <button onClick={() => void borrarPlato(p)} aria-label={`Borrar ${p.nombre}`} title="Borrar plato" style={{ ...btnS, padding: '5px 8px', color: 'var(--df-danger-dark)' }}><Icono nombre="eliminar" tam={13} /></button>
              </div>
            ))}
            {!ps.length && <div style={{ ...ayuda, padding: '12px 14px' }}>Sin platos todavía.</div>}
          </div>
        );
      })}

      {editando && <EditorPlato plato={editando.plato} categoria={editando.categoria} categorias={cats} onCerrar={() => setEditando(null)} onGuardado={() => { setEditando(null); void cargar(); }} />}
    </section>
  );
}

function ListaPrecios({ titulo, ayudaTxt, valores, onChange, placeholder, max }: { titulo: string; ayudaTxt: string; valores: PrecioNombre[]; onChange: (v: PrecioNombre[]) => void; placeholder: string; max: number }) {
  return (
    <div>
      <span style={etiqueta}>{titulo}</span>
      <div style={{ ...ayuda, marginBottom: 6 }}>{ayudaTxt}</div>
      <div style={{ display: 'grid', gap: 6 }}>
        {valores.map((v, i) => (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 130px auto', gap: 6 }}>
            <input value={v.nombre} onChange={(e) => onChange(valores.map((x, j) => (j === i ? { ...x, nombre: e.target.value } : x)))} placeholder={placeholder} aria-label={`${titulo}: nombre`} style={inp} />
            <div style={{ position: 'relative' }}>
              <span style={{ position: 'absolute', left: 9, top: 8, color: 'var(--df-text-muted)', fontSize: 13.5 }}>$</span>
              <input value={miles(v.precio)} onChange={(e) => onChange(valores.map((x, j) => (j === i ? { ...x, precio: numero(e.target.value) } : x)))} inputMode="numeric" placeholder="0" aria-label={`${titulo}: precio`} style={{ ...inp, paddingLeft: 20 }} />
            </div>
            <button onClick={() => onChange(valores.filter((_, j) => j !== i))} aria-label="Quitar" style={{ ...btnS, padding: '5px 9px' }}>×</button>
          </div>
        ))}
      </div>
      {valores.length < max && <button onClick={() => onChange([...valores, { nombre: '', precio: 0 }])} style={{ ...btnS, marginTop: 6 }}><IcoTexto n="agregar" tam={12} />Agregar</button>}
    </div>
  );
}

function EditorPlato({ plato, categoria, categorias, onCerrar, onGuardado }: { plato: Plato | null; categoria: string; categorias: string[]; onCerrar: () => void; onGuardado: () => void }) {
  const [d, setD] = useState<PlatoNuevo>(() => plato
    ? { nombre: plato.nombre, descripcion: plato.descripcion, precio: plato.precio, categoria: plato.categoria, foto: plato.foto, tamanos: plato.tamanos, quitar: plato.quitar, adicionales: plato.adicionales, agotado: plato.agotado, destacado: plato.destacado }
    : { nombre: '', descripcion: '', precio: 0, categoria: categoria || categorias[0] || '', foto: '', tamanos: [], quitar: [], adicionales: [], agotado: false, destacado: false });
  const [conTamanos, setConTamanos] = useState(!!plato?.tamanos.length);
  // Mientras está abierto, la página de atrás no se mueve; Esc lo cierra.
  useEffect(() => {
    const antes = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') onCerrar(); };
    window.addEventListener('keydown', tecla);
    return () => { document.body.style.overflow = antes; window.removeEventListener('keydown', tecla); };
  }, [onCerrar]);
  const [ingrediente, setIngrediente] = useState('');
  const [subiendo, setSubiendo] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const archivo = useRef<HTMLInputElement>(null);
  const set = (p: Partial<PlatoNuevo>) => setD((x) => ({ ...x, ...p }));

  const subirFoto = async (f: File | undefined) => {
    if (!f) return;
    setSubiendo(true);
    try {
      const dataUrl = await fotoLiviana(f);
      const r = await apiUpload(dataUrl, f.name);
      if (r.data) set({ foto: r.data.url }); else notificar(r.error || 'No se pudo subir la foto.', 'error');
    } catch (e) { notificar(e instanceof Error ? e.message : 'No se pudo subir la foto.', 'error'); }
    setSubiendo(false);
  };
  const agregarIngrediente = () => {
    const n = ingrediente.split(',').map((x) => x.trim()).filter(Boolean);
    if (n.length) set({ quitar: [...d.quitar, ...n.filter((x) => !d.quitar.some((y) => y.toLowerCase() === x.toLowerCase()))].slice(0, 20) });
    setIngrediente('');
  };
  const guardar = async () => {
    const tamanos = conTamanos ? d.tamanos.filter((t) => t.nombre.trim()) : [];
    if (conTamanos && tamanos.length < 2) return notificar('Pon al menos dos tamaños, o apaga «Tiene tamaños».', 'info');
    setGuardando(true);
    const r = await apiGuardarPlato(plato?.id || null, { ...d, tamanos, adicionales: d.adicionales.filter((a) => a.nombre.trim()) });
    setGuardando(false);
    if (!r.data) return notificar(r.error || 'No se pudo guardar.', 'error');
    notificar(plato ? 'Plato actualizado.' : 'Plato agregado a la carta.');
    onGuardado();
  };

  // Directo sobre la página (no dentro de la pantalla, que tiene animación): así queda centrado
  // en la pantalla y no abajo, donde había que bajar para encontrarlo.
  return createPortal(
    <div style={velo} onClick={onCerrar}>
      <div role="dialog" aria-modal="true" aria-label={plato ? `Editar ${plato.nombre}` : 'Nuevo plato'} onClick={(e) => e.stopPropagation()} style={ventana}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '16px 18px', borderBottom: '1px solid var(--df-border)', position: 'sticky', top: 0, background: 'var(--df-surface)', zIndex: 1 }}>
          <div style={{ fontWeight: 800, fontSize: 17, flex: 1 }}>{plato ? 'Editar plato' : 'Nuevo plato'}</div>
          <button onClick={onCerrar} aria-label="Cerrar" style={{ ...btnS, padding: '5px 10px' }}>×</button>
        </div>
        <div style={{ padding: 18, display: 'grid', gap: 16 }}>
          <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <button onClick={() => archivo.current?.click()} disabled={subiendo} aria-label="Subir foto del plato"
              style={{ width: 120, height: 120, borderRadius: 12, border: '1px dashed var(--df-border)', background: 'var(--df-surface-2)', overflow: 'hidden', padding: 0, cursor: 'pointer', display: 'grid', placeItems: 'center', color: 'var(--df-text-muted)', fontFamily: 'inherit', fontSize: 12, fontWeight: 700, flexShrink: 0 }}>
              {d.foto ? <img src={d.foto} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : subiendo ? 'Subiendo…' : <span style={{ display: 'grid', gap: 4, justifyItems: 'center' }}><Icono nombre="foto" tam={22} />Subir foto</span>}
            </button>
            <input ref={archivo} type="file" accept="image/*" hidden onChange={(e) => { void subirFoto(e.target.files?.[0]); e.target.value = ''; }} />
            <div style={{ flex: 1, minWidth: 220, display: 'grid', gap: 10 }}>
              <div><label style={etiqueta} htmlFor="pn">Nombre</label><input id="pn" value={d.nombre} onChange={(e) => set({ nombre: e.target.value })} placeholder="Ej: Hamburguesa doble" style={inp} autoFocus={!plato} /></div>
              <div>
                <label style={etiqueta} htmlFor="pc">Categoría</label>
                <select id="pc" value={d.categoria} onChange={(e) => set({ categoria: e.target.value })} style={inp}>
                  {[...new Set([...categorias, d.categoria].filter(Boolean))].map((c) => <option key={c} value={c}>{c}</option>)}
                  {!categorias.length && <option value="">Otros</option>}
                </select>
              </div>
              {d.foto && <button onClick={() => set({ foto: '' })} style={{ ...btnS, justifySelf: 'start', color: 'var(--df-danger-dark)' }}>Quitar foto</button>}
            </div>
          </div>
          <div><label style={etiqueta} htmlFor="pd">Descripción</label><textarea id="pd" value={d.descripcion} onChange={(e) => set({ descripcion: e.target.value })} rows={2} maxLength={400} placeholder="Ej: Doble carne de res, queso cheddar, tocineta y salsa de la casa." style={{ ...inp, resize: 'vertical' }} /></div>

          <div style={{ display: 'grid', gap: 10 }}>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 700, fontSize: 13.5, cursor: 'pointer' }}>
              <input type="checkbox" checked={conTamanos} onChange={(e) => { setConTamanos(e.target.checked); if (e.target.checked && d.tamanos.length < 2) set({ tamanos: [{ nombre: 'Personal', precio: d.precio }, { nombre: 'Mediana', precio: 0 }] }); }} />
              Tiene tamaños (cada uno con su precio)
            </label>
            {conTamanos ? (
              <ListaPrecios titulo="Tamaños" ayudaTxt="Ej: Personal, Mediana, Familiar. El asistente pregunta el tamaño siempre." valores={d.tamanos} onChange={(v) => set({ tamanos: v })} placeholder="Ej: Mediana" max={8} />
            ) : (
              <div style={{ maxWidth: 200 }}>
                <label style={etiqueta} htmlFor="pp">Precio</label>
                <div style={{ position: 'relative' }}>
                  <span style={{ position: 'absolute', left: 9, top: 8, color: 'var(--df-text-muted)', fontSize: 13.5 }}>$</span>
                  <input id="pp" value={miles(d.precio)} onChange={(e) => set({ precio: numero(e.target.value) })} inputMode="numeric" placeholder="0" style={{ ...inp, paddingLeft: 20 }} />
                </div>
              </div>
            )}
          </div>

          <ListaPrecios titulo="Adicionales" ayudaTxt="Lo que el cliente puede agregar pagando más. Ej: Tocineta +$3.000, Queso extra +$2.000." valores={d.adicionales} onChange={(v) => set({ adicionales: v })} placeholder="Ej: Tocineta" max={20} />

          <div>
            <span style={etiqueta}>Ingredientes que se pueden quitar</span>
            <div style={{ ...ayuda, marginBottom: 6 }}>Gratis. Ej: cebolla, tomate, salsas. El cliente los quita con un toque en la carta en línea.</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: d.quitar.length ? 8 : 0 }}>
              {d.quitar.map((q) => (
                <span key={q} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'var(--df-surface-2)', border: '1px solid var(--df-border)', borderRadius: 999, padding: '4px 6px 4px 11px', fontSize: 12.5, fontWeight: 600 }}>
                  {q}<button onClick={() => set({ quitar: d.quitar.filter((x) => x !== q) })} aria-label={`Quitar ${q}`} style={{ border: 0, background: 'none', cursor: 'pointer', fontSize: 14, color: 'var(--df-text-muted)' }}>×</button>
                </span>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input value={ingrediente} onChange={(e) => setIngrediente(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregarIngrediente(); } }} placeholder="Escribe y presiona Enter (o separa con comas)" aria-label="Ingrediente que se puede quitar" style={inp} />
              <button onClick={agregarIngrediente} style={btnS}>Agregar</button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 600, fontSize: 13.5, cursor: 'pointer' }}><input type="checkbox" checked={d.destacado} onChange={(e) => set({ destacado: e.target.checked })} /> ★ Recomendado (sale resaltado)</label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 600, fontSize: 13.5, cursor: 'pointer' }}><input type="checkbox" checked={d.agotado} onChange={(e) => set({ agotado: e.target.checked })} /> Agotado hoy</label>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, padding: '14px 18px', borderTop: '1px solid var(--df-border)', position: 'sticky', bottom: 0, background: 'var(--df-surface)' }}>
          <button onClick={() => void guardar()} disabled={guardando || subiendo} className="df-btn-primary" style={{ ...btnP, flex: 1, justifyContent: 'center' }}>{guardando ? 'Guardando…' : plato ? 'Guardar cambios' : 'Agregar a la carta'}</button>
          <button onClick={onCerrar} style={{ ...btnS, padding: '10px 16px' }}>Cancelar</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
