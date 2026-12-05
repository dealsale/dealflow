import { useEffect, useState } from 'react';
import { Icono, IcoTexto } from '../../components/Icono';
import { notificar, confirmar } from '../../components/dialogs';
import { apiMesas, apiGuardarMesas, apiCocina, apiRestauranteEnLinea, type MesaQR, type PedidoCocina } from '../../lib/api';
import { card, ayuda, inp, btnS, btnP, h1, sub } from './estilos';

/**
 * Mesas: cada mesa tiene su QR. El cliente lo escanea, ve la carta y pide desde la mesa;
 * el pedido llega a la cocina con el nombre de la mesa y se paga en el local.
 */
export function Mesas({ irACocina }: { irACocina: () => void }) {
  const [mesas, setMesas] = useState<MesaQR[] | null>(null);
  const [activos, setActivos] = useState<PedidoCocina[]>([]);
  const [cuantas, setCuantas] = useState('10');
  const [nombre, setNombre] = useState('');
  const [enLinea, setEnLinea] = useState(true);
  const [nombreTienda, setNombreTienda] = useState('');

  const cargar = async () => {
    const r = await apiMesas();
    if (r.data) setMesas(r.data.mesas); else notificar(r.error || 'No se pudieron cargar las mesas.', 'error');
  };
  useEffect(() => {
    void cargar();
    void apiRestauranteEnLinea().then((r) => { if (r.data) { setEnLinea(r.data.membresia.activa || r.data.membresia.enGracia || r.data.membresia.cortesia); setNombreTienda(r.data.tienda.nombre); } });
    const pedir = () => void apiCocina().then((r) => { if (r.data) setActivos(r.data.pedidos.filter((p) => p.entrega === 'mesa')); });
    pedir();
    const t = setInterval(() => { if (!document.hidden) pedir(); }, 15000);
    return () => clearInterval(t);
  }, []);

  const guardar = async (lista: { id?: string; nombre: string }[], msg?: string) => {
    const r = await apiGuardarMesas(lista);
    if (!r.data) return notificar(r.error || 'No se pudo guardar.', 'error');
    setMesas(r.data.mesas);
    if (msg) notificar(msg);
  };
  const crearVarias = async () => {
    const n = Math.max(1, Math.min(100, Number(cuantas) || 0));
    const actuales = mesas || [];
    const usados = new Set(actuales.map((m) => m.nombre.toLowerCase()));
    const nuevas: { nombre: string }[] = [];
    for (let i = 1; nuevas.length < n && i < 500; i++) if (!usados.has(`mesa ${i}`)) nuevas.push({ nombre: `Mesa ${i}` });
    await guardar([...actuales, ...nuevas], `Listo: ${nuevas.length} mesa(s) con su QR.`);
  };
  const agregarUna = async () => {
    const n = nombre.trim();
    if (!n) return;
    if ((mesas || []).some((m) => m.nombre.toLowerCase() === n.toLowerCase())) return notificar('Ya tienes una mesa con ese nombre.', 'info');
    await guardar([...(mesas || []), { nombre: n }]);
    setNombre('');
  };
  const renombrar = async (m: MesaQR, valor: string) => {
    const v = valor.trim();
    if (!v || v === m.nombre) return;
    await guardar((mesas || []).map((x) => (x.id === m.id ? { id: x.id, nombre: v } : x)));
  };
  const borrar = async (m: MesaQR) => {
    if (!(await confirmar({ titulo: `¿Borrar ${m.nombre}?`, mensaje: 'Su QR deja de funcionar. Si ya lo imprimiste, quítalo de la mesa.', aceptar: 'Borrar', peligro: true }))) return;
    await guardar((mesas || []).filter((x) => x.id !== m.id));
  };
  const nuevoQr = async (m: MesaQR) => {
    if (!(await confirmar({ titulo: `¿Cambiar el QR de ${m.nombre}?`, mensaje: 'El QR anterior deja de funcionar (útil si alguien lo copió). Tendrás que imprimir el nuevo.', aceptar: 'Cambiar QR' }))) return;
    await guardar((mesas || []).map((x) => (x.id === m.id ? { nombre: x.nombre } : x)), `${m.nombre} tiene un QR nuevo.`);
  };
  const imprimir = (lista: MesaQR[]) => {
    const w = window.open('', '_blank');
    if (!w) return notificar('Tu navegador bloqueó la ventana. Permite las ventanas emergentes para imprimir.', 'info');
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
    w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>QR de las mesas</title><style>
      body{font-family:system-ui,sans-serif;margin:0;padding:12mm}.g{display:grid;grid-template-columns:repeat(2,1fr);gap:10mm}
      .c{border:2px dashed #bbb;border-radius:14px;padding:8mm;text-align:center;break-inside:avoid}.c img{width:62mm;height:62mm}
      .t{font-size:13pt;color:#555;margin:0}.m{font-size:26pt;font-weight:800;margin:2mm 0}.p{font-size:12pt;margin:3mm 0 0}
      @media print{body{padding:6mm}}</style></head><body><div class="g">${lista.map((m) => `<div class="c"><p class="t">${esc(nombreTienda)}</p><div class="m">${esc(m.nombre)}</div><img src="${m.qr}" alt=""><p class="p"><b>Escanea y pide desde tu mesa</b><br>Mira la carta y tu pedido va directo a la cocina.</p></div>`).join('')}</div>
      <script>window.onload=function(){setTimeout(function(){window.print()},300)}<\/script></body></html>`);
    w.document.close();
  };

  if (!mesas) return <div style={{ padding: 28, color: 'var(--df-text-muted)' }}>Cargando…</div>;
  const pedidosDe = (m: MesaQR) => activos.filter((p) => p.mesa === m.nombre);

  return (
    <section data-screen-label="Mesas" style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 1080 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          <h1 style={h1}>Mesas y QR</h1>
          <p style={sub}>Imprime el QR de cada mesa. El cliente lo escanea, ve la carta y pide sin esperar al mesero: el pedido llega a la cocina con el nombre de la mesa.</p>
        </div>
        {mesas.length > 0 && <button onClick={() => imprimir(mesas)} className="df-btn-primary" style={btnP}><IcoTexto n="documento" tam={14} />Imprimir todos los QR</button>}
      </div>

      {!enLinea && (
        <div style={{ ...card, flexDirection: 'row', alignItems: 'center', background: '#FFFBEB', borderColor: '#FDE68A', padding: 14 }}>
          <Icono nombre="alerta" tam={18} color="#B45309" />
          <div style={{ fontSize: 13.5, flex: 1 }}>Los QR funcionan cuando tu <b>Restaurante en línea</b> está activo. Actívalo en «Restaurante en línea» (la misma membresía de la tienda en línea).</div>
        </div>
      )}

      <div style={{ ...card, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 14 }}>
        <div>
          <label style={{ ...ayuda, fontWeight: 700, display: 'block', marginBottom: 5 }} htmlFor="cuantas">{mesas.length ? 'Agregar más mesas' : '¿Cuántas mesas tienes?'}</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input id="cuantas" value={cuantas} onChange={(e) => setCuantas(e.target.value.replace(/\D/g, '').slice(0, 3))} inputMode="numeric" style={{ ...inp, width: 80 }} />
            <button onClick={() => void crearVarias()} style={btnS}>Crear numeradas</button>
          </div>
        </div>
        <div style={{ flex: 1, minWidth: 220 }}>
          <label style={{ ...ayuda, fontWeight: 700, display: 'block', marginBottom: 5 }} htmlFor="unamesa">O una con otro nombre</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input id="unamesa" value={nombre} onChange={(e) => setNombre(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void agregarUna(); }} placeholder="Ej: Terraza 1, Barra" style={inp} />
            <button onClick={() => void agregarUna()} style={btnS}>Agregar</button>
          </div>
        </div>
      </div>

      {!mesas.length ? (
        <div style={{ ...card, alignItems: 'center', textAlign: 'center', padding: '36px 20px' }}>
          <Icono nombre="cafe" tam={34} degradado />
          <div style={{ fontWeight: 800 }}>Todavía no tienes mesas</div>
          <div style={ayuda}>Escribe cuántas tienes y toca «Crear numeradas».</div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 12 }}>
          {mesas.map((m) => {
            const ps = pedidosDe(m);
            return (
              <div key={m.id} style={{ ...card, padding: 14, gap: 8, alignItems: 'center', textAlign: 'center', borderColor: ps.length ? '#8B5CF6' : 'var(--df-border)' }}>
                <input defaultValue={m.nombre} onBlur={(e) => void renombrar(m, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} aria-label="Nombre de la mesa"
                  style={{ ...inp, textAlign: 'center', fontWeight: 800, fontSize: 15, border: '1px solid transparent', background: 'transparent' }} />
                <img src={m.qr} alt={`QR de ${m.nombre}`} style={{ width: 150, height: 150, borderRadius: 8, background: '#fff' }} />
                {ps.length > 0 ? (
                  <button onClick={irACocina} style={{ ...btnS, borderColor: '#8B5CF6', color: '#6D28D9' }}>🍽️ {ps.length} pedido(s) en curso</button>
                ) : <span style={{ ...ayuda, fontSize: 12 }}>Libre</span>}
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <a href={m.qr} download={`QR ${m.nombre}.png`} style={{ ...btnS, textDecoration: 'none', padding: '5px 9px' }} title="Descargar QR"><Icono nombre="descargar" tam={13} /></a>
                  <button onClick={() => imprimir([m])} style={{ ...btnS, padding: '5px 9px' }} title="Imprimir este QR"><Icono nombre="documento" tam={13} /></button>
                  <a href={`/api/restaurante/vista?mesa=${m.id}`} target="_blank" rel="noopener" style={{ ...btnS, textDecoration: 'none', padding: '5px 9px' }} title="Ver como el cliente"><Icono nombre="ver" tam={13} /></a>
                  <button onClick={() => void nuevoQr(m)} style={{ ...btnS, padding: '5px 9px' }} title="Cambiar el QR"><Icono nombre="actualizar" tam={13} /></button>
                  <button onClick={() => void borrar(m)} style={{ ...btnS, padding: '5px 9px', color: 'var(--df-danger-dark)' }} title="Borrar mesa"><Icono nombre="eliminar" tam={13} /></button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
