/**
 * Entorno seguro para las pruebas automáticas. Se importa ANTES que cualquier módulo de `src/`.
 *
 *  - Base de datos nueva y vacía en una carpeta temporal (nunca la de producción ni `data-local`).
 *  - Internet apagado: toda llamada de red pasa por aquí. Las que van a Meta (WhatsApp) se anotan
 *    en `llamadas` y reciben una respuesta de mentira; cualquier otra se rechaza. Así una prueba
 *    jamás le escribe a un cliente real.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const carpeta = mkdtempSync(path.join(tmpdir(), 'dealflow-pruebas-'));
export const META = 'http://meta.prueba/v20.0';

process.env.DATA_DIR = carpeta;
process.env.GRAPH_URL = META;
process.env.NODE_ENV = 'test';
// Sin esperas entre envíos (en producción son ~3,5 s para no disparar en ráfaga).
process.env.BOT_MIN_GAP_MS = '1';
process.env.BOT_MIN_GAP_CHAT_MS = '1';
process.env.BOT_MAX_PER_MIN = '1000';
delete process.env.WA_BLOQUEO_24H;


export interface Llamada { url: string; metodo: string; cuerpo: Record<string, any> }
/** Todo lo que el servidor intentó enviarle a Meta durante la prueba. */
export const llamadas: Llamada[] = [];
/** Intentos de salir a internet hacia cualquier otro lado (IA, correo, avisos…): se bloquean y quedan anotados. */
export const bloqueadas: string[] = [];

type Respuesta = { status: number; json: unknown };
let respuesta: (l: Llamada) => Respuesta | undefined = () => undefined;
/** Cambia lo que «responde Meta» (por ejemplo, para simular un rechazo). */
export function metaResponde(f: (l: Llamada) => Respuesta | undefined): void { respuesta = f; }

/** Deja el Meta de mentira limpio para la siguiente prueba. */
export function reiniciarMeta(): void {
  llamadas.length = 0;
  bloqueadas.length = 0;
  respuesta = () => undefined;
}

let n = 0;
globalThis.fetch = (async (entrada: unknown, init?: { method?: string; body?: unknown }) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : String((entrada as { url?: string }).url);
  if (!url.startsWith(META)) bloqueadas.push(url);
  if (!url.startsWith(META)) throw new Error(`[pruebas] llamada a internet bloqueada: ${url}`);
  let cuerpo: Record<string, any> = {};
  if (typeof init?.body === 'string') { try { cuerpo = JSON.parse(init.body); } catch { cuerpo = { crudo: init.body }; } }
  const llamada: Llamada = { url, metodo: init?.method || 'GET', cuerpo };
  llamadas.push(llamada);
  const r = respuesta(llamada) || { status: 200, json: { messages: [{ id: `wamid.PRUEBA${++n}` }], id: `media${n}` } };
  return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

/** Los mensajes de WhatsApp que salieron (sin contar subidas de archivos ni consultas). */
export const enviados = (): Llamada[] => llamadas.filter((l) => l.metodo === 'POST' && /\/messages$/.test(l.url));
