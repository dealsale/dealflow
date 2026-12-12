/**
 * Ayudas para armar datos de prueba (tienda, chat, mensajes, pedido) en la base temporal.
 * `./entorno.js` va primero: deja lista la base vacía y apaga internet antes de abrir `db`.
 */
import './entorno.js';
import { rmSync } from 'node:fs';
import { db, uid, siguienteNumeroPedido } from '../src/db.js';
// Módulos que completan las tablas al cargarse (el servidor real los carga todos al arrancar).
import '../src/plantillas.js';
import '../src/cambiosPedido.js';
import '../src/shopifyPedidos.js';
import '../src/avisosEstado.js';
import '../src/versiones.js';
import '../src/contactos.js';
import '../src/despachos.js';

export { db, uid };

// Al terminar: se cierra la base y se borra la carpeta temporal.
process.on('exit', () => { try { db.close(); rmSync(process.env.DATA_DIR!, { recursive: true, force: true }); } catch { /* no estorba si queda */ } });

let serie = 0;
/** Un celular colombiano distinto en cada llamada (10 dígitos, empieza por 3). */
export const celular = (): string => `300${String(1000000 + ++serie)}`;

export function crearTienda(nombre = 'Tienda Prueba'): string {
  const id = uid();
  db.prepare('INSERT INTO stores (id, nombre, correo) VALUES (?,?,?)').run(id, nombre, `${id}@prueba.co`);
  return id;
}

/** Conecta la tienda a WhatsApp por la API oficial (contra el Meta de mentira). */
export function conectarWhatsapp(storeId: string): void {
  db.prepare("INSERT INTO whatsapp (store_id, waba_id, phone_number_id, access_token, numero, conectado, modo) VALUES (?,?,?,?,?,1,'cloud')")
    .run(storeId, 'waba-prueba', 'numero-prueba', 'token-de-prueba', '573000000000');
}

export interface Chat { id: string; tel: string; nombre: string }
/** Crea el chat de un cliente. `tel` son los 10 dígitos; en la base queda con el 57 como en producción. */
export function crearChat(storeId: string, d: { nombre?: string; tel?: string } = {}): Chat {
  const id = uid();
  const tel = `57${d.tel || celular()}`;
  const nombre = d.nombre ?? 'Laura Gómez';
  db.prepare("INSERT INTO leads (id, store_id, nombre, tel, wa_id, canal) VALUES (?,?,?,?,?,'whatsapp')").run(id, storeId, nombre, tel, tel);
  return { id, tel, nombre };
}

/** Guarda un mensaje en el chat. `haceHoras` lo pone en el pasado (para probar la ventana de 24 h). */
export function mensaje(leadId: string, de: 'cliente' | 'bot' | 'vendedor', texto: string, haceHoras = 0): void {
  db.prepare(`INSERT INTO messages (id, lead_id, de, texto, created_at) VALUES (?,?,?,?, datetime('now', ?))`)
    .run(uid(), leadId, de, texto, `-${Math.round(haceHoras * 60)} minutes`);
}

export function crearProducto(storeId: string, nombre: string, precio: number): string {
  const id = uid();
  db.prepare('INSERT INTO products (id, store_id, nombre, precio) VALUES (?,?,?,?)').run(id, storeId, nombre, precio);
  return id;
}

/** Crea un pedido directo en la base (para probar lo que pasa DESPUÉS de tomarlo). */
export function crearOrden(storeId: string, d: { leadId?: string; tel?: string; guia?: string; cliente?: string; estado?: string; transportadora?: string } = {}): string {
  const id = uid();
  db.prepare('INSERT INTO orders (id, store_id, numero, cliente, ciudad, tel, direccion, estado, total, departamento, lead_id, guia, transportadora) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, storeId, siguienteNumeroPedido(storeId), d.cliente || 'Laura Gómez', 'Medellín', d.tel || '', 'Calle 10 # 20-30', d.estado || 'Guía generada', 100000, 'Antioquia', d.leadId || '', d.guia || '', d.transportadora || 'Servientrega');
  return id;
}

/** Deja una plantilla de DealFlow como aprobada por Meta para la tienda. */
export function aprobarPlantilla(storeId: string, nombre: string, cuerpo = 'Hola {{1}}, tu pedido {{3}} de {{2}} va con {{4}}. Guía: {{5}}'): void {
  let t = db.prepare('SELECT id FROM meta_templates WHERE nombre = ?').get(nombre) as { id: string } | undefined;
  if (!t) {
    t = { id: uid() };
    db.prepare("INSERT INTO meta_templates (id, nombre, categoria, idioma, cuerpo) VALUES (?,?,'UTILITY','es',?)")
      .run(t.id, nombre, cuerpo);
  }
  db.prepare("INSERT OR REPLACE INTO meta_template_pub (template_id, store_id, estado, updated_at) VALUES (?,?,'aprobada', datetime('now'))").run(t.id, storeId);
}

export const pedidosDe = (storeId: string) => db.prepare('SELECT * FROM orders WHERE store_id = ? ORDER BY numero').all(storeId) as Record<string, any>[];
export const itemsDe = (orderId: string) => db.prepare('SELECT qty, nombre, precio FROM order_items WHERE order_id = ?').all(orderId) as { qty: number; nombre: string; precio: number }[];
export const fila = <T = Record<string, any>>(sql: string, ...p: unknown[]) => db.prepare(sql).get(...p) as T | undefined;
