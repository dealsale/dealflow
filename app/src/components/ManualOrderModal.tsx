import { useEffect, useMemo, useState } from 'react';
import { Icono, IcoTexto } from './Icono';
import type { DealFlowState, PrefillPedido } from '../hooks/useDealFlowState';
import { Dropdown } from './Dropdown';
import { Combobox } from './Combobox';
import { DEPARTAMENTOS_CO, ciudadesDeDepto } from '../data/colombia';
import { fmt } from '../lib/format';
import { repartirTotal } from './ItemsPedido';

interface Fila {
  productId: string;
  opciones: Record<string, string>; // grupo -> valor
  qty: number;
  precio: number;
}

/**
 * Creador de pedidos MANUAL: el dueño mete los datos del cliente (los mismos que
 * pide el bot) y OBLIGA a elegir producto + variantes + cantidad. Sirve para la
 * logística manual (pedidos que no llegaron por el bot).
 */
const norm = (s: string) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** ¿`palabra` aparece como palabra completa dentro de `txt`? (ambos normalizados) */
const conPalabra = (txt: string, palabra: string) => !!palabra && new RegExp(`(^|[^a-z0-9])${palabra.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(txt);
/** Busca en una lista el valor que coincide sin importar tildes/mayúsculas. */
function matchLista(v: string, lista: string[]): string {
  const n = norm(v);
  return n ? lista.find((x) => norm(x) === n) || '' : '';
}
/** El producto del catálogo cuyo nombre aparece en el texto (gana el más largo). */
function productoDeTexto<T extends { nombre: string }>(texto: string, productos: T[]): T | undefined {
  const t = norm(texto);
  const cands = productos.filter((p) => { const n = norm(p.nombre); return n && (t.includes(n) || n.includes(t)); });
  return cands.sort((a, b) => b.nombre.length - a.nombre.length)[0];
}

export function ManualOrderModal({ df, open, onClose, prefill }: { df: DealFlowState; open: boolean; onClose: () => void; prefill?: PrefillPedido | null }) {
  const [cliente, setCliente] = useState('');
  const [tel, setTel] = useState('');
  const [departamento, setDepartamento] = useState('');
  const [ciudad, setCiudad] = useState('');
  const [direccion, setDireccion] = useState('');
  const [nota, setNota] = useState('');
  // Resumen al cliente para que confirme por WhatsApp (obligatorio salvo que lo desmarques).
  const [confirmar, setConfirmar] = useState(true);
  const [envio, setEnvio] = useState('');
  const [filas, setFilas] = useState<Fila[]>([{ productId: '', opciones: {}, qty: 1, precio: 0 }]);
  const [error, setError] = useState('');
  // Total acordado en el chat (ya repartido entre los productos): se respeta exacto al guardar.
  const [totalChat, setTotalChat] = useState(0);

  // El modal vive montado siempre (para poder abrirlo desde el Inbox con el
  // cliente ya puesto): cada vez que se abre, arranca limpio con el prefill.
  useEffect(() => {
    if (open) {
      setCliente(prefill?.cliente || '');
      setTel(prefill?.tel || '');
      setDepartamento(''); setCiudad(''); setDireccion(''); setNota(''); setEnvio('');
      setFilas([{ productId: '', opciones: {}, qty: 1, precio: 0 }]);
      setError('');
      setTotalChat(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Autocompletado desde el chat: cuando llega lo que la IA leyó de la
  // conversación, llenamos SOLO los campos que siguen vacíos (nunca pisamos lo
  // que el dueño ya escribió) y emparejamos los productos con el catálogo.
  useEffect(() => {
    if (!open || !prefill?.desdeChat) return;
    const deptoOk = matchLista(prefill.departamento || '', DEPARTAMENTOS_CO);
    setDepartamento((v) => v || deptoOk || prefill.departamento || '');
    setCiudad((v) => v || prefill.ciudad || '');
    setDireccion((v) => v || prefill.direccion || '');
    setCliente((v) => v || prefill.cliente || '');
    setTel((v) => v || prefill.tel || '');
    const its = prefill.items || [];
    if (!its.length) return;
    const nuevas: Fila[] = [];
    const sinCatalogo: string[] = [];
    for (const it of its) {
      const p = productoDeTexto(it.nombre, df.products);
      if (!p) { sinCatalogo.push(`${it.qty}× ${it.nombre}`); continue; }
      const opciones: Record<string, string> = {};
      const txt = norm(it.nombre);
      for (const g of p.opciones || []) {
        const val = (g.valores || []).map((x) => x.valor).filter((v) => conPalabra(txt, norm(v))).sort((a, b) => b.length - a.length)[0];
        if (val) opciones[g.nombre] = val;
      }
      nuevas.push({ productId: String(p.id), opciones, qty: Math.max(1, it.qty || 1), precio: it.precio > 0 ? it.precio : p.precio });
    }
    // El total del chat se reparte entre los productos (no el precio unitario del catálogo).
    // Solo si todos los productos se reconocieron: si falta alguno, el total no se puede repartir bien.
    const totalDelChat = Number(prefill.total) || 0;
    const repartidas = totalDelChat > 0 && !sinCatalogo.length ? repartirTotal(nuevas, totalDelChat) : nuevas;
    setFilas((fs) => (fs.some((f) => f.productId) || !repartidas.length ? fs : repartidas));
    if (repartidas !== nuevas) setTotalChat(totalDelChat);
    if (sinCatalogo.length) setNota((v) => v || `Del chat (revisar): ${sinCatalogo.join(', ')}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, prefill?.desdeChat]);

  const productos = df.products;
  const opcionesProducto = [{ value: '', label: 'Selecciona un producto…' }, ...productos.map((p) => ({ value: String(p.id), label: `${p.nombre} · ${fmt(p.precio)}` }))];

  const setFila = (i: number, patch: Partial<Fila>) => setFilas((fs) => fs.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const elegirProducto = (i: number, pid: string) => {
    const p = productos.find((x) => String(x.id) === pid);
    setFila(i, { productId: pid, opciones: {}, precio: p ? p.precio : 0 });
  };
  const quitarFila = (i: number) => setFilas((fs) => (fs.length > 1 ? fs.filter((_, j) => j !== i) : fs));
  const agregarFila = () => setFilas((fs) => [...fs, { productId: '', opciones: {}, qty: 1, precio: 0 }]);

  const nombreItem = (f: Fila): string => {
    const p = productos.find((x) => String(x.id) === f.productId);
    if (!p) return '';
    const vals = (p.opciones || []).map((g) => f.opciones[g.nombre]).filter(Boolean);
    return vals.length ? `${p.nombre} (${vals.join(' · ')})` : p.nombre;
  };

  const totalItems = useMemo(
    () => filas.reduce((a, f) => a + (f.productId ? Math.max(1, f.qty) * Math.max(0, f.precio) : 0), 0),
    [filas],
  );
  const envioNum = Math.max(0, parseInt(envio.replace(/[^0-9]/g, ''), 10) || 0);
  // Con el total del chat: si solo difiere por el redondeo del reparto (unos pesos), se respeta exacto.
  const unidades = filas.reduce((a, f) => a + (f.productId ? Math.max(1, f.qty) : 0), 0);
  const total = totalChat > 0 && Math.abs(totalItems - totalChat) < Math.max(1, unidades) ? totalChat + envioNum : totalItems + envioNum;

  if (!open) return null;

  const guardar = async () => {
    setError('');
    if (!cliente.trim()) { setError('Escribe el nombre del cliente.'); return; }
    const conProd = filas.filter((f) => f.productId);
    if (!conProd.length) { setError('Elige al menos un producto.'); return; }
    // Toda variante del producto debe estar elegida (obliga a seleccionar variantes).
    for (const f of conProd) {
      const p = productos.find((x) => String(x.id) === f.productId);
      const faltan = (p?.opciones || []).filter((g) => (g.valores?.length || 0) > 0 && !f.opciones[g.nombre]);
      if (faltan.length) { setError(`Elige ${faltan.map((g) => g.nombre.toLowerCase()).join(', ')} de "${p?.nombre}".`); return; }
    }
    const items = conProd.map((f) => ({ qty: Math.max(1, f.qty), nombre: nombreItem(f), precio: Math.max(0, f.precio) }));
    const id = await df.crearPedidoManual({ cliente: cliente.trim(), tel, ciudad, departamento, direccion, nota, envio: envioNum, total, items, confirmar: confirmar && tel.replace(/\D/g, '').length >= 10 });
    if (id) {
      // Reinicia y cierra.
      setCliente(''); setTel(''); setDepartamento(''); setCiudad(''); setDireccion(''); setNota(''); setEnvio('');
      setFilas([{ productId: '', opciones: {}, qty: 1, precio: 0 }]);
      onClose();
    }
  };

  const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid var(--df-border)', borderRadius: 10, padding: '10px 12px', fontFamily: 'inherit', fontSize: 13.5 };
  const lbl: React.CSSProperties = { fontSize: 12, fontWeight: 700, color: 'var(--df-text-muted)', marginBottom: 5, display: 'block' };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.45)', zIndex: 2000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '5vh 16px' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'var(--df-surface)', width: 'min(640px, 100%)', maxHeight: '88vh', borderRadius: 16, boxShadow: '0 20px 60px rgba(15,23,42,.3)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '16px 20px', borderBottom: '1px solid var(--df-border)' }}>
          <Icono nombre="guia" tam={18} degradado />
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: 16 }}>{prefill?.desdeChat || prefill?.leyendo ? 'Crear pedido desde el chat' : 'Crear pedido manual'}</div>
            {prefill?.leyendo && <div style={{ fontSize: 12, color: 'var(--df-text-muted)', marginTop: 2 }}><IcoTexto n="pendiente" />Leyendo la conversación para autocompletar…</div>}
            {prefill?.desdeChat && <div style={{ fontSize: 12, color: 'var(--df-brand)', fontWeight: 600, marginTop: 2 }}><IcoTexto n="ia" />Autocompletado con lo que el cliente dio en el chat. Revísalo antes de guardar.</div>}
            {!prefill?.desdeChat && !prefill?.leyendo && <div style={{ color: 'var(--df-text-faint)', fontSize: 12 }}>Para pedidos que no llegaron por el bot (logística manual).</div>}
          </div>
          <span onClick={onClose} title="Cerrar" style={{ cursor: 'pointer', color: 'var(--df-text-faint)', fontSize: 20, padding: 4, lineHeight: 1 }}>✕</span>
        </div>

        <div style={{ overflowY: 'auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <span style={{ fontSize: 12, fontWeight: 800, color: 'var(--df-text)', letterSpacing: '.04em', textTransform: 'uppercase' }}>Datos del cliente</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div><label style={lbl}>Nombre *</label><input value={cliente} onChange={(e) => setCliente(e.target.value)} placeholder="Nombre y apellido" style={inp} /></div>
            <div><label style={lbl}>Teléfono</label><input value={tel} onChange={(e) => setTel(e.target.value)} placeholder="300 000 0000" style={inp} /></div>
            <div><label style={lbl}>Departamento</label><Combobox value={departamento} onChange={(v) => { setDepartamento(v); const cds = ciudadesDeDepto(v); if (ciudad && cds.length && !cds.includes(ciudad)) setCiudad(''); }} options={DEPARTAMENTOS_CO} placeholder="Cundinamarca" inputStyle={inp} /></div>
            <div><label style={lbl}>Ciudad</label><Combobox value={ciudad} onChange={setCiudad} options={ciudadesDeDepto(departamento)} placeholder="Bogotá" inputStyle={inp} /></div>
            <label style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, fontWeight: 600, cursor: 'pointer', color: 'var(--df-text)' }}>
              <input type="checkbox" checked={confirmar} onChange={(e) => setConfirmar(e.target.checked)} />
              <IcoTexto n="instalar" />Enviarle al cliente el resumen del pedido para que confirme por WhatsApp (Sí / No)
            </label>
            <div style={{ gridColumn: '1 / -1' }}><label style={lbl}>Dirección</label><input value={direccion} onChange={(e) => setDireccion(e.target.value)} placeholder="Calle 1 #2-3, apto…" style={inp} /></div>
          </div>

          <div style={{ borderTop: '1px solid var(--df-border)', paddingTop: 12 }}>
            <span style={{ fontSize: 12, fontWeight: 800, color: 'var(--df-text)', letterSpacing: '.04em', textTransform: 'uppercase' }}>Productos</span>
          </div>
          {filas.map((f, i) => {
            const p = productos.find((x) => String(x.id) === f.productId);
            return (
              <div key={i} style={{ border: '1px solid var(--df-border)', borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 10, background: 'var(--df-bg)' }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <div style={{ flex: 1 }}>
                    <Dropdown ariaLabel="Producto" value={f.productId} onChange={(v) => elegirProducto(i, v)} options={opcionesProducto} placeholder="Selecciona un producto…" />
                  </div>
                  {filas.length > 1 && (
                    <button onClick={() => quitarFila(i)} title="Quitar" style={{ background: 'var(--df-surface)', border: '1px solid var(--df-danger-border)', color: 'var(--df-danger)', borderRadius: 8, width: 36, height: 36, cursor: 'pointer', fontSize: 15, flexShrink: 0 }}>✕</button>
                  )}
                </div>
                {p && (p.opciones || []).length > 0 && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    {(p.opciones || []).map((g) => (
                      <div key={g.nombre}>
                        <label style={lbl}>{g.nombre}</label>
                        <Dropdown
                          ariaLabel={g.nombre}
                          value={f.opciones[g.nombre] || ''}
                          onChange={(v) => setFila(i, { opciones: { ...f.opciones, [g.nombre]: v } })}
                          options={[{ value: '', label: `Elige ${g.nombre.toLowerCase()}…` }, ...(g.valores || []).map((val) => ({ value: val.valor, label: val.valor }))]}
                        />
                      </div>
                    ))}
                  </div>
                )}
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                  <div style={{ width: 90 }}><label style={lbl}>Cantidad</label><input type="number" min={1} value={f.qty} onChange={(e) => setFila(i, { qty: Math.max(1, parseInt(e.target.value, 10) || 1) })} style={inp} /></div>
                  <div style={{ flex: 1 }}><label style={lbl}>Precio unitario</label><input type="number" min={0} value={f.precio} onChange={(e) => setFila(i, { precio: Math.max(0, parseInt(e.target.value, 10) || 0) })} style={inp} /></div>
                  <div style={{ textAlign: 'right', paddingBottom: 10, minWidth: 90 }}>
                    <div style={{ fontSize: 11, color: 'var(--df-text-faint)' }}>Subtotal</div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{fmt(Math.max(1, f.qty) * Math.max(0, f.precio))}</div>
                  </div>
                </div>
              </div>
            );
          })}
          <button onClick={agregarFila} style={{ alignSelf: 'flex-start', background: 'var(--df-surface)', border: '1px dashed var(--df-border-strong)', color: 'var(--df-text-secondary)', borderRadius: 10, padding: '9px 14px', fontFamily: 'inherit', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>+ Agregar otro producto</button>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, borderTop: '1px solid var(--df-border)', paddingTop: 12 }}>
            <div><label style={lbl}>Envío</label><input type="number" min={0} value={envio} onChange={(e) => setEnvio(e.target.value)} placeholder="0" style={inp} /></div>
            <div style={{ textAlign: 'right', alignSelf: 'end' }}>
              <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>Total del pedido</div>
              <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--df-text)' }}>{fmt(total)}</div>
            </div>
          </div>
          <div><label style={lbl}>Nota (opcional)</label><input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Punto de referencia, indicaciones…" style={inp} /></div>

          {(error || df.crearPedidoMsg) && (
            <div style={{ color: error ? 'var(--df-danger-dark)' : 'var(--df-text-muted)', fontSize: 13, background: error ? 'var(--df-danger-subtle)' : 'var(--df-bg)', border: `1px solid ${error ? 'var(--df-danger-border)' : 'var(--df-border)'}`, borderRadius: 10, padding: '9px 12px' }}>{error || df.crearPedidoMsg}</div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 10, padding: '14px 20px', borderTop: '1px solid var(--df-border)' }}>
          <div style={{ flex: 1 }} />
          <button onClick={onClose} style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', color: 'var(--df-text-secondary)', borderRadius: 10, padding: '11px 18px', fontFamily: 'inherit', fontWeight: 600, fontSize: 14, cursor: 'pointer' }}>Cancelar</button>
          <button onClick={guardar} style={{ background: 'var(--df-brand)', border: 'none', color: '#fff', borderRadius: 10, padding: '11px 22px', fontFamily: 'inherit', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>Crear pedido</button>
        </div>
      </div>
    </div>
  );
}
