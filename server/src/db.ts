import Database from 'better-sqlite3';
import { estadoLogistico } from './estadosPedido.js';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export const DATA_DIR = process.env.DATA_DIR || './data';
mkdirSync(DATA_DIR, { recursive: true });

export const db = new Database(path.join(DATA_DIR, 'dealflow.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
// Rendimiento: con WAL, synchronous=NORMAL es seguro (no corrompe) y evita un fsync por cada
// escritura (en el disco de red de Railway cada fsync bloqueaba el hilo decenas de ms).
db.pragma('synchronous = NORMAL');
db.pragma('busy_timeout = 5000');
db.pragma('cache_size = -65536'); // 64 MB de caché de páginas
db.pragma('temp_store = MEMORY');
db.pragma('journal_size_limit = 67108864'); // el WAL no crece sin límite (64 MB tras cada checkpoint)

db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  correo TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL DEFAULT 'Inicio',
  activa INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  nombre TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'VENDEDOR',
  store_id TEXT REFERENCES stores(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  precio INTEGER NOT NULL,
  color TEXT NOT NULL DEFAULT '#E0E7FF',
  txt TEXT NOT NULL DEFAULT '#4338CA',
  reglas TEXT NOT NULL DEFAULT '[]',
  fotos TEXT NOT NULL DEFAULT '[]',
  fotos_subidas TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS variants (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  stock INTEGER NOT NULL DEFAULT 0,
  fotos INTEGER NOT NULL DEFAULT 0,
  fotos_subidas TEXT NOT NULL DEFAULT '[]',
  orden INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS promos (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL DEFAULT 'Promoción',
  titulo TEXT NOT NULL,
  descripcion TEXT NOT NULL,
  vigencia TEXT NOT NULL DEFAULT 'Sin fecha de vencimiento',
  activa INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  numero INTEGER NOT NULL,
  cliente TEXT NOT NULL,
  ciudad TEXT NOT NULL DEFAULT '',
  tel TEXT NOT NULL DEFAULT '',
  direccion TEXT NOT NULL DEFAULT '',
  estado TEXT NOT NULL DEFAULT 'Nuevo',
  transportadora TEXT NOT NULL DEFAULT 'Dropi',
  guia TEXT,
  envio INTEGER NOT NULL DEFAULT 0,
  nota TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  qty INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  precio INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  tel TEXT NOT NULL,
  etapa TEXT NOT NULL DEFAULT 'Explorando',
  asignado TEXT NOT NULL DEFAULT 'Asistente (bot)',
  wa_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  de TEXT NOT NULL,
  texto TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS assistants (
  store_id TEXT PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
  instrucciones TEXT NOT NULL DEFAULT '',
  reglas TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS whatsapp (
  store_id TEXT PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
  waba_id TEXT NOT NULL DEFAULT '',
  phone_number_id TEXT NOT NULL DEFAULT '',
  access_token TEXT NOT NULL DEFAULT '',
  numero TEXT NOT NULL DEFAULT '',
  conectado INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL UNIQUE,
  precio INTEGER NOT NULL,
  features TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS templates_content (
  template_id TEXT PRIMARY KEY,
  source_store_id TEXT,
  instrucciones TEXT NOT NULL DEFAULT '',
  reglas TEXT NOT NULL DEFAULT '[]',
  productos TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS installed_templates (
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  template_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (store_id, template_id)
);
-- Biblioteca de productos del administrador: productos ya armados (con reglas,
-- fotos, estructura) que cada tienda puede importar. Unos gratis, otros de pago
-- único. El snapshot guarda el producto completo (misma forma que templates).
CREATE TABLE IF NOT EXISTS library_products (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  precio INTEGER NOT NULL DEFAULT 0,
  gratis INTEGER NOT NULL DEFAULT 1,
  precio_importacion INTEGER NOT NULL DEFAULT 0,
  activo INTEGER NOT NULL DEFAULT 1,
  source_store_id TEXT NOT NULL DEFAULT '',
  snapshot TEXT NOT NULL DEFAULT '{}',
  orden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Qué producto de la biblioteca ha adquirido/importado cada tienda (para no
-- volver a cobrar un producto de pago que ya se compró).
CREATE TABLE IF NOT EXISTS library_imports (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  library_product_id TEXT NOT NULL,
  product_id TEXT NOT NULL DEFAULT '',
  pagado INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (store_id, library_product_id)
);
CREATE TABLE IF NOT EXISTS sent_presentations (
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  PRIMARY KEY (lead_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_orders_store ON orders(store_id);
CREATE INDEX IF NOT EXISTS idx_leads_wa ON leads(store_id, wa_id);
CREATE INDEX IF NOT EXISTS idx_products_store ON products(store_id);
CREATE INDEX IF NOT EXISTS idx_leads_store ON leads(store_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_phone ON whatsapp(phone_number_id);
`);

// Migraciones suaves: agregar columnas nuevas sin romper bases existentes.
// Devuelve true solo si la columna se acaba de crear (útil para backfills únicos).
function addColumn(table: string, colDef: string): boolean {
  const col = colDef.split(' ')[0];
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (cols.some((c) => c.name === col)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${colDef}`);
  return true;
}
addColumn('whatsapp', "modo TEXT NOT NULL DEFAULT 'cloud'");
addColumn('whatsapp', "pin TEXT NOT NULL DEFAULT ''"); // PIN de 2 pasos del número (Embedded Signup)
addColumn('products', "descripcion TEXT NOT NULL DEFAULT ''");
addColumn('products', "caracteristicas TEXT NOT NULL DEFAULT ''");
addColumn('products', "mensaje_inicial TEXT NOT NULL DEFAULT ''");
addColumn('products', "faqs TEXT NOT NULL DEFAULT '[]'");
addColumn('products', "testimonios TEXT NOT NULL DEFAULT '[]'");
addColumn('products', "modos_uso TEXT NOT NULL DEFAULT ''");
addColumn('products', "videos TEXT NOT NULL DEFAULT '[]'");
addColumn('products', "mensaje_bloques TEXT NOT NULL DEFAULT '[]'");
addColumn('products', "bundles TEXT NOT NULL DEFAULT '[]'");
addColumn('products', 'precio_promo INTEGER NOT NULL DEFAULT 0'); // precio por unidad en promoción (0 = sin promo)
addColumn('products', "opciones TEXT NOT NULL DEFAULT '[]'"); // [{nombre:'Color',valores:[{valor:'Negro',foto:'...'}]}]
addColumn('products', "contenido_paquete TEXT NOT NULL DEFAULT ''");
addColumn('products', "disparador TEXT NOT NULL DEFAULT ''");
addColumn('products', 'mensaje_inicial_activo INTEGER NOT NULL DEFAULT 1');
addColumn('products', "mensajes_iniciales TEXT NOT NULL DEFAULT ''"); // JSON [{id,nombre,activo,bloques}] (varios mensajes, ver mensajesIniciales.ts)
addColumn('orders', 'total INTEGER NOT NULL DEFAULT 0');
addColumn('orders', "departamento TEXT NOT NULL DEFAULT ''");
addColumn('orders', "woo_id TEXT NOT NULL DEFAULT ''"); // id del pedido en WooCommerce (puente a Effi/Dropi)
addColumn('orders', "despacho_proveedor TEXT NOT NULL DEFAULT ''"); // dropi | effi: a cuál WooCommerce se envió el pedido
addColumn('orders', 'guia_avisada INTEGER NOT NULL DEFAULT 0'); // 1 = ya le avisamos la guía al cliente por WhatsApp
addColumn('orders', "estado_woo TEXT NOT NULL DEFAULT ''");
addColumn('orders', "historial_ts TEXT NOT NULL DEFAULT ''"); // última consulta del rastreo de la guía (effiExtras)
addColumn('orders', "cobertura TEXT NOT NULL DEFAULT ''"); // cobertura de la ciudad al crear el pedido (JSON)
addColumn('orders', "effi_devolucion TEXT NOT NULL DEFAULT ''"); // devolución de venta registrada en Effi // último estado leído del WooCommerce del proveedor (diagnóstico)
addColumn('orders', "dropi_order_id TEXT NOT NULL DEFAULT ''"); // id de la orden en Dropi (despacho por API directa)
addColumn('orders', "guia_url TEXT NOT NULL DEFAULT ''"); // PDF de la guía (Dropi API)
addColumn('orders', "lead_id TEXT NOT NULL DEFAULT ''"); // chat del que salió el pedido (para avisarle aunque el contacto sea otro número)
addColumn('orders', "guia_img TEXT NOT NULL DEFAULT ''"); // imagen (PNG) de la guía para enviarla por WhatsApp
addColumn('orders', "effi_remision TEXT NOT NULL DEFAULT ''"); // remisión de venta creada en Effi por API (ej. PPAL-270)
addColumn('orders', "effi_doc TEXT NOT NULL DEFAULT ''"); // JSON {sucursal, id, prefijo, tercero} de esa remisión
addColumn('orders', "effi_guia TEXT NOT NULL DEFAULT ''"); // JSON {sucursal, id, id_transaccion} de la guía creada en Effi
addColumn('assistants', "ia_proveedor TEXT NOT NULL DEFAULT ''"); // deepseek | openai | grok ('' = el del servidor)
// Nombre propio del asistente (ej: "Sky"). Si está vacío, se usa el nombre de la tienda.
addColumn('assistants', "nombre TEXT NOT NULL DEFAULT ''");
// Seguimiento automático: si el cliente no responde, el bot le vuelve a escribir
// (recordatorios a los 5/15/30 min, dentro de la ventana de 24h de Meta). 0 = apagado.
addColumn('assistants', 'seguimiento INTEGER NOT NULL DEFAULT 0');
// Nivel de recordatorio ya enviado a un lead (0=ninguno, 1=5min, 2=15min, 3=30min).
// Se reinicia a 0 cuando el cliente vuelve a escribir.
addColumn('leads', 'seguimiento_nivel INTEGER NOT NULL DEFAULT 0');
// Interruptor del seguimiento automático por tienda (mensajes de remarketing).
// Anti-baneo: viene APAGADO por defecto (0 = apagado). La tienda lo enciende a
// propósito desde la sección Asistente (1 = encendido). El viejo seguimiento_off
// queda obsoleto; manda seguimiento_on.
addColumn('assistants', 'seguimiento_off INTEGER NOT NULL DEFAULT 0');
addColumn('assistants', 'seguimiento_on INTEGER NOT NULL DEFAULT 0');
// Estilo/tono del asistente (JSON): { trato:'tu'|'usted', emojis:bool, largo:'corto'|'detallado' }.
addColumn('assistants', "estilo TEXT NOT NULL DEFAULT ''");
addColumn('assistants', 'sky_clave_propia INTEGER NOT NULL DEFAULT 0'); // SKY (soporte) usa la clave DeepSeek de la tienda
addColumn('assistants', 'sky_claude INTEGER NOT NULL DEFAULT 1'); // SKY usa el Claude de la tienda si lo conectó (encendido por defecto)
db.exec(`CREATE TABLE IF NOT EXISTS store_integrations (
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,
  config TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (store_id, tipo)
)`);
// Suscripción de cada tienda a DealFlow (la pagan las tiendas por usar la plataforma).
// Modelo: valor INICIAL una sola vez (activa la cuenta) + RENTA mensual recurrente.
addColumn('stores', "plan_estado TEXT NOT NULL DEFAULT 'prueba'"); // sin_plan | activa | vencida
addColumn('stores', 'plan_vence TEXT'); // fecha ISO del próximo cobro de la renta
addColumn('plans', 'mensual INTEGER NOT NULL DEFAULT 0'); // renta mensual (precio = valor inicial una vez)
addColumn('stores', 'marketing_ia INTEGER NOT NULL DEFAULT 0'); // Marketing IA (estudio + campañas): en demo, lo enciende el equipo DealFlow por tienda
const nuevaColInicial = addColumn('stores', 'inicial_pagado INTEGER NOT NULL DEFAULT 0'); // 1 = ya pagó el valor inicial

// Plan único de DealFlow: instalación (valor inicial, una sola vez) + mensualidad.
export const PLAN_UNICO = 'DealFlow';
export const PLAN_INSTALACION = 1000000;
export const PLAN_MENSUAL = 250000;
const PLAN_FEATURES = [
  'Configuración completa del agente IA',
  'WhatsApp Business, Instagram y Facebook Messenger',
  'Respuestas automáticas inteligentes, 24/7',
  'Entrenamiento inicial del bot',
  'Integración con Dropi, Effi y Shopify',
  '30 días de soporte incluido',
];

// Planes editables en Admin → Planes: instalación (precio, una vez), mensualidad, si incluyen
// la Tienda en línea, si se muestran a las tiendas nuevas y su orden.
addColumn('plans', 'incluye_tienda INTEGER NOT NULL DEFAULT 0');
addColumn('plans', 'visible INTEGER NOT NULL DEFAULT 1');
addColumn('plans', 'orden INTEGER NOT NULL DEFAULT 0');

// En cada arranque: si no hay ningún plan, crea "DealFlow" con los valores por defecto. Antes
// esto REESCRIBÍA los precios y borraba los demás planes en cada arranque (por eso no se podían
// editar); ahora lo que el equipo cambie en Admin → Planes se respeta.
export function ensurePlanesCanonicos(): void {
  const hay = (db.prepare('SELECT COUNT(*) n FROM plans').get() as { n: number }).n > 0;
  if (!hay) db.prepare('INSERT INTO plans (id, nombre, precio, mensual, features) VALUES (?,?,?,?,?)').run(crypto.randomUUID(), PLAN_UNICO, PLAN_INSTALACION, PLAN_MENSUAL, JSON.stringify(PLAN_FEATURES));
  // Tiendas con un plan que ya no existe: al primero (para que su renta no quede en $0).
  const primero = (db.prepare('SELECT nombre FROM plans ORDER BY orden, precio LIMIT 1').get() as { nombre: string } | undefined)?.nombre;
  if (primero) db.prepare('UPDATE stores SET plan = ? WHERE plan NOT IN (SELECT nombre FROM plans)').run(primero);
}

// ── Planes por tipo de negocio ─────────────────────────────────────────
// Cada plan es para tiendas online o para restaurantes. El restaurante tiene su propio plan
// (decisión del dueño, 2026-12-05): la misma instalación, mensualidad de $300.000 y la carta en
// línea con QR incluida (no se paga aparte).
addColumn('plans', "tipo TEXT NOT NULL DEFAULT 'ecommerce'");
export const PLAN_RESTAURANTE = 'DealFlow Restaurante';
export const PLAN_RESTAURANTE_MENSUAL = 300000;
const FEATURES_RESTAURANTE = [
  'Asistente IA que toma pedidos a domicilio por WhatsApp, Instagram y Messenger',
  'Carta en línea con carrito, dirección gratis o dominio propio',
  'QR para cada mesa y QR de la carta',
  'Pantalla de cocina y pedidos en tiempo real',
  'Barrios con valor de domicilio, horario y medios de pago',
  '30 días de soporte incluido',
];
export type TipoPlan = 'ecommerce' | 'restaurante';
export const tipoPlanDe = (tipoNegocio: unknown): TipoPlan => (String(tipoNegocio || '') === 'restaurante' ? 'restaurante' : 'ecommerce');
/** Tipo de negocio de una tienda (tienda online o restaurante). */
export function tipoDeTienda(storeId: string): TipoPlan {
  try { return tipoPlanDe((db.prepare('SELECT tipo_negocio FROM stores WHERE id = ?').get(storeId) as { tipo_negocio?: string } | undefined)?.tipo_negocio); } catch { return 'ecommerce'; }
}
/** Tipo de un plan por su nombre ('' si no existe). */
export function tipoDePlan(nombre: string): TipoPlan | '' {
  const p = db.prepare('SELECT tipo FROM plans WHERE nombre = ?').get(nombre) as { tipo: string } | undefined;
  return p ? tipoPlanDe(p.tipo) : '';
}
/** El plan que le toca por defecto a un tipo de negocio (el primero visible de ese tipo). */
export function planPorTipo(tipo: TipoPlan): string {
  return (db.prepare("SELECT nombre FROM plans WHERE COALESCE(tipo,'ecommerce') = ? ORDER BY COALESCE(visible,1) DESC, orden, precio LIMIT 1").get(tipo) as { nombre: string } | undefined)?.nombre || '';
}
/** Crea el plan de restaurante si no existe y deja a cada tienda en un plan de su tipo. */
export function asegurarPlanesPorTipo(): void {
  try { db.exec("ALTER TABLE stores ADD COLUMN tipo_negocio TEXT NOT NULL DEFAULT ''"); } catch { /* ya existe */ }
  if (!db.prepare("SELECT 1 FROM plans WHERE tipo = 'restaurante'").get()) {
    const base = db.prepare("SELECT precio FROM plans WHERE nombre = ?").get(PLAN_UNICO) as { precio: number } | undefined;
    const orden = (db.prepare('SELECT COALESCE(MAX(orden),0)+1 n FROM plans').get() as { n: number }).n;
    const nombre = db.prepare('SELECT 1 FROM plans WHERE nombre = ?').get(PLAN_RESTAURANTE) ? `${PLAN_RESTAURANTE} (nuevo)` : PLAN_RESTAURANTE;
    db.prepare("INSERT INTO plans (id, nombre, precio, mensual, incluye_tienda, visible, orden, features, tipo) VALUES (?,?,?,?,1,1,?,?,'restaurante')")
      .run(crypto.randomUUID(), nombre, base?.precio || PLAN_INSTALACION, PLAN_RESTAURANTE_MENSUAL, orden, JSON.stringify(FEATURES_RESTAURANTE));
  }
  // Los restaurantes que ya existían pasan al plan de restaurante (y una tienda online nunca queda
  // en un plan de restaurante). Pagan la mensualidad nueva desde su próxima renovación.
  for (const t of ['restaurante', 'ecommerce'] as const) {
    const plan = planPorTipo(t);
    if (!plan) continue;
    db.prepare(`UPDATE stores SET plan = ? WHERE (CASE WHEN tipo_negocio = 'restaurante' THEN 'restaurante' ELSE 'ecommerce' END) = ?
      AND plan NOT IN (SELECT nombre FROM plans WHERE COALESCE(tipo,'ecommerce') = ?)`).run(plan, t, t);
  }
}
if (nuevaColInicial) {
  const hayTiendas = (db.prepare('SELECT COUNT(*) AS n FROM stores').get() as { n: number }).n > 0;
  if (hayTiendas) {
    // Migración única al activar el modelo de valor inicial + renta:
    // las tiendas que ya existían siguen con acceso (se consideran "al día").
    db.exec('UPDATE stores SET inicial_pagado = 1 WHERE COALESCE(inicial_pagado,0) = 0');
    ensurePlanesCanonicos();
  }
}
db.exec(`CREATE TABLE IF NOT EXISTS pagos (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  plan TEXT NOT NULL DEFAULT '',
  monto INTEGER NOT NULL DEFAULT 0,
  referencia TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendiente',
  gateway TEXT NOT NULL DEFAULT 'wompi',
  transaccion TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_pagos_ref ON pagos(referencia)');
addColumn('pagos', "tipo TEXT NOT NULL DEFAULT 'renta'"); // inicial | renta
addColumn('pagos', "cupon TEXT NOT NULL DEFAULT ''"); // código de cupón usado en este pago (si hubo)
// Cupones de descuento que crea el admin de DealFlow para el pago de los planes
// (aplican a la instalación y a la renta). 100% = gratis (activa sin cobrar).
db.exec(`CREATE TABLE IF NOT EXISTS cupones (
  id TEXT PRIMARY KEY,
  codigo TEXT NOT NULL UNIQUE,
  descuento INTEGER NOT NULL DEFAULT 0,
  activo INTEGER NOT NULL DEFAULT 1,
  vence TEXT,
  max_usos INTEGER,
  usos INTEGER NOT NULL DEFAULT 0,
  nota TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
// Cupón de precio fijo: si monto_fijo no es NULL, el pago cuesta ese valor exacto
// (ej: $1.000) en vez de aplicar un porcentaje.
addColumn('cupones', 'monto_fijo INTEGER');
// Alcance: 'instalacion' (lo normal: solo el valor inicial) o 'total' (instalación y mensualidad;
// solo los crea el superadmin, para armar ofertas o planes especiales).
addColumn('cupones', "alcance TEXT NOT NULL DEFAULT 'instalacion'");
addColumn('cupones', "creado_por TEXT NOT NULL DEFAULT ''");
// Id del cobro en la pasarela externa (p. ej. el link de pago de Bold).
addColumn('pagos', "externo TEXT NOT NULL DEFAULT ''");

// Créditos del Marketing IA (texto/imágenes con OpenAI). Saldo por tienda,
// historial de movimientos, y cuántos créditos otorga un pago de recarga.
addColumn('stores', 'creditos INTEGER NOT NULL DEFAULT 0');
addColumn('pagos', 'creditos INTEGER NOT NULL DEFAULT 0'); // créditos que suma este pago (recargas)
db.exec(`CREATE TABLE IF NOT EXISTS creditos_mov (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL,
  motivo TEXT NOT NULL DEFAULT '',
  referencia TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_credmov_store ON creditos_mov(store_id)');

// Campañas del Marketing IA: se arman en 3 pasos (producto → creativos → textos)
// y se pueden publicar en el Administrador de anuncios del cliente.
db.exec(`CREATE TABLE IF NOT EXISTS campanas (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'borrador',   -- borrador | lista | publicada
  paso INTEGER NOT NULL DEFAULT 1,           -- hasta qué paso llegó (1..4)
  objetivo TEXT NOT NULL DEFAULT 'mensajes', -- mensajes | ventas | trafico | reconocimiento
  brief TEXT,                                -- JSON: lo que la IA entendió del producto
  creativos TEXT NOT NULL DEFAULT '[]',      -- JSON: urls de las imágenes
  copys TEXT,                                -- JSON: {textos,titulos,descripciones}
  publicacion TEXT,                          -- JSON: ids de Meta cuando se publica
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_campanas_store ON campanas(store_id, updated_at)');

// Conexión al Administrador de anuncios de Meta (una cuenta publicitaria por tienda).
db.exec(`CREATE TABLE IF NOT EXISTS ads_cuentas (
  store_id TEXT PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
  ad_account_id TEXT NOT NULL DEFAULT '',
  ad_account_nombre TEXT NOT NULL DEFAULT '',
  page_id TEXT NOT NULL DEFAULT '',
  page_nombre TEXT NOT NULL DEFAULT '',
  access_token TEXT NOT NULL DEFAULT '',
  moneda TEXT NOT NULL DEFAULT '',
  conectada INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);

// Cuentas publicitarias ADICIONALES de la tienda (misma cuenta de Meta, mismo acceso que la
// principal de ads_cuentas). Se crea aquí porque la sincronización de anuncios la consulta al arrancar.
db.exec(`CREATE TABLE IF NOT EXISTS ads_cuentas_extra (
  store_id TEXT NOT NULL, ad_account_id TEXT NOT NULL, nombre TEXT NOT NULL DEFAULT '', moneda TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (store_id, ad_account_id))`);

// Catálogo: producto físico o servicio. Y de qué plantilla vino (para desinstalar).
addColumn('products', "tipo TEXT NOT NULL DEFAULT 'producto'"); // producto | servicio
addColumn('products', "duracion TEXT NOT NULL DEFAULT ''"); // solo servicios (ej: "30 min")
addColumn('products', "plantilla_id TEXT NOT NULL DEFAULT ''"); // plantilla que lo instaló ('' = creado por la tienda)
addColumn('products', "sku TEXT NOT NULL DEFAULT ''"); // SKU para mapear con el producto en WooCommerce/Effi
addColumn('products', "despacho_proveedor TEXT NOT NULL DEFAULT ''"); // 'dropi' | 'effi' | '' (sin definir): por cuál se despacha este producto
addColumn('variants', "sku TEXT NOT NULL DEFAULT ''"); // SKU por variante (talla/color) para despachar la variante exacta en Dropi/Effi
// Referencias POR INTEGRACIÓN: {"dropi":"...","effi":"...","shopify":"..."}. Un
// mismo producto puede estar en varias a la vez con códigos distintos. El despacho
// usa refs[proveedor] y, si está vacío, cae al sku legado (compatibilidad).
addColumn('variants', "refs TEXT NOT NULL DEFAULT '{}'");
// Producto/variante EXACTOS de cada ítem del pedido (se guardan al crearlo): el
// despacho ya no depende de que el nombre del ítem coincida con el catálogo.
addColumn('order_items', "product_id TEXT NOT NULL DEFAULT ''");
// Estado del lead elegido A MANO en Leads (si está vacío, se calcula solo).
addColumn('leads', "estado_manual TEXT NOT NULL DEFAULT ''");
addColumn('order_items', "variant_id TEXT NOT NULL DEFAULT ''");
// Dropshipping con Skydropx (bodegas.ts): bodega del proveedor de cada producto,
// bodega desde la que salió el envío y si la guía ya le llegó al proveedor.
addColumn('products', "bodega_id TEXT NOT NULL DEFAULT ''");
addColumn('products', "color_chat TEXT NOT NULL DEFAULT ''");
addColumn('products', 'color_chat_fondo INTEGER NOT NULL DEFAULT 1'); // 1 = también pinta la fila del chat; 0 = solo la etiqueta con el nombre // color con que se marcan en el Inbox los chats que vienen de este producto ('' = sin color)
addColumn('orders', "bodega_id TEXT NOT NULL DEFAULT ''");
addColumn('orders', "guia_proveedor TEXT NOT NULL DEFAULT ''");

// Multi-tienda: un dueño puede tener varias tiendas (mismo correo). Para eso hay
// que quitar el UNIQUE de stores.correo. Además, quién es el dueño (owner_user_id).
addColumn('stores', "owner_user_id TEXT NOT NULL DEFAULT ''");
(function quitarUniqueCorreo() {
  const idx = db.prepare('PRAGMA index_list(stores)').all() as { name: string; unique: number; origin: string }[];
  const tieneUnique = idx.some((i) => i.unique && i.origin === 'u' && (db.prepare(`PRAGMA index_info("${i.name}")`).all() as { name: string }[]).some((c) => c.name === 'correo'));
  if (!tieneUnique) return;
  const cols = db.prepare('PRAGMA table_info(stores)').all() as { name: string; type: string; notnull: number; dflt_value: unknown; pk: number }[];
  const defs = cols.map((c) => {
    let d = `"${c.name}" ${c.type || 'TEXT'}`;
    if (c.pk) d += ' PRIMARY KEY';
    if (c.notnull) d += ' NOT NULL';
    if (c.dflt_value !== null && c.dflt_value !== undefined) d += ` DEFAULT (${c.dflt_value})`;
    return d;
  }).join(', ');
  const names = cols.map((c) => `"${c.name}"`).join(', ');
  db.pragma('foreign_keys = OFF');
  db.exec('BEGIN');
  db.exec(`CREATE TABLE stores_new (${defs})`);
  db.exec(`INSERT INTO stores_new (${names}) SELECT ${names} FROM stores`);
  db.exec('DROP TABLE stores');
  db.exec('ALTER TABLE stores_new RENAME TO stores');
  db.exec('COMMIT');
  db.pragma('foreign_keys = ON');
  console.log('[db] stores.correo ya no es único (multi-tienda por cuenta habilitado)');
})();
// Backfill: el dueño de cada tienda es el usuario VENDEDOR cuyo correo coincide.
db.exec("UPDATE stores SET owner_user_id = (SELECT id FROM users WHERE users.email = stores.correo AND users.role = 'VENDEDOR' ORDER BY rowid LIMIT 1) WHERE COALESCE(owner_user_id,'') = ''");
addColumn('leads', "etiqueta TEXT NOT NULL DEFAULT ''"); // Seguimiento, Venta, Garantía…
addColumn('leads', "canal TEXT NOT NULL DEFAULT 'whatsapp'"); // whatsapp | web (multicanal)
// Disparador interno de "Más información": '' = nada; 'ASK' = le preguntamos cuál
// producto y esperamos su respuesta; <id> = le propusimos ese producto y esperamos su sí.
addColumn('leads', "pendiente_info TEXT NOT NULL DEFAULT ''");
addColumn('stores', 'oculta INTEGER NOT NULL DEFAULT 0'); // tienda fantasma: invisible para el admin normal
addColumn('sent_presentations', 'created_at TEXT');
addColumn('messages', "tipo TEXT NOT NULL DEFAULT 'texto'");
addColumn('messages', 'media_url TEXT');
addColumn('messages', 'media_mime TEXT');
addColumn('messages', 'media_nombre TEXT');
// Estado de entrega de los mensajes SALIENTES por la Cloud API de WhatsApp.
// wa_msg_id = el id (wamid) que devuelve Meta al enviar; estado = '' | enviado |
// entregado | visto | fallido. Los mensajes entrantes y del chat web quedan en ''.
addColumn('messages', 'wa_msg_id TEXT');
addColumn('messages', "estado TEXT NOT NULL DEFAULT ''");
db.exec('CREATE INDEX IF NOT EXISTS idx_messages_wamid ON messages(wa_msg_id)');
// Respuesta citada: cuando el cliente responde CITANDO un mensaje, guardamos una
// instantánea del mensaje citado (texto + de quién era) para mostrarla en el chat.
addColumn('messages', "cita_texto TEXT NOT NULL DEFAULT ''");
addColumn('messages', "cita_de TEXT NOT NULL DEFAULT ''");
// Lectura INTERNA de una foto del cliente (visión IA): solo la ve el bot como pista,
// nunca se muestra en el chat. Antes se guardaba en `texto` y sesgaba al bot.
addColumn('messages', "ia_nota TEXT NOT NULL DEFAULT ''");
// Quién del equipo de la tienda envió el mensaje (cuando hay varios colaboradores en un chat).
addColumn('messages', "autor TEXT NOT NULL DEFAULT ''");
addColumn('messages', "autor_id TEXT NOT NULL DEFAULT ''");
{
  const n = db.prepare("UPDATE messages SET ia_nota = substr(texto, 29, length(texto) - 29), texto = '' WHERE tipo = 'image' AND texto LIKE '[El cliente envió una foto: %]'").run().changes;
  if (n) console.log(`[migración] ${n} lecturas de fotos movidas a nota interna`);
}
// Suscripciones de Web Push (notificaciones con la app cerrada). Una por navegador/
// dispositivo; guarda qué tipos quiere recibir (pedidos / contactos nuevos).
db.exec(`CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  pedidos INTEGER NOT NULL DEFAULT 1,
  contactos INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_push_store ON push_subscriptions(store_id)');
addColumn('push_subscriptions', 'dueno INTEGER NOT NULL DEFAULT 0'); // 1 = celular del dueño (recibe alertas de anuncios)
// Biblioteca: el admin elige por producto si el cliente puede editarlo (1) o no (0).
// Por defecto editable, para no bloquear nada sin que el admin lo decida.
addColumn('library_products', 'editable INTEGER NOT NULL DEFAULT 1');
// Producto de biblioteca creado directamente por el admin (vive como producto real
// en la tienda "master" de la biblioteca). '' = clonado desde una tienda (snapshot fijo).
addColumn('library_products', "master_product_id TEXT NOT NULL DEFAULT ''");
// Perfil del usuario: foto de perfil (URL /api/media/... o /api/me/media/...).
addColumn('users', "foto TEXT NOT NULL DEFAULT ''");

// Tema Premium: look neón/glass exclusivo. Lo habilita el Admin/Superadmin
// por tienda (upsell), no lo activa el cliente por su cuenta.
addColumn('stores', 'tema_premium INTEGER NOT NULL DEFAULT 0');
// Nota interna del chat (solo la ve el equipo, nunca el cliente).
addColumn('leads', "nota_interna TEXT NOT NULL DEFAULT ''");
// Atribución de campaña: cuando un chat entra por un anuncio (pauta Click-to-WhatsApp
// o Click-to-Messenger/Instagram), Meta pega el "referral" en el primer mensaje. Lo
// guardamos para saber de qué anuncio llegó cada cliente. ad_id sirve para el resumen
// "chats por anuncio"; ad_ref guarda el detalle (titular, texto, miniatura, link) en JSON.
addColumn('leads', "ad_id TEXT NOT NULL DEFAULT ''");
addColumn('leads', "ad_ref TEXT NOT NULL DEFAULT ''");
db.exec('CREATE INDEX IF NOT EXISTS idx_leads_ad ON leads(store_id, ad_id)');
// Consentimiento (opt-in) para recibir promociones/remarketing. Anti-baneo:
// los flujos de remarketing solo se envían a quien lo aceptó. optin_at guarda
// cuándo se dio, por si hay que auditarlo.
addColumn('leads', 'promos_optin INTEGER NOT NULL DEFAULT 0');
addColumn('leads', 'no_contactar INTEGER NOT NULL DEFAULT 0'); // pidió que no le escribamos (calidad.ts)
addColumn('leads', 'no_contactar_at TEXT');
addColumn('leads', 'optin_at TEXT');
// Atribución de venta: el pedido guarda el anuncio del que vino su cliente en el
// momento de crearse (enlace exacto al chat), no por adivinar el teléfono después.
addColumn('orders', "ad_id TEXT NOT NULL DEFAULT ''");
addColumn('orders', "ad_ref TEXT NOT NULL DEFAULT ''");
db.exec('CREATE INDEX IF NOT EXISTS idx_orders_ad ON orders(store_id, ad_id)');
// Origen de la venta (de DÓNDE vino el pedido), independiente del proveedor de
// despacho: whatsapp | messenger | instagram | shopify | landing | web | manual.
addColumn('orders', "origen TEXT NOT NULL DEFAULT ''");
db.exec('CREATE INDEX IF NOT EXISTS idx_orders_origen ON orders(store_id, origen)');
// Pedidos viejos sin origen: lo sacamos del canal del chat (por lead_id o, si no, por teléfono).
{
  const canalSql = "CASE WHEN l.canal IN ('whatsapp','messenger','instagram','web') THEN l.canal ELSE 'whatsapp' END";
  const r1 = db.prepare(`UPDATE orders SET origen = (SELECT ${canalSql} FROM leads l WHERE l.id = orders.lead_id)
    WHERE origen = '' AND lead_id <> '' AND EXISTS (SELECT 1 FROM leads l WHERE l.id = orders.lead_id)`).run().changes;
  const r2 = db.prepare(`UPDATE orders SET origen = COALESCE((SELECT ${canalSql} FROM leads l WHERE l.store_id = orders.store_id
      AND length(replace(replace(replace(orders.tel,' ',''),'+',''),'-','')) >= 7
      AND replace(replace(replace(l.tel,' ',''),'+',''),'-','') LIKE '%' || substr(replace(replace(replace(orders.tel,' ',''),'+',''),'-',''), -10)
      ORDER BY l.created_at DESC LIMIT 1), '')
    WHERE origen = ''`).run().changes;
  if (r1 + r2) console.log(`[migración] origen de pedidos rellenado: ${r1 + r2}`);
}

// Flujos de remarketing: plantillas de contenido (bloques texto/imagen/video/audio,
// igual que el mensaje inicial) que la tienda arma para reenganchar clientes. Se
// envían a un chat desde el Inbox. `bloques` es un JSON de MensajeBloque[].
db.exec(`CREATE TABLE IF NOT EXISTS flows (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  descripcion TEXT NOT NULL DEFAULT '',
  bloques TEXT NOT NULL DEFAULT '[]',
  activo INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_flows_store ON flows(store_id)');
// Migración: si la tabla flows se creó en una versión anterior SIN estas columnas,
// CREATE TABLE IF NOT EXISTS no las agrega. Las añadimos para no romper las
// consultas (causaba "no such column: descripcion").
addColumn('flows', "descripcion TEXT NOT NULL DEFAULT ''");
addColumn('flows', "bloques TEXT NOT NULL DEFAULT '[]'");
addColumn('flows', 'activo INTEGER NOT NULL DEFAULT 1');
addColumn('flows', "created_at TEXT NOT NULL DEFAULT ''");

// Plantillas de mensajes de Meta (WhatsApp), definidas UNA vez por el superadmin
// y publicadas en la WABA de TODAS las tiendas. El texto es genérico (sin nombre
// de tienda): solo variables {{1}},{{2}}… El estado de aprobación se guarda por
// tienda en meta_template_pub (una plantilla = una fila por WABA en Meta).
db.exec(`CREATE TABLE IF NOT EXISTS meta_templates (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,               -- nombre técnico (minúsculas_guionbajo), único
  categoria TEXT NOT NULL DEFAULT 'UTILITY',  -- UTILITY | MARKETING
  idioma TEXT NOT NULL DEFAULT 'es',
  encabezado TEXT NOT NULL DEFAULT '',        -- texto de header opcional
  cuerpo TEXT NOT NULL,                        -- body con {{1}},{{2}}…
  pie TEXT NOT NULL DEFAULT '',                 -- footer opcional
  botones TEXT NOT NULL DEFAULT '[]',           -- JSON [{tipo,texto,url?}]
  ejemplos TEXT NOT NULL DEFAULT '[]',          -- JSON de ejemplos para {{n}}
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec(`CREATE TABLE IF NOT EXISTS meta_template_pub (
  template_id TEXT NOT NULL REFERENCES meta_templates(id) ON DELETE CASCADE,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  estado TEXT NOT NULL DEFAULT 'pendiente',   -- pendiente | aprobada | rechazada | error
  meta_id TEXT NOT NULL DEFAULT '',           -- id de la plantilla en Meta
  motivo TEXT NOT NULL DEFAULT '',            -- razón de rechazo / error
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (template_id, store_id)
)`);

// WooCommerce CENTRAL por operador: un solo Woo de Dropi (y otro de Effi) que
// usan TODAS las tiendas para despachar. Se configura una vez (superadmin). Cada
// tienda que no tenga su propio Woo cae a este. Los secretos nunca salen al front.
db.exec(`CREATE TABLE IF NOT EXISTS woo_central (
  proveedor TEXT PRIMARY KEY,            -- 'dropi' | 'effi'
  url TEXT NOT NULL DEFAULT '',
  consumer_key TEXT NOT NULL DEFAULT '',
  consumer_secret TEXT NOT NULL DEFAULT '',
  activo INTEGER NOT NULL DEFAULT 1,
  preferido INTEGER NOT NULL DEFAULT 0,  -- proveedor por defecto para auto-despacho
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);

// Effi vía "DealFlow como tienda WooCommerce": cada tienda expone un storefront
// (subdominio <slug>.dealflow.sbs) que RESPONDE como WooCommerce a Effi. Effi
// vincula sus artículos por SKU y nosotros le mandamos los pedidos por webhook.
// Guardamos solo el SHA-256 de las llaves (el secreto viaja en la query de Effi).
db.exec(`CREATE TABLE IF NOT EXISTS effi_woo (
  store_id TEXT PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
  slug TEXT UNIQUE,                      -- subdominio del storefront (<slug>.dealflow.sbs)
  ck_hash TEXT NOT NULL DEFAULT '',
  cs_hash TEXT NOT NULL DEFAULT '',
  activo INTEGER NOT NULL DEFAULT 0,
  flete_ref TEXT NOT NULL DEFAULT '',    -- (info; el artículo de flete se configura en Effi)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
// Id numérico ESTABLE por SKU que Effi guarda para cada artículo (una vez asignado
// no cambia). El AUTOINCREMENT global sirve como product_id de WooCommerce.
db.exec(`CREATE TABLE IF NOT EXISTS effi_product_ids (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_effi_pid ON effi_product_ids(store_id, sku)');
// Idempotencia de envíos de pedidos a Effi (Effi no deduplica: crea 2 remisiones).
db.exec(`CREATE TABLE IF NOT EXISTS effi_enviados (
  store_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  enviado_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (store_id, order_id)
)`);
// Registro de lo que Effi le pregunta al storefront (diagnóstico: saber si Effi
// llega, con qué SKU y qué respondimos). Se poda para no crecer sin límite.
db.exec(`CREATE TABLE IF NOT EXISTS effi_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id TEXT,
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  metodo TEXT NOT NULL DEFAULT '',
  ruta TEXT NOT NULL DEFAULT '',
  sku TEXT NOT NULL DEFAULT '',
  auth INTEGER NOT NULL DEFAULT 0,
  resultado TEXT NOT NULL DEFAULT ''
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_effi_log ON effi_log(store_id, id)');

// Academy (portal educativo en academy.dealflow.sbs): cursos con lecciones
// (video o artículo). Lo administra el superadmin/admin; lo consultan los
// usuarios de DealFlow. `publicado` controla si se muestra en el portal.
db.exec(`CREATE TABLE IF NOT EXISTS academy_cursos (
  id TEXT PRIMARY KEY,
  titulo TEXT NOT NULL,
  descripcion TEXT NOT NULL DEFAULT '',
  portada TEXT NOT NULL DEFAULT '',
  nivel TEXT NOT NULL DEFAULT 'Básico',
  orden INTEGER NOT NULL DEFAULT 0,
  publicado INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec(`CREATE TABLE IF NOT EXISTS academy_lecciones (
  id TEXT PRIMARY KEY,
  curso_id TEXT NOT NULL REFERENCES academy_cursos(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'video',      -- video | articulo
  video_url TEXT NOT NULL DEFAULT '',       -- YouTube/Vimeo/mp4
  contenido TEXT NOT NULL DEFAULT '',       -- cuerpo del artículo / descripción
  duracion TEXT NOT NULL DEFAULT '',
  orden INTEGER NOT NULL DEFAULT 0,
  publicado INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_academy_lec_curso ON academy_lecciones(curso_id, orden)');
addColumn('academy_lecciones', "imagenes TEXT NOT NULL DEFAULT '[]'"); // pasos con captura: [{url, caption}] — guía visual paso a paso
addColumn('academy_lecciones', "videos TEXT NOT NULL DEFAULT '[]'"); // varios videos por lección: [{url, titulo}] (subidos o YouTube/Vimeo)

// Academy · robustez estilo Udemy ────────────────────────────────────
// Secciones/módulos: un curso se organiza en secciones y cada lección
// pertenece a una sección (modelo Udemy: siempre hay al menos una).
db.exec(`CREATE TABLE IF NOT EXISTS academy_secciones (
  id TEXT PRIMARY KEY,
  curso_id TEXT NOT NULL REFERENCES academy_cursos(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL DEFAULT '',
  orden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_academy_sec_curso ON academy_secciones(curso_id, orden)');
// Cada lección apunta a su sección (nullable durante la migración; el backfill
// de abajo garantiza que todas las existentes queden asignadas).
addColumn('academy_lecciones', 'seccion_id TEXT');
db.exec('CREATE INDEX IF NOT EXISTS idx_academy_lec_seccion ON academy_lecciones(seccion_id, orden)');
// Progreso del alumno: una fila por (usuario, lección) marcada como completada.
db.exec(`CREATE TABLE IF NOT EXISTS academy_progreso (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  leccion_id TEXT NOT NULL REFERENCES academy_lecciones(id) ON DELETE CASCADE,
  completado INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, leccion_id)
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_academy_prog_user ON academy_progreso(user_id)');

// Backfill único: a cada curso existente se le crea una sección "Contenido del
// curso" y se le asignan todas sus lecciones que aún no tengan sección. Corre
// una sola vez (flag) y es idempotente aunque el flag se perdiera.
// (app_flags se crea formalmente más abajo, pero este backfill corre ANTES;
// sin este CREATE aquí también, una base nueva fallaba con "no such table:
// app_flags" al arrancar por primera vez. CREATE TABLE IF NOT EXISTS es
// idempotente, así que repetirlo más abajo no hace daño.)
db.exec("CREATE TABLE IF NOT EXISTS app_flags (clave TEXT PRIMARY KEY, ts TEXT NOT NULL DEFAULT (datetime('now')))");
{
  const flag = 'academy_secciones_v1';
  if (!db.prepare('SELECT 1 FROM app_flags WHERE clave = ?').get(flag)) {
    const cursos = db.prepare('SELECT id FROM academy_cursos').all() as { id: string }[];
    const tx = db.transaction(() => {
      for (const c of cursos) {
        const sinSeccion = db.prepare(
          "SELECT COUNT(*) n FROM academy_lecciones WHERE curso_id = ? AND COALESCE(seccion_id,'') = ''",
        ).get(c.id) as { n: number };
        if (sinSeccion.n === 0) continue;
        const secId = crypto.randomUUID();
        db.prepare('INSERT INTO academy_secciones (id, curso_id, titulo, orden) VALUES (?,?,?,0)')
          .run(secId, c.id, 'Contenido del curso');
        db.prepare("UPDATE academy_lecciones SET seccion_id = ? WHERE curso_id = ? AND COALESCE(seccion_id,'') = ''")
          .run(secId, c.id);
      }
    });
    tx();
    db.prepare('INSERT INTO app_flags (clave) VALUES (?)').run(flag);
    console.log('[migración] Academy: secciones por defecto creadas para cursos existentes');
  }
}

// ── Índices de rendimiento (críticos) ──
// El Inbox sondea /api/leads?resumen cada pocos segundos y, POR CADA lead, lee sus
// mensajes (último, cola de 40) ordenados por fecha. Sin este índice, cada lectura
// escanea TODA la tabla messages (que crece sin límite entre todas las tiendas), y
// como better-sqlite3 es SÍNCRONO, esos escaneos bloquean el event loop y toda la
// app se pone lenta / deja de cargar. Con el índice son búsquedas instantáneas.
db.exec('CREATE INDEX IF NOT EXISTS idx_messages_lead ON messages(lead_id, created_at)');
// /state y /orders leen los ítems por pedido; el editor lee las variantes por
// producto. Sin índice, cada lectura escanea toda la tabla.
db.exec('CREATE INDEX IF NOT EXISTS idx_orderitems_order ON order_items(order_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_variants_product ON variants(product_id)');
// Acelera el emparejamiento de pedidos por teléfono y las búsquedas por número.
db.exec('CREATE INDEX IF NOT EXISTS idx_orders_tel ON orders(store_id, tel)');
db.exec('CREATE INDEX IF NOT EXISTS idx_leads_tel ON leads(store_id, tel)');

// Registro de actividad/errores por tienda (diagnóstico del Inbox): quién
// disparó un flujo, si un envío falló y por qué, pedidos creados, etc.
db.exec(`CREATE TABLE IF NOT EXISTS event_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id TEXT NOT NULL,
  nivel TEXT NOT NULL DEFAULT 'info',
  evento TEXT NOT NULL DEFAULT '',
  detalle TEXT NOT NULL DEFAULT '',
  lead_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_eventlog_store ON event_log(store_id, id)');

// Novedades de guías de Effi (problemas en la entrega que reporta la transportadora).
// Una fila por novedad de Effi; propuesta = lo que el bot acordó con el cliente.
db.exec(`CREATE TABLE IF NOT EXISTS novedades (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  order_id TEXT,
  effi_id TEXT NOT NULL,
  empresa TEXT NOT NULL DEFAULT '',
  guia TEXT NOT NULL DEFAULT '',
  nombre TEXT NOT NULL DEFAULT '',
  aclaracion TEXT NOT NULL DEFAULT '',
  est INTEGER NOT NULL DEFAULT 1,
  estado_txt TEXT NOT NULL DEFAULT '',
  transportadora TEXT NOT NULL DEFAULT '',
  transp_effi TEXT NOT NULL DEFAULT '',
  fecha_reporte TEXT NOT NULL DEFAULT '',
  url_foto TEXT NOT NULL DEFAULT '',
  cant_gestion INTEGER NOT NULL DEFAULT 0,
  abierta INTEGER NOT NULL DEFAULT 1,
  aviso TEXT NOT NULL DEFAULT '',
  propuesta TEXT NOT NULL DEFAULT '',
  propuesta_estado TEXT NOT NULL DEFAULT '',
  gestion_id TEXT NOT NULL DEFAULT '',
  gestion_est INTEGER NOT NULL DEFAULT 0,
  gestion_txt TEXT NOT NULL DEFAULT '',
  gestion_msg TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_novedades_store ON novedades(store_id, abierta)');
db.exec('CREATE INDEX IF NOT EXISTS idx_novedades_order ON novedades(order_id)');
// Soluciones que acepta cada transportadora de Effi (se aprenden de las gestiones).
db.exec(`CREATE TABLE IF NOT EXISTS effi_soluciones (
  store_id TEXT NOT NULL, transp_effi TEXT NOT NULL, id_solucion TEXT NOT NULL, nombre TEXT NOT NULL,
  PRIMARY KEY (store_id, transp_effi, id_solucion)
)`);

// Marcadores de migraciones de datos que solo deben correr una vez.
db.exec("CREATE TABLE IF NOT EXISTS app_flags (clave TEXT PRIMARY KEY, ts TEXT NOT NULL DEFAULT (datetime('now')))");

// Backfill (una sola vez, todas las tiendas): a los mensajes SALIENTES antiguos
// sin estado no les llegó nunca el acuse de Meta (se enviaron antes de esta
// función y no hay forma de recuperar el estado real). Inferimos: 'visto' si el
// cliente escribió DESPUÉS del mensaje (claramente lo leyó), y 'enviado' si no.
// Los chats por web no se tocan (no tienen acuses).
{
  const flag = 'backfill_estado_msgs_v1';
  if (!db.prepare('SELECT 1 FROM app_flags WHERE clave = ?').get(flag)) {
    const r = db.prepare(
      `UPDATE messages
         SET estado = CASE WHEN EXISTS (
             SELECT 1 FROM messages c
             WHERE c.lead_id = messages.lead_id AND c.de = 'cliente' AND c.created_at > messages.created_at
           ) THEN 'visto' ELSE 'enviado' END
       WHERE estado = '' AND de IN ('bot','vendedor')
         AND lead_id IN (SELECT id FROM leads WHERE COALESCE(canal,'') <> 'web' AND COALESCE(wa_id,'') NOT LIKE 'web:%')`,
    ).run();
    db.prepare('INSERT INTO app_flags (clave) VALUES (?)').run(flag);
    console.log(`[migración] estados de mensajes antiguos rellenados: ${r.changes} mensajes`);
  }
}

// Estados de pedido = estados reales del envío: Empacado y Despachado ya no existen.
{
  const flag = 'estados_logistica_v1';
  if (!db.prepare('SELECT 1 FROM app_flags WHERE clave = ?').get(flag)) {
    db.prepare("UPDATE orders SET estado = 'Confirmado' WHERE estado = 'Empacado' AND COALESCE(guia,'') = ''").run();
    db.prepare("UPDATE orders SET estado = 'Guía generada' WHERE estado = 'Empacado'").run();
    db.prepare("UPDATE orders SET estado = 'En tránsito' WHERE estado = 'Despachado'").run();
    db.prepare('INSERT INTO app_flags (clave) VALUES (?)').run(flag);
  }
}

// v2: los "Despachado" viejos pasaron a "En tránsito" aunque la guía apenas
// estuviera generada. Recalculamos con el último texto real de la transportadora.
{
  const flag = 'estados_logistica_v2';
  if (!db.prepare('SELECT 1 FROM app_flags WHERE clave = ?').get(flag)) {
    const filas = db.prepare("SELECT id, estado, estado_woo, guia FROM orders WHERE estado = 'En tránsito' AND COALESCE(estado_woo,'') != ''").all() as { id: string; estado: string; estado_woo: string; guia: string | null }[];
    const upd = db.prepare('UPDATE orders SET estado = ? WHERE id = ?');
    let n = 0;
    for (const f of filas) {
      const real = estadoLogistico(f.estado_woo, !!f.guia);
      if (real && real !== f.estado) { upd.run(real, f.id); n++; }
    }
    db.prepare('INSERT INTO app_flags (clave) VALUES (?)').run(flag);
    if (n) console.log(`[migración] ${n} pedido(s) con el estado real de su guía`);
  }
}

export const uid = () => crypto.randomUUID();

// Número de pedido (DF-…): nunca se repite, aunque se eliminen pedidos. Antes era el mayor
// número + 1, así que al borrar el último el siguiente pedido reusaba su número, y con él la
// llave de Effi (df-tienda-número): Effi respondía "ya existe" con la remisión del pedido viejo.
addColumn('stores', 'ultimo_numero INTEGER NOT NULL DEFAULT 0');
export function siguienteNumeroPedido(storeId: string): number {
  const max = (db.prepare('SELECT MAX(numero) n FROM orders WHERE store_id = ?').get(storeId) as { n: number | null }).n || 0;
  const ult = (db.prepare('SELECT ultimo_numero u FROM stores WHERE id = ?').get(storeId) as { u: number } | undefined)?.u || 0;
  const n = Math.max(max, ult, 1048) + 1;
  db.prepare('UPDATE stores SET ultimo_numero = ? WHERE id = ?').run(n, storeId);
  return n;
}
export const j = (v: unknown) => JSON.stringify(v);
export const pj = <T,>(s: string, fallback: T): T => {
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};

/**
 * Registra un evento en el log de la tienda (diagnóstico del Inbox). Nunca
 * lanza: si algo falla al registrar, no debe romper el flujo de mensajes.
 * Conserva solo los últimos 300 eventos por tienda.
 */
export function registrarLog(storeId: string, nivel: 'info' | 'warn' | 'error', evento: string, detalle: string, leadId?: string | null) {
  if (!storeId) return;
  try {
    db.prepare('INSERT INTO event_log (store_id, nivel, evento, detalle, lead_id) VALUES (?,?,?,?,?)')
      .run(storeId, nivel, String(evento || '').slice(0, 60), String(detalle || '').slice(0, 500), leadId || null);
    db.prepare('DELETE FROM event_log WHERE store_id = ? AND id NOT IN (SELECT id FROM event_log WHERE store_id = ? ORDER BY id DESC LIMIT 300)').run(storeId, storeId);
  } catch { /* el log nunca debe tumbar el flujo */ }
}
