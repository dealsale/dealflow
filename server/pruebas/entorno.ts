/**
 * Entorno seguro para las pruebas automáticas. Se importa ANTES que cualquier módulo de `src/`.
 *
 *  - Base de datos nueva y vacía en una carpeta temporal (nunca la de producción ni `data-local`).
 *  - Internet apagado: toda llamada de red pasa por aquí. Las que van a Meta (WhatsApp) se anotan
 *    en `llamadas` y reciben una respuesta de mentira; las de Dropi las responde la prueba; cualquier
 *    otra se rechaza y queda anotada en `bloqueadas`. Así una prueba jamás le escribe a un cliente real.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';

const carpeta = mkdtempSync(path.join(tmpdir(), 'dealflow-pruebas-'));
export const META = 'http://meta.prueba/v20.0';
export const DROPI = 'http://dropi.prueba';
export const SHOPIFY = 'http://shopify.prueba';

process.env.DATA_DIR = carpeta;
process.env.GRAPH_URL = META;
process.env.DROPI_BASE_URL = DROPI;
process.env.EFFI_BASE_URL = 'http://effi.prueba';
process.env.SHOPIFY_TEST_BASE = SHOPIFY;
process.env.NODE_ENV = 'test';
// Sin esperas entre envíos (en producción son ~3,5 s para no disparar en ráfaga).
process.env.BOT_MIN_GAP_MS = '1';
process.env.BOT_MIN_GAP_CHAT_MS = '1';
process.env.BOT_MAX_PER_MIN = '1000';
delete process.env.WA_BLOQUEO_24H;

export interface Llamada { url: string; metodo: string; cuerpo: Record<string, any> }
/** Todo lo que el servidor intentó enviarle a Meta durante la prueba. */
export const llamadas: Llamada[] = [];
/** Lo que el servidor le consultó a Dropi durante la prueba. */
export const aDropi: Llamada[] = [];
/** Lo que el servidor le pidió a Shopify (con la llave usada, que dice a CUÁL tienda Shopify le habló). */
export const aShopify: (Llamada & { llave: string })[] = [];
/** Intentos de salir a internet hacia cualquier otro lado (IA, correo, avisos…): se bloquean y quedan anotados. */
export const bloqueadas: string[] = [];

type Respuesta = { status: number; json: unknown };
let respuesta: (l: Llamada) => Respuesta | undefined = () => undefined;
let respuestaDropi: (l: Llamada & { ruta: string }) => Respuesta | undefined = () => undefined;
let respuestaShopify: (l: Llamada & { llave: string }) => Respuesta | undefined = () => undefined;
/** Define lo que «responde Shopify» (sin respuesta = datos vacíos). */
export function shopifyResponde(f: (l: Llamada & { llave: string }) => Respuesta | undefined): void { respuestaShopify = f; }
/** Cambia lo que «responde Meta» (por ejemplo, para simular un rechazo). */
export function metaResponde(f: (l: Llamada) => Respuesta | undefined): void { respuesta = f; }
/** Define lo que «responde Dropi» según la ruta consultada (sin respuesta = 404). */
export function dropiResponde(f: (l: Llamada & { ruta: string }) => Respuesta | undefined): void { respuestaDropi = f; }

/** Deja los servicios de mentira limpios y el reloj en la hora real para la siguiente prueba. */
export function reiniciarMeta(): void {
  llamadas.length = 0;
  aDropi.length = 0;
  aShopify.length = 0;
  bloqueadas.length = 0;
  respuesta = () => undefined;
  respuestaShopify = () => undefined;
  respuestaDropi = () => undefined;
  mock.timers.reset();
}

const horaColombia = (ms: number) => new Date(ms - 5 * 3600_000).getUTCHours();
/**
 * Pone el reloj del servidor a una hora de Colombia (0–23), en el momento más cercano al real
 * (nunca más de 12 h de diferencia, para no cerrar las ventanas de 24 h). Solo cambia la hora que
 * ve el código; las esperas siguen siendo reales. `reiniciarMeta` lo devuelve a la hora real.
 */
export function ponerHora(hora: number): void {
  mock.timers.reset();
  const real = Date.now();
  let mejor = real;
  for (let k = 0; k <= 12; k++) {
    if (horaColombia(real - k * 3600_000) === hora) { mejor = real - k * 3600_000; break; }
    if (horaColombia(real + k * 3600_000) === hora) { mejor = real + k * 3600_000; break; }
  }
  mock.timers.enable({ apis: ['Date'], now: mejor });
}

const json = (r: Respuesta) => new Response(JSON.stringify(r.json), { status: r.status, headers: { 'content-type': 'application/json' } });
let n = 0;
globalThis.fetch = (async (entrada: unknown, init?: { method?: string; body?: unknown; headers?: Record<string, string> }) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : String((entrada as { url?: string }).url);
  let cuerpo: Record<string, any> = {};
  if (typeof init?.body === 'string') { try { cuerpo = JSON.parse(init.body); } catch { cuerpo = { crudo: init.body }; } }
  const llamada: Llamada = { url, metodo: init?.method || 'GET', cuerpo };
  if (url.startsWith(META)) {
    llamadas.push(llamada);
    return json(respuesta(llamada) || { status: 200, json: { messages: [{ id: `wamid.PRUEBA${++n}` }], id: `media${n}` } });
  }
  if (url.startsWith(DROPI)) {
    aDropi.push(llamada);
    return json(respuestaDropi({ ...llamada, ruta: url.slice(DROPI.length) }) || { status: 404, json: { isSuccess: false, message: 'no encontrado' } });
  }
  if (url.startsWith(SHOPIFY)) {
    const l = { ...llamada, llave: String(init?.headers?.['X-Shopify-Access-Token'] || '') };
    aShopify.push(l);
    return json(respuestaShopify(l) || { status: 200, json: { data: {} } });
  }
  bloqueadas.push(url);
  throw new Error(`[pruebas] llamada a internet bloqueada: ${url}`);
}) as typeof fetch;

/** Los mensajes de WhatsApp que salieron (sin contar subidas de archivos ni consultas). */
export const enviados = (): Llamada[] => llamadas.filter((l) => l.metodo === 'POST' && /\/messages$/.test(l.url));
/** El texto de un mensaje enviado, sea texto libre o plantilla. */
export const textoDe = (l: Llamada): string => (l.cuerpo.type === 'text' ? String(l.cuerpo.text?.body || '') : JSON.stringify(l.cuerpo));
