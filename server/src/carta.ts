/**
 * Carta del restaurante y «Restaurante en línea».
 *
 *  - Cada plato es un producto de la tienda con su categoría y sus opciones de restaurante:
 *    tamaños (cada uno con su precio), ingredientes que se pueden quitar (gratis), adicionales
 *    (con precio) y «agotado hoy».
 *  - El asistente lee la carta por categorías y el servidor calcula el precio de cada plato con el
 *    tamaño y los adicionales: así nadie cobra de más ni de menos.
 *  - La página pública (la misma dirección gratis y el mismo dominio de la Tienda en línea) muestra la
 *    carta con carrito; el pedido entra directo a DealFlow como «Recibido» y se paga al recibir.
 */
import { db, pj, uid, registrarLog, siguienteNumeroPedido } from './db.js';
import { trazar } from './trazabilidad.js';
import { cfgRestaurante, guardarCfgRestaurante, estadoHorario, valorDomicilio, esRestaurante, normalizarWeb, confirmarPedidoWeb, type WebCarta } from './restaurante.js';

for (const col of ["categoria TEXT NOT NULL DEFAULT ''", "rest TEXT NOT NULL DEFAULT '{}'"]) {
  try { db.exec(`ALTER TABLE products ADD COLUMN ${col}`); } catch { /* ya existe */ }
}

export interface Precio { nombre: string; precio: number }
export interface OpcionesPlato { tamanos: Precio[]; quitar: string[]; adicionales: Precio[]; agotado: boolean; destacado: boolean; fotoWeb: string; fotoDe: string }
export interface Plato { id: string; nombre: string; descripcion: string; precio: number; categoria: string; foto: string; fotoWeb: string; tamanos: Precio[]; quitar: string[]; adicionales: Precio[]; agotado: boolean; destacado: boolean }
type Fila = Record<string, unknown>;

export const SIN_CATEGORIA = 'Otros';
const txt = (v: unknown, max = 80) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const entero = (v: unknown) => Math.max(0, Math.round(Number(String(v ?? '').replace(/[^\d.-]/g, '')) || 0));
const pesos = (n: number) => '$' + Math.round(n).toLocaleString('es-CO');
export const normCarta = (s: string) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ ]/g, ' ').replace(/\s+/g, ' ').trim();
const precios = (v: unknown, max: number): Precio[] => (Array.isArray(v) ? v : []).map((x) => ({ nombre: txt((x as Precio)?.nombre, 50), precio: entero((x as Precio)?.precio) }))
  .filter((x) => x.nombre).filter((x, i, a) => a.findIndex((y) => normCarta(y.nombre) === normCarta(x.nombre)) === i).slice(0, max);

export function opcionesPlato(p: Fila): OpcionesPlato {
  const o = pj<Fila>(String(p.rest || '{}'), {}) || {};
  return {
    tamanos: precios(o.tamanos, 8),
    quitar: (Array.isArray(o.quitar) ? o.quitar : []).map((x) => txt(x, 40)).filter(Boolean).filter((x, i, a) => a.findIndex((y) => normCarta(y) === normCarta(x)) === i).slice(0, 20),
    adicionales: precios(o.adicionales, 20),
    agotado: o.agotado === true, destacado: o.destacado === true,
    fotoWeb: typeof o.fotoWeb === 'string' ? o.fotoWeb : '', fotoDe: typeof o.fotoDe === 'string' ? o.fotoDe : '',
  };
}
const primeraFoto = (p: Fila) => pj<string[]>(String(p.fotos_subidas || '[]'), []).find((f) => typeof f === 'string' && /^(\/api\/media\/|https?:|data:image)/.test(f)) || '';

export function aPlato(p: Fila): Plato {
  const o = opcionesPlato(p);
  return {
    id: String(p.id), nombre: String(p.nombre || ''), descripcion: String(p.descripcion || ''), precio: Number(p.precio) || 0,
    categoria: String(p.categoria || '') || SIN_CATEGORIA, foto: primeraFoto(p), fotoWeb: o.fotoWeb,
    tamanos: o.tamanos, quitar: o.quitar, adicionales: o.adicionales, agotado: o.agotado, destacado: o.destacado,
  };
}

/** Categorías en el orden que eligió el restaurante (más las que tengan platos y no estén en la lista). */
export function cartaDe(storeId: string): { categorias: string[]; platos: Plato[] } {
  const platos = (db.prepare("SELECT * FROM products WHERE store_id = ? ORDER BY created_at").all(storeId) as Fila[]).map(aPlato);
  const cfg = cfgRestaurante(storeId);
  const categorias = [...cfg.categorias];
  for (const p of platos) if (!categorias.some((c) => normCarta(c) === normCarta(p.categoria))) categorias.push(p.categoria);
  return { categorias, platos };
}

/** Crea o cambia un plato desde el panel. */
export async function guardarPlato(storeId: string, id: string | null, b: Fila): Promise<Plato | { error: string }> {
  const nombre = txt(b.nombre, 100);
  if (!nombre) return { error: 'Ponle nombre al plato.' };
  const tamanos = precios(b.tamanos, 8);
  if (tamanos.some((t) => !t.precio)) return { error: 'Cada tamaño necesita su precio.' };
  const adicionales = precios(b.adicionales, 20);
  const precio = tamanos.length ? Math.min(...tamanos.map((t) => t.precio)) : entero(b.precio);
  if (!precio) return { error: 'Ponle precio al plato (o a cada tamaño).' };
  const quitar = (Array.isArray(b.quitar) ? b.quitar : []).map((x) => txt(x, 40)).filter(Boolean).slice(0, 20);
  const categoria = txt(b.categoria, 40) || SIN_CATEGORIA;
  const descripcion = String(b.descripcion ?? '').trim().slice(0, 400);
  const foto = typeof b.foto === 'string' ? b.foto.trim() : '';
  const previo = id ? db.prepare('SELECT * FROM products WHERE id = ? AND store_id = ?').get(id, storeId) as Fila | undefined : undefined;
  if (id && !previo) return { error: 'Plato no encontrado.' };
  if (db.prepare('SELECT 1 FROM products WHERE store_id = ? AND lower(nombre) = lower(?) AND id != ?').get(storeId, nombre, id || '')) return { error: `Ya tienes un plato que se llama «${nombre}».` };
  const antes = previo ? opcionesPlato(previo) : null;
  // La foto del panel es privada (la usa el asistente); la carta en línea usa una copia pública.
  let fotoWeb = antes?.fotoWeb || '';
  let fotoDe = antes?.fotoDe || '';
  if (!foto) { fotoWeb = ''; fotoDe = ''; } else if (foto !== fotoDe) {
    fotoWeb = (await import('./landings.js')).hacerPublica(storeId, foto);
    fotoDe = foto;
  }
  const rest = JSON.stringify({ tamanos, quitar, adicionales, agotado: b.agotado === true, destacado: b.destacado === true, fotoWeb, fotoDe });
  const fotos = JSON.stringify(foto ? [foto] : []);
  const pid = id || uid();
  if (previo) {
    db.prepare('UPDATE products SET nombre = ?, precio = ?, descripcion = ?, categoria = ?, rest = ?, fotos_subidas = ? WHERE id = ?').run(nombre, precio, descripcion, categoria, rest, fotos, pid);
  } else {
    db.prepare("INSERT INTO products (id, store_id, nombre, precio, descripcion, categoria, rest, fotos_subidas, tipo) VALUES (?,?,?,?,?,?,?,?, 'producto')").run(pid, storeId, nombre, precio, descripcion, categoria, rest, fotos);
    db.prepare("INSERT INTO variants (id, product_id, label, stock, fotos) VALUES (?,?, 'Única', 0, 0)").run(uid(), pid);
  }
  if (!cfgRestaurante(storeId).categorias.some((c) => normCarta(c) === normCarta(categoria))) guardarCfgRestaurante(storeId, { categorias: [...cfgRestaurante(storeId).categorias, categoria] });
  return aPlato(db.prepare('SELECT * FROM products WHERE id = ?').get(pid) as Fila);
}

/** Solo «agotado hoy» (botón rápido de la carta). */
export function marcarAgotado(storeId: string, id: string, agotado: boolean): boolean {
  const p = db.prepare('SELECT rest FROM products WHERE id = ? AND store_id = ?').get(id, storeId) as Fila | undefined;
  if (!p) return false;
  db.prepare('UPDATE products SET rest = ? WHERE id = ?').run(JSON.stringify({ ...pj<Fila>(String(p.rest || '{}'), {}), agotado }), id);
  return true;
}

/** Orden, nombre y borrado de categorías. Al renombrar se mueven sus platos; al borrar pasan a «Otros». */
export function guardarCategorias(storeId: string, b: Fila): string[] {
  let cats = (Array.isArray(b.categorias) ? b.categorias : cfgRestaurante(storeId).categorias).map((c) => txt(c, 40)).filter(Boolean);
  const ren = b.renombrar as { de?: string; a?: string } | undefined;
  if (ren?.de && txt(ren.a, 40)) {
    const a = txt(ren.a, 40);
    db.prepare('UPDATE products SET categoria = ? WHERE store_id = ? AND categoria = ?').run(a, storeId, ren.de);
    cats = cats.map((c) => (c === ren.de ? a : c));
  }
  if (typeof b.borrar === 'string' && b.borrar) {
    db.prepare('UPDATE products SET categoria = ? WHERE store_id = ? AND categoria = ?').run(SIN_CATEGORIA, storeId, b.borrar);
    cats = cats.filter((c) => c !== b.borrar);
  }
  cats = cats.filter((c, i, a) => a.findIndex((x) => normCarta(x) === normCarta(c)) === i).slice(0, 40);
  return guardarCfgRestaurante(storeId, { categorias: cats }).categorias;
}

// ── El plato que pide el cliente: precio con tamaño y adicionales ─────────────
export type ResultadoPrecio = { ok: true; precio: number; nombre: string } | { ok: false; motivo: 'agotado' | 'tamano' | 'tamano_no_existe'; texto: string };

/** Precio de un plato con lo que escribió el asistente: «Pizza Hawaiana (Mediana, + Extra queso, sin cebolla)». */
export function precioDesdeTexto(p: Fila, completo: string): ResultadoPrecio {
  const o = opcionesPlato(p);
  const nombre = String(p.nombre);
  if (o.agotado) return { ok: false, motivo: 'agotado', texto: `Hoy se nos acabó ${nombre} 😔 ¿Te ofrezco otra cosa de la carta?` };
  const detalle = completo.includes('(') ? completo.slice(completo.indexOf('(')) : '';
  const d = ` ${normCarta(detalle)} `;
  const negado = (n: string) => new RegExp(`\\bsin\\s+(?:\\w+\\s+){0,2}${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(d);
  let base = Number(p.precio) || 0;
  if (o.tamanos.length) {
    const t = o.tamanos.find((x) => d.includes(` ${normCarta(x.nombre)} `));
    if (!t && o.tamanos.length > 1) {
      return { ok: false, motivo: 'tamano', texto: `¿De qué tamaño quieres ${nombre}? ${o.tamanos.map((x) => `${x.nombre} ${pesos(x.precio)}`).join(' · ')}` };
    }
    base = (t || o.tamanos[0]).precio;
  }
  const extras = o.adicionales.filter((a) => { const n = normCarta(a.nombre); return d.includes(` ${n} `) && !negado(n); });
  return { ok: true, precio: base + extras.reduce((s, a) => s + a.precio, 0), nombre: `${nombre}${detalle ? ' ' + detalle.trim() : ''}` };
}

/** Plato pedido desde la carta en línea (todo viene elegido en botones, nada se adivina). */
function precioDesdeWeb(p: Fila, it: Fila): ResultadoPrecio {
  const o = opcionesPlato(p);
  const nombre = String(p.nombre);
  if (o.agotado) return { ok: false, motivo: 'agotado', texto: `${nombre} se agotó hace un momento. Quítalo del pedido para continuar.` };
  let base = Number(p.precio) || 0;
  const partes: string[] = [];
  if (o.tamanos.length) {
    const t = o.tamanos.find((x) => x.nombre === txt(it.tamano, 50));
    if (!t) return { ok: false, motivo: 'tamano_no_existe', texto: `Elige el tamaño de ${nombre}.` };
    base = t.precio; partes.push(t.nombre);
  }
  const pedidos = (Array.isArray(it.adicionales) ? it.adicionales : []).map((x) => txt(x, 50));
  const extras = o.adicionales.filter((a) => pedidos.includes(a.nombre));
  for (const a of extras) partes.push(`+ ${a.nombre}`);
  const quitar = (Array.isArray(it.quitar) ? it.quitar : []).map((x) => txt(x, 40)).filter((x) => o.quitar.includes(x));
  for (const q of quitar) partes.push(`sin ${q}`);
  const nota = txt(it.nota, 120).replace(/[()]/g, ' ');
  if (nota) partes.push(nota);
  return { ok: true, precio: base + extras.reduce((s, a) => s + a.precio, 0), nombre: `${nombre}${partes.length ? ` (${partes.join(', ')})` : ''}` };
}

/** La carta como la lee el asistente: por categorías, con tamaños, adicionales, lo que se quita y lo agotado. */
export function cartaParaBot(storeId: string): string {
  const { categorias, platos } = cartaDe(storeId);
  const l: string[] = [];
  for (const c of categorias) {
    const ps = platos.filter((p) => normCarta(p.categoria) === normCarta(c));
    if (!ps.length) continue;
    l.push(`CATEGORÍA: ${c}`);
    for (const p of ps) {
      if (p.agotado) { l.push(`- ${p.nombre}: AGOTADO HOY. No lo ofrezcas ni lo registres; si lo piden, ofrece otro de «${c}».`); continue; }
      const precio = p.tamanos.length ? `según el tamaño: ${p.tamanos.map((t) => `${t.nombre} ${pesos(t.precio)}`).join(', ')} (pregunta el tamaño si no lo dijo)` : pesos(p.precio);
      const extra = [p.descripcion && `  Descripción: ${p.descripcion}`,
        p.quitar.length && `  Se le puede quitar (gratis): ${p.quitar.join(', ')}.`,
        p.adicionales.length && `  Adicionales (se suman al precio): ${p.adicionales.map((a) => `${a.nombre} +${pesos(a.precio)}`).join(', ')}.`].filter(Boolean).join('\n');
      l.push(`- ${p.nombre}: ${precio}.${p.foto ? ' 📷' : ''}${extra ? '\n' + extra : ''}`);
    }
  }
  return l.join('\n');
}

// ── Pedido desde la carta en línea ─────────────────────────────────────────
function itemsDeWeb(storeId: string, b: Fila): { items: { qty: number; nombre: string; precio: number; productId: string }[] } | { error: string } {
  const filas = (Array.isArray(b.items) ? b.items : []).slice(0, 40) as Fila[];
  if (!filas.length) return { error: 'Tu pedido está vacío.' };
  const items: { qty: number; nombre: string; precio: number; productId: string }[] = [];
  for (const it of filas) {
    const p = db.prepare('SELECT * FROM products WHERE id = ? AND store_id = ?').get(txt(it.id, 60), storeId) as Fila | undefined;
    if (!p) return { error: 'Un plato de tu pedido ya no está en la carta. Revisa tu pedido.' };
    const r = precioDesdeWeb(p, it);
    if (!r.ok) return { error: r.texto };
    items.push({ qty: Math.max(1, Math.min(50, Math.round(Number(it.qty)) || 1)), nombre: r.nombre, precio: r.precio, productId: String(p.id) });
  }
  return { items };
}

async function pedidoMesa(storeId: string, mesa: { id: string; nombre: string }, b: Fila, ip: string, lista: number[]): Promise<{ ok: true; numero: number; whatsapp: string } | { error: string }> {
  const r = itemsDeWeb(storeId, b);
  if ('error' in r) return r;
  const total = r.items.reduce((s, it) => s + it.qty * it.precio, 0);
  const nombre = txt(b.nombre, 60) || mesa.nombre;
  const notas = String(b.notas ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  // Doble toque: misma mesa y mismo total en 5 minutos → el mismo pedido.
  const ya = db.prepare(`SELECT numero FROM orders WHERE store_id = ? AND entrega = 'mesa' AND barrio = ? AND total = ? AND estado != 'Cancelado' AND created_at > datetime('now','-5 minutes') ORDER BY created_at DESC LIMIT 1`).get(storeId, mesa.nombre, total) as { numero: number } | undefined;
  if (ya) return { ok: true, numero: ya.numero, whatsapp: '' };
  lista.push(Date.now()); intentos.set(ip, lista);
  const numero = siguienteNumeroPedido(storeId);
  const oid = uid();
  const nota = [`🍽️ ${mesa.nombre}`, notas ? `📝 ${notas}` : '', '📱 Pedido desde el QR de la mesa'].filter(Boolean).join(' | ');
  db.transaction(() => {
    db.prepare(`INSERT INTO orders (id, store_id, numero, cliente, ciudad, departamento, tel, direccion, estado, transportadora, total, envio, nota, origen, lead_id, confirmacion, barrio, pago, domicilio, entrega)
      VALUES (?,?,?,?,'','','','','Nuevo','',?,0,?,'web','','si',?,'En el local',0,'mesa')`).run(oid, storeId, numero, nombre, total, nota, mesa.nombre);
    for (const it of r.items) db.prepare('INSERT INTO order_items (id, order_id, qty, nombre, precio, product_id, variant_id) VALUES (?,?,?,?,?,?,?)').run(uid(), oid, it.qty, it.nombre, it.precio, it.productId, '');
  })();
  trazar(storeId, oid, { etapa: 'pedido', nivel: 'ok', titulo: `Pedido DF-${numero} de ${mesa.nombre} (QR de la mesa)`, detalle: nota, datos: { items: r.items, total } });
  registrarLog(storeId, 'info', 'pedido', `Pedido DF-${numero} llegó de ${mesa.nombre}.`);
  void import('./push.js').then((p) => p.enviarPush(storeId, 'pedidos', `${mesa.nombre}: pedido DF-${numero} 🍽️`, `${r.items.map((i) => `${i.qty}x ${i.nombre}`).join(', ').slice(0, 120)}`, { url: '/cocina' })).catch(() => {});
  return { ok: true, numero, whatsapp: '' };
}

const intentos = new Map<string, number[]>();
export async function pedidoWeb(storeId: string, b: Fila, ip: string): Promise<{ ok: true; numero: number; whatsapp: string; avisoWA?: boolean } | { error: string }> {
  const ahora = Date.now();
  const lista = (intentos.get(ip) || []).filter((t) => ahora - t < 10 * 60e3);
  if (lista.length >= 5) return { error: 'Recibimos varios pedidos seguidos desde tu conexión. Espera unos minutos e intenta de nuevo.' };
  const L = await import('./landings.js');
  if (!esRestaurante(storeId) || !L.tiendaEnLinea(storeId)) return { error: 'Este restaurante no está recibiendo pedidos en línea en este momento.' };
  const cfg = cfgRestaurante(storeId);
  const h = estadoHorario(storeId, cfg);
  if (!h.abierto) return { error: `Ahora estamos cerrados.${h.abre ? ` Abrimos ${h.abre}.` : ''}` };

  // Pedido desde la mesa (QR de la mesa): sin celular, dirección ni domicilio; se paga en el local.
  const mesa = cfg.mesas.find((m) => m.id === txt(b.mesa, 12));
  if (b.mesa && !mesa) return { error: 'Este código de mesa ya no existe. Pide ayuda al mesero.' };
  if (mesa) return pedidoMesa(storeId, mesa, b, ip, lista);
  const nombre = txt(b.nombre, 80);
  const tel = String(b.tel ?? '').replace(/\D/g, '').replace(/^57(?=3\d{9}$)/, '');
  const recoger = cfg.recoger && b.entrega === 'recoger';
  const direccion = recoger ? '' : txt(b.direccion, 160);
  let barrio = recoger ? '' : txt(b.barrio, 80);
  if (nombre.length < 3) return { error: 'Escribe tu nombre.' };
  if (!/^3\d{9}$/.test(tel)) return { error: 'Escribe un celular válido de 10 dígitos.' };
  if (!recoger && (direccion.length < 5 || !barrio)) return { error: 'Escribe la dirección y el barrio.' };

  const ri = itemsDeWeb(storeId, b);
  if ('error' in ri) return ri;
  const items = ri.items;
  let domicilio = 0;
  let porConfirmar = false;
  if (!recoger) {
    const v = valorDomicilio(cfg, barrio);
    if (v.valor === null) {
      if (cfg.zonas.length || cfg.otrosBarrios !== null) return { error: `Por ahora no hacemos domicilios a «${barrio}».${cfg.recoger ? ' Puedes elegir recoger en el local.' : ''}` };
      porConfirmar = true; // el restaurante no ha puesto valores: se confirma por WhatsApp
    } else {
      domicilio = v.valor;
      if (v.zona) barrio = v.zona;
    }
  }
  const subtotal = items.reduce((s, it) => s + it.qty * it.precio, 0);
  if (!recoger && cfg.pedidoMinimo && subtotal < cfg.pedidoMinimo) return { error: `El pedido mínimo para domicilio es de ${pesos(cfg.pedidoMinimo)}. Te faltan ${pesos(cfg.pedidoMinimo - subtotal)}.` };
  const total = subtotal + domicilio;
  const pago = cfg.pagos.find((x) => x === txt(b.pago, 40)) || cfg.pagos[0] || 'Efectivo';
  const pagaCon = /efectivo/i.test(pago) ? entero(b.pagaCon) : 0;
  const notas = String(b.notas ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const waTienda = (L.configTienda(storeId).whatsapp || String((db.prepare('SELECT numero FROM whatsapp WHERE store_id = ?').get(storeId) as { numero: string } | undefined)?.numero || '')).replace(/\D/g, '');

  // Doble toque o recarga: mismo celular y mismo total en 15 minutos → el mismo pedido.
  const ya = db.prepare(`SELECT numero FROM orders WHERE store_id = ? AND origen = 'web' AND estado != 'Cancelado' AND REPLACE(REPLACE(tel,' ',''),'+','') LIKE ? AND total = ? AND created_at > datetime('now','-15 minutes') ORDER BY created_at DESC LIMIT 1`)
    .get(storeId, `%${tel}`, total) as { numero: number } | undefined;
  if (ya) return { ok: true, numero: ya.numero, whatsapp: waTienda };
  lista.push(ahora); intentos.set(ip, lista);

  // Si ya escribió por WhatsApp, el pedido queda ligado a su chat (ahí le llegan los avisos).
  const lead = db.prepare(`SELECT id FROM leads WHERE store_id = ? AND REPLACE(REPLACE(REPLACE(tel,' ',''),'+',''),'-','') LIKE ? ORDER BY created_at DESC LIMIT 1`).get(storeId, `%${tel}`) as { id: string } | undefined;
  const nota = [recoger ? '🏠 Recoge en el local' : `🛵 Domicilio${barrio ? ` · ${barrio}` : ''} · ${porConfirmar ? 'valor por confirmar' : domicilio ? pesos(domicilio) : 'gratis'}`,
    `💵 ${pago}${pagaCon > total ? ` (paga con ${pesos(pagaCon)} → cambio ${pesos(pagaCon - total)})` : ''}`, notas ? `📝 ${notas}` : '', '🌐 Pedido desde la carta en línea'].filter(Boolean).join(' | ');
  const numero = siguienteNumeroPedido(storeId);
  const oid = uid();
  db.transaction(() => {
    db.prepare(`INSERT INTO orders (id, store_id, numero, cliente, ciudad, departamento, tel, direccion, estado, transportadora, total, envio, nota, origen, lead_id, confirmacion, barrio, pago, domicilio, entrega)
      VALUES (?,?,?,?,?,?,?,?,'Nuevo','',?,0,?,'web',?,'si',?,?,?,?)`)
      .run(oid, storeId, numero, nombre, cfg.ciudad, cfg.departamento, tel, direccion, total, nota, lead?.id || '', barrio, pago, domicilio, recoger ? 'recoger' : 'domicilio');
    for (const it of items) db.prepare('INSERT INTO order_items (id, order_id, qty, nombre, precio, product_id, variant_id) VALUES (?,?,?,?,?,?,?)').run(uid(), oid, it.qty, it.nombre, it.precio, it.productId, '');
  })();
  trazar(storeId, oid, { etapa: 'pedido', nivel: 'ok', titulo: `Pedido DF-${numero} recibido desde la carta en línea`, detalle: nota, datos: { cliente: nombre, tel, direccion, barrio, items, total } });
  registrarLog(storeId, 'info', 'pedido', `Pedido DF-${numero} llegó de la carta en línea (${nombre}).`);
  void import('./push.js').then((p) => p.enviarPush(storeId, 'pedidos', `Nuevo pedido en línea DF-${numero} 🍽️`, `${nombre} · ${pesos(total)} · ${recoger ? 'recoge en el local' : barrio}`, { url: '/pedidos' })).catch(() => {});
  // El bot le manda la confirmación por WhatsApp (plantilla: el cliente quizá nunca nos ha escrito).
  // Se espera un momento para decirle en la pantalla si le llegó; si tarda, sigue sola.
  const conf = confirmarPedidoWeb(storeId, oid).catch(() => ({ enviado: false, detalle: '' }));
  const avisoWA = await Promise.race([conf.then((c) => c.enviado), new Promise<boolean>((r) => setTimeout(() => r(true), 6000))]);
  return { ok: true, numero, whatsapp: waTienda, avisoWA };
}

// ── La página pública de la carta ─────────────────────────────────────────
const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const DIAS_TXT: Record<string, string> = { lun: 'Lunes', mar: 'Martes', mie: 'Miércoles', jue: 'Jueves', vie: 'Viernes', sab: 'Sábado', dom: 'Domingo' };
const a12 = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h >= 12 ? 'p. m.' : 'a. m.'}`; };

/** Tipografía y esquinas de cada estilo de la carta. */
const ESTILOS: Record<WebCarta['estilo'], { fuentes: string; titulo: string; cuerpo: string; radio: number }> = {
  moderno: { fuentes: 'family=Plus+Jakarta+Sans:wght@400;500;600;700;800', titulo: "'Plus Jakarta Sans'", cuerpo: "'Plus Jakarta Sans'", radio: 16 },
  elegante: { fuentes: 'family=Playfair+Display:wght@600;700;800&family=Inter:wght@400;500;600;700', titulo: "'Playfair Display'", cuerpo: "'Inter'", radio: 6 },
  divertido: { fuentes: 'family=Fredoka:wght@400;500;600;700', titulo: "'Fredoka'", cuerpo: "'Fredoka'", radio: 22 },
};
/** Enlace a una red social a partir del usuario o del enlace que escribió el restaurante. */
const enlaceRed = (red: 'instagram' | 'facebook' | 'tiktok', v: string) => {
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v;
  return red === 'instagram' ? `https://instagram.com/${encodeURIComponent(v)}` : red === 'facebook' ? `https://facebook.com/${encodeURIComponent(v)}` : `https://www.tiktok.com/@${encodeURIComponent(v)}`;
};

export async function paginaCarta(storeId: string, opts: { origen?: string; vistaPrevia?: boolean; mesa?: string; enPanel?: boolean; cambios?: { tienda?: Record<string, unknown>; web?: Record<string, unknown> } } = {}): Promise<string> {
  const L = await import('./landings.js');
  const guardada = L.configTienda(storeId);
  const t = opts.cambios?.tienda ? L.limpiarConfigTienda({ ...guardada, ...opts.cambios.tienda }, guardada.nombre) : guardada;
  const cfg = cfgRestaurante(storeId);
  const w = opts.cambios?.web ? normalizarWeb({ ...cfg.web, ...opts.cambios.web, qr: cfg.web.qr }) : cfg.web;
  const h = estadoHorario(storeId, cfg);
  const { categorias, platos } = cartaDe(storeId);
  const visibles = categorias.map((c) => ({ nombre: c, platos: platos.filter((p) => normCarta(p.categoria) === normCarta(c)) })).filter((c) => c.platos.length);
  const wa = (t.whatsapp || String((db.prepare('SELECT numero FROM whatsapp WHERE store_id = ?').get(storeId) as { numero: string } | undefined)?.numero || '')).replace(/\D/g, '');
  const datos = {
    tienda: storeId, nombre: t.nombre, abierto: h.abierto, abre: h.abre, tiempo: cfg.tiempo, recoger: cfg.recoger, pagos: cfg.pagos, minimo: cfg.pedidoMinimo,
    zonas: cfg.zonas, otros: cfg.otrosBarrios, vista: !!opts.vistaPrevia, vistaLista: w.vista === 'lista', recomendados: w.recomendados,
    mesa: cfg.mesas.find((m) => m.id === opts.mesa) || null,
    categorias: visibles.map((c) => ({ nombre: c.nombre, platos: c.platos.map((p) => ({ id: p.id, nombre: p.nombre, descripcion: p.descripcion, precio: p.precio, foto: p.fotoWeb, tamanos: p.tamanos, quitar: p.quitar, adicionales: p.adicionales, agotado: p.agotado, destacado: p.destacado })) })),
  };
  const oscuro = w.tema === 'oscuro';
  const est = ESTILOS[w.estilo];
  const acento = t.colorBoton || '#E8590C';
  const titulo = t.seoTitulo || `${t.nombre} · Pide a domicilio`;
  const desc = t.seoDescripcion || t.descripcion || `Mira la carta de ${t.nombre} y pide a domicilio. Pagas al recibir.`;
  const img = t.seoImagen || t.banner || t.logo || '';
  const horario = cfg.usarHorario ? Object.entries(cfg.horario).map(([d, x]) => `<li><span>${DIAS_TXT[d]}</span><b>${x.abierto ? `${a12(x.abre)} – ${a12(x.cierra)}` : 'Cerrado'}</b></li>`).join('') : '';
  const redes = ([['instagram', 'Instagram', '📸'], ['facebook', 'Facebook', '👍'], ['tiktok', 'TikTok', '🎵']] as const)
    .map(([k, n, e]) => (w[k] ? `<a class="red" href="${esc(enlaceRed(k, w[k]))}" target="_blank" rel="noopener">${e} ${n}</a>` : '')).join('');
  const mapa = w.direccion ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([w.direccion, cfg.ciudad].filter(Boolean).join(', '))}` : '';
  const hayInfo = !!(w.sobre || w.direccion || horario || redes || wa);
  const anuncio = t.anuncios[0] && t.anuncios[0] !== 'ENVÍO GRATIS' && t.anuncios[0] !== 'PAGO CONTRA ENTREGA' ? t.anuncios[0] : '';
  const mesa = cfg.mesas.find((x) => x.id === opts.mesa);
  const json = JSON.stringify(datos).replace(/</g, '\\u003c');
  const altoPortada = w.portada === 'compacta' ? 150 : 250;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(titulo)}</title><meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(titulo)}"><meta property="og:description" content="${esc(desc)}">${img ? `<meta property="og:image" content="${esc((opts.origen || '') + img)}">` : ''}
${t.favicon || t.logo ? `<link rel="icon" href="${esc(t.favicon || t.logo)}">` : ''}<meta name="theme-color" content="${esc(acento)}">
${opts.vistaPrevia ? '<meta name="robots" content="noindex">' : ''}
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?${est.fuentes}&display=swap">
<style>
:root{--ac:${acento};--ac2:color-mix(in srgb,var(--ac) 62%,#000);--act:color-mix(in srgb,var(--ac) 13%,var(--sf));--bg:${oscuro ? '#0d0d10' : '#f7f6f3'};--sf:${oscuro ? '#18181c' : '#ffffff'};--sf2:${oscuro ? '#23232a' : '#f1efea'};--tx:${oscuro ? '#f4f4f5' : '#18181b'};--mu:${oscuro ? '#a1a1aa' : '#6b6b73'};--bd:${oscuro ? '#2c2c33' : '#e9e6df'};--r:${est.radio}px;--rs:${Math.max(4, est.radio - 6)}px;--ft:${est.titulo},system-ui,sans-serif;--fb:${est.cuerpo},system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:70px}body{margin:0;font-family:var(--fb);background:var(--bg);color:var(--tx);-webkit-font-smoothing:antialiased}
button,input,select,textarea{font:inherit;color:inherit}button{cursor:pointer}a{color:inherit}
h1,h2,h3{font-family:var(--ft)}
.vp{background:#7c3aed;color:#fff;text-align:center;font-size:13px;font-weight:600;padding:7px 10px}
.hero{position:relative;min-height:${altoPortada}px;display:flex;align-items:flex-end;color:#fff;overflow:hidden;background:linear-gradient(135deg,var(--ac),var(--ac2))}
.hero .fondo{position:absolute;inset:0;background:center/cover no-repeat}.hero::before{content:"";position:absolute;inset:0;background-image:radial-gradient(rgba(255,255,255,.16) 1.2px,transparent 1.4px);background-size:18px 18px;opacity:${t.banner ? 0 : 1}}
.hero::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,${t.banner ? '.05' : '0'}) 20%,rgba(0,0,0,${t.banner ? '.68' : '.22'}))}
.hero .in{position:relative;z-index:1;width:100%;max-width:980px;margin:0 auto;padding:22px 18px 20px;display:flex;gap:16px;align-items:flex-end}
.logo{width:${w.portada === 'compacta' ? 64 : 84}px;height:${w.portada === 'compacta' ? 64 : 84}px;border-radius:calc(var(--r) + 4px);object-fit:cover;flex-shrink:0;background:#fff;border:3px solid #fff;box-shadow:0 10px 30px -10px rgba(0,0,0,.5);display:grid;place-items:center;font-weight:800;font-size:32px;color:var(--ac);font-family:var(--ft)}
h1{font-size:${w.portada === 'compacta' ? 24 : 30}px;line-height:1.1;margin:0 0 5px;letter-spacing:-.015em;text-shadow:0 2px 14px rgba(0,0,0,.35)}
.hero p{margin:0;font-size:14.5px;line-height:1.45;opacity:.95;max-width:560px;text-shadow:0 1px 8px rgba(0,0,0,.35)}
.info{max-width:980px;margin:0 auto;padding:12px 18px 0;display:flex;gap:7px;overflow-x:auto;scrollbar-width:none}.info::-webkit-scrollbar{display:none}
.chip{white-space:nowrap;font-size:12.5px;font-weight:700;border-radius:999px;padding:6px 12px;background:var(--sf);border:1px solid var(--bd);color:var(--tx)}
.chip.ab{background:#dcfce7;border-color:#bbf7d0;color:#166534}.chip.ce{background:#fee2e2;border-color:#fecaca;color:#991b1b}
.aviso{max-width:980px;margin:10px auto 0;padding:0 18px}.aviso div{border-radius:var(--rs);padding:11px 14px;font-size:14px;font-weight:600;background:var(--act);border:1px solid color-mix(in srgb,var(--ac) 30%,transparent)}
.aviso.ce div{background:#fef3c7;border-color:#fde68a;color:#92400e}
.buscar{max-width:980px;margin:14px auto 0;padding:0 18px}.buscar label{display:flex;align-items:center;gap:9px;background:var(--sf);border:1px solid var(--bd);border-radius:999px;padding:0 16px;box-shadow:0 6px 18px -14px rgba(0,0,0,.4)}
.buscar input{border:0;background:none;outline:none;padding:13px 0;font-size:15px;flex:1;min-width:0}
.sec{max-width:980px;margin:0 auto;padding:0 18px}
.rec h2,.cat h2{font-size:21px;margin:26px 0 12px;letter-spacing:-.01em}
.carr{display:flex;align-items:flex-start;gap:12px;overflow-x:auto;padding:2px 2px 8px;scroll-snap-type:x mandatory;scrollbar-width:none}.carr::-webkit-scrollbar{display:none}
.rc{flex:0 0 168px;scroll-snap-align:start;text-align:left;background:var(--sf);border:1px solid var(--bd);border-radius:var(--r);overflow:hidden;padding:0;box-shadow:0 10px 24px -18px rgba(0,0,0,.5)}
.rc .ft{width:100%;aspect-ratio:4/3;object-fit:cover;display:block}.rc .ph{display:grid;height:auto;border-radius:0;font-size:46px}.rc div.t{padding:10px 11px 12px}.rc b{display:block;font-size:14px;line-height:1.25;margin-bottom:4px}
nav{position:sticky;top:0;z-index:5;background:color-mix(in srgb,var(--bg) 90%,transparent);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);border-bottom:1px solid var(--bd);margin-top:16px}
nav div{max-width:980px;margin:0 auto;display:flex;gap:7px;overflow-x:auto;padding:10px 18px;scrollbar-width:none}nav div::-webkit-scrollbar{display:none}
nav a{white-space:nowrap;text-decoration:none;color:var(--tx);font-weight:700;font-size:13.5px;padding:8px 14px;border-radius:999px;background:var(--sf);border:1px solid var(--bd);transition:background .15s}nav a.on{background:var(--ac);border-color:var(--ac);color:#fff}
main{padding-bottom:30px}
.lista{display:grid;gap:10px}.grilla{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}@media(min-width:760px){.grilla{grid-template-columns:repeat(3,minmax(0,1fr))}.lista{grid-template-columns:repeat(2,minmax(0,1fr))}}
.plato{position:relative;width:100%;text-align:left;display:flex;gap:12px;background:var(--sf);border:1px solid var(--bd);border-radius:var(--r);padding:12px;transition:transform .12s,box-shadow .15s}
.plato:hover{box-shadow:0 14px 30px -20px rgba(0,0,0,.5)}.plato:active{transform:scale(.985)}.plato[disabled]{opacity:.55;cursor:default}
.plato .i{flex:1;min-width:0;display:flex;flex-direction:column}.plato b{display:block;font-size:15.5px;line-height:1.25;margin-bottom:4px;font-family:var(--ft)}
.plato p{margin:0 0 8px;color:var(--mu);font-size:13px;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.precio{font-weight:800;font-size:15px;margin-top:auto}.dest{display:inline-block;align-self:flex-start;font-size:10.5px;font-weight:800;color:var(--ac);background:var(--act);border-radius:999px;padding:2px 8px;text-transform:uppercase;letter-spacing:.04em;margin-bottom:5px}.ago{font-size:12px;font-weight:800;color:#dc2626;margin-top:auto}
.foto{position:relative;width:104px;height:104px;flex-shrink:0}.foto img,.ph{width:100%;height:100%;border-radius:var(--rs);object-fit:cover;display:block}
.ph{display:grid;place-items:center;font-size:40px;background:linear-gradient(135deg,var(--act),color-mix(in srgb,var(--ac) 26%,var(--sf)))}
.mas{position:absolute;right:-6px;bottom:-6px;width:32px;height:32px;border-radius:50%;background:var(--ac);color:#fff;display:grid;place-items:center;font-size:21px;font-weight:700;box-shadow:0 6px 14px -4px rgba(0,0,0,.45);border:2px solid var(--sf)}
.grilla .plato{flex-direction:column-reverse;padding:0;gap:0;overflow:hidden}.grilla .foto{width:100%;height:auto;aspect-ratio:4/3}.grilla .foto img,.grilla .ph{border-radius:0}.grilla .ph{font-size:52px}
.grilla .mas{right:10px;bottom:-14px}.grilla .plato .i{padding:14px 12px 12px}
.vacio{text-align:center;color:var(--mu);padding:40px 0}
.barra{position:fixed;left:0;right:0;bottom:0;padding:12px 16px calc(12px + env(safe-area-inset-bottom));z-index:8;pointer-events:none}
.barra button{pointer-events:auto;max-width:620px;margin:0 auto;width:100%;display:flex;align-items:center;gap:10px;background:var(--ac);color:#fff;border:0;border-radius:calc(var(--r) + 2px);padding:15px 18px;font-weight:800;font-size:15.5px;box-shadow:0 16px 34px -12px rgba(0,0,0,.55);animation:sube .25s ease}
@keyframes sube{from{transform:translateY(20px);opacity:0}}
.barra .n{background:rgba(255,255,255,.25);border-radius:8px;padding:2px 9px}
.wf{position:fixed;right:16px;bottom:calc(86px + env(safe-area-inset-bottom));z-index:7;width:54px;height:54px;border-radius:50%;background:#25d366;display:grid;place-items:center;box-shadow:0 12px 26px -8px rgba(0,0,0,.45)}
.wf svg{width:28px;height:28px;fill:#fff}
.velo{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:20;display:none;align-items:flex-end;justify-content:center}.velo.on{display:flex}
.hoja{background:var(--sf);width:100%;max-width:560px;max-height:92vh;overflow:auto;border-radius:22px 22px 0 0;padding:0 0 calc(16px + env(safe-area-inset-bottom));animation:sube .22s ease}
@media(min-width:700px){.velo{align-items:center}.hoja{border-radius:22px}}
.hoja .ft{width:100%;max-height:280px;object-fit:cover;display:block}.hoja .phg{height:150px;font-size:70px;border-radius:0}.hc{padding:18px}
.x{position:sticky;top:0;float:right;margin:10px 10px 0 0;width:36px;height:36px;border-radius:50%;border:0;background:rgba(0,0,0,.55);color:#fff;font-size:19px;line-height:36px;z-index:2}
.sub{color:var(--mu);font-size:14px;line-height:1.5;margin:0}
.grupo{margin-top:18px}.grupo h3{font-size:15px;margin:0 0 8px;display:flex;justify-content:space-between;align-items:center}.grupo h3 small{color:var(--mu);font-weight:600;font-size:12px;font-family:var(--fb)}
.op{display:flex;align-items:center;gap:10px;padding:12px;border:1px solid var(--bd);border-radius:var(--rs);margin-bottom:7px;font-size:14.5px}.op:has(input:checked){border-color:var(--ac);background:var(--act)}.op input{accent-color:var(--ac);width:18px;height:18px}.op span{flex:1}.op em{font-style:normal;color:var(--mu);font-weight:600}
textarea,input[type=text],input[type=tel],input[type=number],select{width:100%;border:1px solid var(--bd);background:var(--bg);border-radius:var(--rs);padding:12px;font-size:15px}
textarea{resize:vertical;min-height:60px}label.t{display:block;font-size:13px;font-weight:700;margin:12px 0 5px}
.pie{display:flex;gap:10px;align-items:center;margin-top:18px}.cant{display:flex;align-items:center;border:1px solid var(--bd);border-radius:var(--rs)}.cant button{width:44px;height:48px;border:0;background:none;font-size:20px;font-weight:700}.cant b{min-width:26px;text-align:center}
.bt{flex:1;border:0;border-radius:var(--rs);background:var(--ac);color:#fff;font-weight:800;font-size:15.5px;padding:15px}.bt[disabled]{opacity:.5}
.li{display:flex;gap:10px;padding:12px 0;border-bottom:1px solid var(--bd);font-size:14px}.li .q{font-weight:800;color:var(--ac)}.li .d{flex:1}.li small{display:block;color:var(--mu)}.li button{border:0;background:none;color:var(--mu);font-size:13px;text-decoration:underline}
.tot{display:flex;justify-content:space-between;font-size:14px;padding:5px 0}.tot.g{font-size:17px;font-weight:800;border-top:1px solid var(--bd);margin-top:6px;padding-top:10px}
.seg{display:flex;gap:6px}.seg button{flex:1;border:1px solid var(--bd);background:var(--bg);border-radius:var(--rs);padding:11px;font-weight:700;font-size:14px}.seg button.on{border-color:var(--ac);background:var(--act);color:var(--tx)}
.err{background:#fee2e2;color:#991b1b;border-radius:10px;padding:10px 12px;font-size:14px;margin-top:12px;display:none}
.ok{text-align:center;padding:30px 18px}.ok .e{font-size:58px}.ok h2{margin:8px 0}.waok{margin-top:16px;background:#e9fbf0;border:1px solid #b6efcb;color:#14532d;border-radius:var(--rs);padding:14px 16px;font-size:14.5px;line-height:1.5}.wa{display:inline-flex;align-items:center;gap:8px;background:#25d366;color:#fff;text-decoration:none;font-weight:800;border-radius:var(--rs);padding:14px 18px;margin-top:14px}
.local{max-width:980px;margin:34px auto 0;padding:0 18px}.local .caja{background:var(--sf);border:1px solid var(--bd);border-radius:var(--r);padding:20px;display:grid;gap:18px}
@media(min-width:760px){.local .caja{grid-template-columns:1.2fr 1fr}}
.local h2{font-size:20px;margin:0 0 8px}.local h3{font-size:15px;margin:0 0 8px}.local p{margin:0;color:var(--mu);font-size:14px;line-height:1.55;white-space:pre-line}
.local ul{list-style:none;margin:0;padding:0}.local li{display:flex;justify-content:space-between;gap:10px;font-size:13.5px;padding:4px 0;color:var(--mu)}.local li b{color:var(--tx);font-weight:600}
.btl{display:inline-flex;align-items:center;gap:7px;margin-top:10px;text-decoration:none;font-weight:700;font-size:13.5px;border:1px solid var(--bd);border-radius:999px;padding:8px 14px;background:var(--bg)}
.redes{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.red{text-decoration:none;font-weight:700;font-size:13px;border-radius:999px;padding:8px 13px;background:var(--act);color:var(--tx)}
footer{text-align:center;color:var(--mu);font-size:12px;padding:26px 16px 120px}
</style>${t.pixelMeta ? `<script>!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${esc(t.pixelMeta)}');fbq('track','PageView');</script>` : ''}
</head><body>
${opts.vistaPrevia && !opts.enPanel ? '<div class="vp">Vista previa: así ven tu carta tus clientes</div>' : ''}
<header class="hero">${t.banner ? `<div class="fondo" style="background-image:url('${esc(t.banner)}')"></div>` : ''}<div class="in">
${t.logo ? `<img class="logo" src="${esc(t.logo)}" alt="">` : `<div class="logo">${esc((t.nombre || 'R').slice(0, 1).toUpperCase())}</div>`}
<div style="min-width:0"><h1>${esc(t.nombre)}</h1>${t.descripcion ? `<p>${esc(t.descripcion)}</p>` : ''}</div></div></header>
<div class="info"><span class="chip ${h.abierto ? 'ab' : 'ce'}">${h.abierto ? '● Abierto ahora' : '● Cerrado'}</span>${mesa ? '' : `<span class="chip">🛵 ${esc(cfg.tiempo)}</span>`}${!mesa && cfg.recoger ? '<span class="chip">🏠 Para recoger</span>' : ''}${!mesa && cfg.pedidoMinimo ? `<span class="chip">Mínimo ${esc(pesos(cfg.pedidoMinimo))}</span>` : ''}${cfg.pagos.length ? `<span class="chip">💵 ${esc(cfg.pagos.slice(0, 3).join(' · '))}</span>` : ''}</div>
${h.abierto ? '' : `<div class="aviso ce"><div>🕐 Ahora estamos cerrados.${h.abre ? ` Abrimos ${esc(h.abre)}.` : ''} Puedes mirar la carta.</div></div>`}
${mesa ? `<div class="aviso"><div>🍽️ Estás en <b>${esc(mesa.nombre)}</b>. Pide aquí y tu pedido va directo a la cocina.</div></div>` : ''}
${anuncio ? `<div class="aviso"><div>📣 ${esc(anuncio)}</div></div>` : ''}
${w.buscador && platos.length > 5 ? '<div class="buscar"><label>🔍<input type="search" id="buscar" placeholder="¿Qué se te antoja hoy?" autocomplete="off" aria-label="Buscar en la carta"></label></div>' : ''}
<div class="sec rec" id="rec"></div>
<nav aria-label="Categorías" id="nav"><div>${visibles.map((c, i) => `<a href="#c${i}" data-c="c${i}">${esc(c.nombre)}</a>`).join('')}</div></nav>
<main class="sec" id="carta"></main>
${hayInfo ? `<section class="local"><div class="caja"><div>
<h2>${esc(t.nombre)}</h2>${w.sobre ? `<p>${esc(w.sobre)}</p>` : ''}
${w.direccion ? `<p style="margin-top:10px;color:var(--tx)">📍 ${esc(w.direccion)}${cfg.ciudad ? `, ${esc(cfg.ciudad)}` : ''}</p><a class="btl" href="${esc(mapa)}" target="_blank" rel="noopener">🗺️ Cómo llegar</a>` : ''}
${wa ? ` <a class="btl" href="https://wa.me/${esc(wa)}" target="_blank" rel="noopener">💬 Escríbenos</a>` : ''}
${redes ? `<div class="redes">${redes}</div>` : ''}
</div>${horario ? `<div><h3>🕐 Horario</h3><ul>${horario}</ul></div>` : ''}</div></section>` : ''}
<footer>Pagas al recibir · Hecho con DealFlow</footer>
${w.whatsappFlotante && wa ? `<a class="wf" href="https://wa.me/${esc(wa)}" target="_blank" rel="noopener" aria-label="Escríbenos por WhatsApp"><svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4.1-.2 0-.3 0-.5l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.5.1-.7.3-.2.3-.9.9-.9 2.2s.9 2.5 1 2.7c.1.2 1.8 2.8 4.4 3.9 1.6.7 2.3.8 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3z"/></svg></a>` : ''}
<div class="barra" id="barra" hidden><button id="verPedido"><span class="n" id="bn">0</span><span style="flex:1;text-align:left">Ver mi pedido</span><span id="bt">$0</span></button></div>
<div class="velo" id="velo"><div class="hoja" id="hoja" role="dialog" aria-modal="true"></div></div>
<script type="application/json" id="datos">${json}</script>
<script>
(function(){
var D=JSON.parse(document.getElementById('datos').textContent);
var K='df-carta-'+D.tienda;var carro=[];try{carro=JSON.parse(localStorage.getItem(K)||'[]')}catch(e){}
var platos={};D.categorias.forEach(function(c){c.platos.forEach(function(p){p.cat=c.nombre;platos[p.id]=p})});
carro=carro.filter(function(it){var p=platos[it.id];return p&&!p.agotado});
function $(id){return document.getElementById(id)}
function e(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function $$(n){return '$'+Math.round(n).toLocaleString('es-CO')}
function sinTilde(s){return String(s||'').toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'')}
var EMO=[['hamburgues','🍔'],['perro','🌭'],['salchi','🌭'],['pizza','🍕'],['alita','🍗'],['pollo','🍗'],['costilla','🍖'],['churrasco','🥩'],['picada','🥩'],['carne','🥩'],['asad','🥩'],['sushi','🍣'],['taco','🌮'],['burrito','🌯'],['pasta','🍝'],['papa','🍟'],['aros','🧅'],['ensalada','🥗'],['sopa','🍲'],['caldo','🍲'],['arroz','🍛'],['pescado','🐟'],['marisco','🦐'],['desayuno','🍳'],['huevo','🍳'],['arepa','🫓'],['empanada','🥟'],['cafe','☕'],['cerveza','🍺'],['coctel','🍹'],['limonada','🍋'],['jugo','🧃'],['gaseosa','🥤'],['bebida','🥤'],['agua','💧'],['helado','🍨'],['brownie','🍫'],['torta','🍰'],['postre','🍰'],['waffle','🧇']];
function emoji(p){var t=sinTilde(p.nombre+' '+p.cat);for(var i=0;i<EMO.length;i++)if(t.indexOf(EMO[i][0])>=0)return EMO[i][1];return '🍽️'}
function guardar(){try{localStorage.setItem(K,JSON.stringify(carro))}catch(e){}pintarBarra()}
function precioLinea(it){var p=platos[it.id];if(!p)return 0;var b=p.precio;if(p.tamanos.length){var t=p.tamanos.filter(function(x){return x.nombre===it.tamano})[0];b=t?t.precio:p.tamanos[0].precio}
p.adicionales.forEach(function(a){if(it.adicionales.indexOf(a.nombre)>=0)b+=a.precio});return b}
function subtotal(){return carro.reduce(function(s,it){return s+precioLinea(it)*it.qty},0)}
function pintarBarra(){var n=carro.reduce(function(s,i){return s+i.qty},0);$('barra').hidden=!n;$('bn').textContent=n;$('bt').textContent=$$(subtotal())}
function precioTxt(p){return p.tamanos.length>1?'Desde '+$$(Math.min.apply(null,p.tamanos.map(function(t){return t.precio}))):$$(p.tamanos.length?p.tamanos[0].precio:p.precio)}
function fotoHtml(p,w){return p.foto?'<img loading="lazy" src="'+e(p.foto)+'?w='+w+'" alt="">':'<div class="ph" aria-hidden="true">'+emoji(p)+'</div>'}
function tarjeta(p){return '<button class="plato" data-id="'+p.id+'"'+(p.agotado?' disabled':'')+'><div class="i">'+(p.destacado?'<span class="dest">★ Recomendado</span>':'')+'<b>'+e(p.nombre)+'</b>'+(p.descripcion?'<p>'+e(p.descripcion)+'</p>':'')+(p.agotado?'<span class="ago">Agotado hoy</span>':'<span class="precio">'+precioTxt(p)+'</span>')+'</div><div class="foto">'+fotoHtml(p,D.vistaLista?240:480)+(p.agotado?'':'<span class="mas" aria-hidden="true">+</span>')+'</div></button>'}
var filtro='';
function pintarCarta(){var h='',hay=0;var q=sinTilde(filtro.trim());
if(!D.categorias.length)h='<div class="vacio">Pronto publicaremos nuestra carta.</div>';
D.categorias.forEach(function(c,i){var ps=c.platos.filter(function(p){return !q||sinTilde(p.nombre+' '+p.descripcion+' '+c.nombre).indexOf(q)>=0});if(!ps.length)return;hay++;
h+='<section class="cat"><h2 id="c'+i+'">'+e(c.nombre)+'</h2><div class="'+(D.vistaLista?'lista':'grilla')+'">'+ps.map(tarjeta).join('')+'</div></section>'});
if(q&&!hay)h='<div class="vacio">No encontramos «'+e(filtro.trim())+'» en la carta.</div>';
$('carta').innerHTML=h;enlazar($('carta'));
var rec=$('rec');var ds=[];D.categorias.forEach(function(c){c.platos.forEach(function(p){if(p.destacado&&!p.agotado)ds.push(p)})});
if(D.recomendados&&ds.length&&!q){rec.innerHTML='<h2>⭐ Recomendados</h2><div class="carr">'+ds.map(function(p){return '<button class="rc plato-r" data-id="'+p.id+'">'+(p.foto?'<img class="ft" loading="lazy" src="'+e(p.foto)+'?w=400" alt="">':'<div class="ph ft" aria-hidden="true">'+emoji(p)+'</div>')+'<div class="t"><b>'+e(p.nombre)+'</b><span class="precio">'+precioTxt(p)+'</span></div></button>'}).join('')+'</div>';enlazar(rec)}else rec.innerHTML='';
$('nav').style.display=q?'none':''}
function enlazar(el){Array.prototype.forEach.call(el.querySelectorAll('[data-id]'),function(b){b.onclick=function(){abrirPlato(b.getAttribute('data-id'))}})}
var bu=$('buscar');if(bu)bu.oninput=function(){filtro=bu.value;pintarCarta()};
function abrir(html){$('hoja').innerHTML='<button class="x" aria-label="Cerrar" id="cerrar">×</button>'+html;$('velo').classList.add('on');document.body.style.overflow='hidden';$('cerrar').onclick=cerrar}
function cerrar(){$('velo').classList.remove('on');document.body.style.overflow=''}
$('velo').onclick=function(ev){if(ev.target===$('velo'))cerrar()};
function abrirPlato(id){var p=platos[id];if(!p||p.agotado)return;var sel={id:id,qty:1,tamano:p.tamanos.length?p.tamanos[0].nombre:'',adicionales:[],quitar:[],nota:''};
var h=(p.foto?'<img class="ft" src="'+e(p.foto)+'?w=828" alt="">':'<div class="ph phg" aria-hidden="true">'+emoji(p)+'</div>')+'<div class="hc"><h2 style="margin:4px 0 6px">'+e(p.nombre)+'</h2>'+(p.descripcion?'<p class="sub">'+e(p.descripcion)+'</p>':'');
if(p.tamanos.length>1){h+='<div class="grupo"><h3>Tamaño <small>Elige uno</small></h3>';p.tamanos.forEach(function(t,i){h+='<label class="op"><input type="radio" name="tam" value="'+i+'"'+(i===0?' checked':'')+'><span>'+e(t.nombre)+'</span><em>'+$$(t.precio)+'</em></label>'});h+='</div>'}
if(p.adicionales.length){h+='<div class="grupo"><h3>Adicionales <small>Opcional</small></h3>';p.adicionales.forEach(function(a,i){h+='<label class="op"><input type="checkbox" name="adi" value="'+i+'"><span>'+e(a.nombre)+'</span><em>+'+$$(a.precio)+'</em></label>'});h+='</div>'}
if(p.quitar.length){h+='<div class="grupo"><h3>¿Le quitamos algo? <small>Opcional</small></h3>';p.quitar.forEach(function(q,i){h+='<label class="op"><input type="checkbox" name="qui" value="'+i+'"><span>Sin '+e(q)+'</span></label>'});h+='</div>'}
h+='<label class="t" for="nota">Indicaciones (opcional)</label><textarea id="nota" maxlength="120" placeholder="Ej: término medio, salsa aparte"></textarea>';
h+='<div class="pie"><div class="cant"><button id="menos" aria-label="Quitar uno">−</button><b id="q">1</b><button id="mas" aria-label="Agregar uno">+</button></div><button class="bt" id="agregar">Agregar</button></div></div>';
abrir(h);function act(){var t=document.querySelector('input[name=tam]:checked');if(t)sel.tamano=p.tamanos[+t.value].nombre;
sel.adicionales=[].map.call(document.querySelectorAll('input[name=adi]:checked'),function(x){return p.adicionales[+x.value].nombre});
sel.quitar=[].map.call(document.querySelectorAll('input[name=qui]:checked'),function(x){return p.quitar[+x.value]});
$('q').textContent=sel.qty;$('agregar').textContent='Agregar · '+$$(precioLinea(sel)*sel.qty)}
Array.prototype.forEach.call($('hoja').querySelectorAll('input'),function(i){i.onchange=act});
$('menos').onclick=function(){if(sel.qty>1){sel.qty--;act()}};$('mas').onclick=function(){if(sel.qty<50){sel.qty++;act()}};
$('agregar').onclick=function(){sel.nota=$('nota').value.trim();carro.push(sel);guardar();cerrar();if(window.fbq)fbq('track','AddToCart',{value:precioLinea(sel)*sel.qty,currency:'COP'})};act()}
function detalle(it){var p=platos[it.id];var d=[];if(p.tamanos.length>1)d.push(it.tamano);it.adicionales.forEach(function(a){d.push('+ '+a)});it.quitar.forEach(function(q){d.push('sin '+q)});if(it.nota)d.push(it.nota);return d.join(', ')}
var F={entrega:'domicilio',pago:D.pagos[0]||'Efectivo'};var KC='df-cliente-'+D.tienda,YA=null;try{YA=JSON.parse(localStorage.getItem(KC)||'null')}catch(e){}
if(YA&&typeof YA==='object'){['nombre','tel','barrio','direccion'].forEach(function(k){if(typeof YA[k]==='string')F[k]=YA[k]});if(YA.entrega==='recoger'&&D.recoger)F.entrega='recoger';if(D.pagos.indexOf(YA.pago)>=0)F.pago=YA.pago}
function recordar(){try{localStorage.setItem(KC,JSON.stringify({nombre:F.nombre,tel:F.tel,entrega:F.entrega,barrio:F.barrio||'',direccion:F.direccion||'',pago:F.pago}))}catch(e){}}
function domicilio(){if(F.entrega==='recoger')return 0;var b=(F.barrio||'');var z=D.zonas.filter(function(x){return x.barrio===b})[0];if(z)return z.valor;return D.otros==null?0:D.otros}
function verPedido(){if(!carro.length)return;var h='<div class="hc"><h2 style="margin:4px 0 10px">Tu pedido</h2>';
carro.forEach(function(it,i){var p=platos[it.id];h+='<div class="li"><span class="q">'+it.qty+'x</span><div class="d">'+e(p.nombre)+(detalle(it)?'<small>'+e(detalle(it))+'</small>':'')+'</div><div style="text-align:right">'+$$(precioLinea(it)*it.qty)+'<br><button data-i="'+i+'">Quitar</button></div></div>'});
var sub=subtotal();h+='<div style="margin-top:10px"><div class="tot"><span>Subtotal</span><b>'+$$(sub)+'</b></div></div>';
if(!D.abierto){h+='<div class="err" style="display:block">Ahora estamos cerrados'+(D.abre?'. Abrimos '+e(D.abre):'')+'. Puedes hacer tu pedido cuando abramos.</div></div>';abrir(h);enlazarQuitar();return}
if(D.vista)h+='<div class="err" style="display:block;background:#ede9fe;color:#5b21b6">Vista previa: puedes probar, pero el pedido no se envía.</div>';
h+='<button class="bt" id="seguir" style="width:100%;margin-top:14px">Continuar</button></div>';abrir(h);enlazarQuitar();$('seguir').onclick=D.mesa?datosMesa:datos}
function enviar(cuerpo,b,mal,listo){if(D.vista)return mal('Vista previa: el pedido no se envía.');b.disabled=true;var txt0=b.textContent;b.textContent='Enviando…';
fetch('/l/api/carta/'+D.tienda+'/pedido',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(cuerpo)}).then(function(r){return r.json()}).then(function(r){if(r.error){b.disabled=false;b.textContent=txt0;return mal(r.error)}listo(r)})
.catch(function(){b.disabled=false;b.textContent=txt0;mal('No pudimos enviar tu pedido. Revisa tu conexión e intenta de nuevo.')})}
function datosMesa(){var h='<div class="hc"><h2 style="margin:4px 0 4px">'+e(D.mesa.nombre)+'</h2><p class="sub">Tu pedido va directo a la cocina. Pagas en el local.</p>';
h+='<label class="t" for="fn">Tu nombre (opcional)</label><input type="text" id="fn" autocomplete="given-name" value="'+e(F.nombre||'')+'">';
h+='<label class="t" for="fo">Indicaciones (opcional)</label><textarea id="fo" maxlength="200" placeholder="Ej: traer todo al tiempo">'+e(F.notas||'')+'</textarea>';
h+='<div class="tot g" style="margin-top:14px"><span>Total</span><span>'+$$(subtotal())+'</span></div><div class="err" id="err"></div><button class="bt" id="enviar" style="width:100%;margin-top:14px">Enviar a la cocina</button></div>';abrir(h);
$('enviar').onclick=function(){F.nombre=$('fn').value.trim();F.notas=$('fo').value.trim();var er=$('err');er.style.display='none';
enviar({mesa:D.mesa.id,nombre:F.nombre,notas:F.notas,items:carro},$('enviar'),function(m){er.textContent=m;er.style.display='block'},function(r){carro=[];guardar();
abrir('<div class="ok"><div class="e">👨‍🍳</div><h2>¡Tu pedido va a la cocina!</h2><p class="sub">Pedido <b>DF-'+r.numero+'</b> · '+e(D.mesa.nombre)+'. Te lo llevamos a la mesa.</p><button class="bt" style="margin-top:16px;width:100%" id="otro">Pedir algo más</button></div>');$('otro').onclick=cerrar})}}
function enlazarQuitar(){Array.prototype.forEach.call($('hoja').querySelectorAll('button[data-i]'),function(b){b.onclick=function(){carro.splice(+b.getAttribute('data-i'),1);guardar();if(carro.length)verPedido();else cerrar()}})}
function datos(){var zonas=D.zonas.map(function(z){return '<option value="'+e(z.barrio)+'"'+(F.barrio===z.barrio?' selected':'')+'>'+e(z.barrio)+' · '+(z.valor?$$(z.valor):'gratis')+'</option>'}).join('');
var h='<div class="hc"><h2 style="margin:4px 0 4px">Tus datos</h2><p class="sub">Pagas al recibir.'+(YA&&YA.nombre?' Dejamos tus datos de la vez pasada: revisa que estén bien.':'')+'</p>';
if(D.recoger)h+='<label class="t">¿Cómo lo quieres?</label><div class="seg"><button data-en="domicilio" class="'+(F.entrega==='domicilio'?'on':'')+'">🛵 A domicilio</button><button data-en="recoger" class="'+(F.entrega==='recoger'?'on':'')+'">🏠 Recoger</button></div>';
h+='<label class="t" for="fn">Nombre</label><input type="text" id="fn" autocomplete="name" value="'+e(F.nombre||'')+'"><label class="t" for="ft">Celular</label><input type="tel" id="ft" inputmode="numeric" autocomplete="tel" placeholder="3001234567" value="'+e(F.tel||'')+'">';
if(F.entrega==='domicilio'){h+='<label class="t" for="fb">Barrio</label>';
if(D.zonas.length&&D.otros==null)h+='<select id="fb"><option value="">Elige tu barrio…</option>'+zonas+'</select>';
else if(D.zonas.length)h+='<input type="text" id="fb" list="lb" placeholder="Escribe tu barrio" value="'+e(F.barrio||'')+'"><datalist id="lb">'+zonas+'</datalist>';
else h+='<input type="text" id="fb" placeholder="Tu barrio" value="'+e(F.barrio||'')+'">';
h+='<label class="t" for="fd">Dirección</label><input type="text" id="fd" autocomplete="street-address" placeholder="Calle 45 # 30-12, apto 301" value="'+e(F.direccion||'')+'">'}
h+='<label class="t">¿Cómo pagas?</label><div class="seg" style="flex-wrap:wrap">'+D.pagos.map(function(p){return '<button data-pa="'+e(p)+'" class="'+(F.pago===p?'on':'')+'">'+e(p)+'</button>'}).join('')+'</div>';
if(/efectivo/i.test(F.pago))h+='<label class="t" for="fc">¿Con cuánto pagas? (para llevarte el cambio)</label><input type="number" id="fc" inputmode="numeric" placeholder="Ej: 50000" value="'+e(F.pagaCon||'')+'">';
h+='<label class="t" for="fo">Indicaciones (opcional)</label><textarea id="fo" maxlength="200" placeholder="Ej: casa de rejas negras, timbre dañado">'+e(F.notas||'')+'</textarea>';
h+='<div id="totales" style="margin-top:14px"></div><div class="err" id="err"></div><button class="bt" id="enviar" style="width:100%;margin-top:14px">Hacer pedido</button></div>';abrir(h);
function leer(){F.nombre=$('fn').value.trim();F.tel=$('ft').value.replace(/\\D/g,'');if($('fb'))F.barrio=$('fb').value.trim();if($('fd'))F.direccion=$('fd').value.trim();if($('fc'))F.pagaCon=$('fc').value;F.notas=$('fo').value.trim()}
function totales(){leer();var sub=subtotal(),dom=domicilio(),hay=F.entrega==='recoger'||D.zonas.some(function(z){return z.barrio===F.barrio})||D.otros!=null;
var t='<div class="tot"><span>Subtotal</span><b>'+$$(sub)+'</b></div>';if(F.entrega==='domicilio')t+='<div class="tot"><span>Domicilio</span><b>'+(!F.barrio?'Elige tu barrio':!hay&&D.zonas.length?'—':D.zonas.length||D.otros!=null?(dom?$$(dom):'Gratis'):'Por confirmar')+'</b></div>';
t+='<div class="tot g"><span>Total</span><span>'+$$(sub+dom)+'</span></div>';if(D.minimo&&F.entrega==='domicilio'&&sub<D.minimo)t+='<div class="err" style="display:block">El pedido mínimo para domicilio es de '+$$(D.minimo)+'.</div>';$('totales').innerHTML=t}
Array.prototype.forEach.call($('hoja').querySelectorAll('input,select,textarea'),function(i){i.oninput=totales;i.onchange=totales});
Array.prototype.forEach.call($('hoja').querySelectorAll('[data-en]'),function(b){b.onclick=function(){leer();F.entrega=b.getAttribute('data-en');datos()}});
Array.prototype.forEach.call($('hoja').querySelectorAll('[data-pa]'),function(b){b.onclick=function(){leer();F.pago=b.getAttribute('data-pa');datos()}});
totales();$('enviar').onclick=function(){leer();var er=$('err');er.style.display='none';
function mal(m){er.textContent=m;er.style.display='block'}
if(F.nombre.length<3)return mal('Escribe tu nombre.');if(!/^3\\d{9}$/.test(F.tel))return mal('Escribe un celular de 10 dígitos.');
if(F.entrega==='domicilio'&&(!F.barrio||(F.direccion||'').length<5))return mal('Escribe tu barrio y la dirección.');
if(D.vista)return mal('Vista previa: el pedido no se envía.');
var b=$('enviar');b.disabled=true;b.textContent='Enviando…';
fetch('/l/api/carta/'+D.tienda+'/pedido',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({nombre:F.nombre,tel:F.tel,entrega:F.entrega,barrio:F.barrio,direccion:F.direccion,pago:F.pago,pagaCon:F.pagaCon,notas:F.notas,items:carro})})
.then(function(r){return r.json()}).then(function(r){if(r.error){b.disabled=false;b.textContent='Hacer pedido';return mal(r.error)}
var total=subtotal()+domicilio();if(window.fbq)fbq('track','Purchase',{value:total,currency:'COP'});carro=[];guardar();recordar();
var msg='Hola 👋 Hice el pedido DF-'+r.numero+' desde la carta en línea.',cuando=F.entrega==='recoger'?'cuando esté listo':'cuando salga';
abrir('<div class="ok"><div class="e">🎉</div><h2>¡Pedido recibido!</h2><p class="sub">Tu número de pedido es <b>DF-'+r.numero+'</b>. '+(F.entrega==='recoger'?'Te avisamos cuando esté listo para recoger.':'Llega en '+e(D.tiempo)+'.')+'</p>'+(r.avisoWA?'<div class="waok">📲 <b>Te enviamos la confirmación a tu WhatsApp</b><br>al '+e(F.tel.replace(/(\\d{3})(\\d{3})(\\d{4})/,'$1 $2 $3'))+'. Por ahí te avisamos '+cuando+'.</div>':'<p class="sub" style="margin-top:12px">Guarda tu número de pedido.'+(r.whatsapp?' ¿Tienes una duda? <a href="https://wa.me/'+r.whatsapp+'?text='+encodeURIComponent(msg)+'" target="_blank" rel="noopener">Escríbenos por WhatsApp</a>.':'')+'</p>')+'</div>')})
.catch(function(){b.disabled=false;b.textContent='Hacer pedido';mal('No pudimos enviar tu pedido. Revisa tu conexión e intenta de nuevo.')})}}
$('verPedido').onclick=verPedido;
// Las categorías se desplazan con JS (en la vista previa del panel, un enlace #… abriría el panel dentro).
var enlaces=document.querySelectorAll('nav a');Array.prototype.forEach.call(enlaces,function(a){a.onclick=function(ev){ev.preventDefault();var d=$(a.getAttribute('data-c'));if(d)window.scrollTo({top:d.getBoundingClientRect().top+window.pageYOffset-64,behavior:'smooth'})}});
pintarCarta();pintarBarra();
if('IntersectionObserver' in window){var io=new IntersectionObserver(function(es){es.forEach(function(x){if(x.isIntersecting){Array.prototype.forEach.call(enlaces,function(a){var on=a.getAttribute('data-c')===x.target.id;a.classList.toggle('on',on);if(on&&a.scrollIntoView)a.parentNode.scrollTo({left:a.offsetLeft-20,behavior:'smooth'})})}})},{rootMargin:'-70px 0px -70% 0px'});Array.prototype.forEach.call(document.querySelectorAll('main h2'),function(h){io.observe(h)})}
})();
</script></body></html>`;
}
