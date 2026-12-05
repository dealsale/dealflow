/**
 * Conector de Claude (MCP) de DealFlow: https://app.dealflow.sbs/mcp
 *
 * Con él, una tienda (o el equipo DealFlow) usa DealFlow desde Claude: «¿cómo voy hoy?», «despacha
 * los confirmados», «crea una landing para la camisa»… Las funciones son el catálogo de
 * herramientasDF.ts (el mismo que usa SKY).
 *
 * Cómo se conecta:
 *   - claude.ai / app de Claude: Configuración → Conectores → Agregar conector personalizado → pegar
 *     la dirección. Claude abre «Conectar con DealFlow», la persona entra con su cuenta y da Permitir
 *     (OAuth 2.1 con PKCE y registro dinámico de clientes).
 *   - Claude Code / otros clientes: una clave de conexión (Integraciones → Conectar con Claude) en la
 *     cabecera Authorization: Bearer dfk_…
 *
 * Protocolo: MCP por HTTP («streamable HTTP») sin sesión: cada POST /mcp es un mensaje JSON-RPC y la
 * respuesta va en JSON.
 */
import { Router, type Request, type Response } from 'express';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { db, uid } from './db.js';
import { requireAuth, sesionDeCookie, verifyPassword, type AuthUser } from './auth.js';
import { herramientasPara, esquemaDe, ejecutarHerramienta, tiendasDe } from './herramientasDF.js';

export const mcpRouter = Router();

db.exec(`CREATE TABLE IF NOT EXISTS mcp_clientes (
  client_id TEXT PRIMARY KEY, nombre TEXT NOT NULL DEFAULT '', redirect_uris TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec(`CREATE TABLE IF NOT EXISTS mcp_codigos (
  hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, user_id TEXT NOT NULL, store_id TEXT NOT NULL DEFAULT '', redirect_uri TEXT NOT NULL,
  challenge TEXT NOT NULL, expira INTEGER NOT NULL
)`);
// Una «conexión» = un Claude autorizado (OAuth) o una clave de conexión. Revocarla corta todos sus tokens.
db.exec(`CREATE TABLE IF NOT EXISTS mcp_conexiones (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, store_id TEXT NOT NULL DEFAULT '', client_id TEXT NOT NULL DEFAULT '', nombre TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL DEFAULT 'oauth', creado TEXT NOT NULL DEFAULT (datetime('now')), ultimo_uso TEXT, usos INTEGER NOT NULL DEFAULT 0, revocada INTEGER NOT NULL DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS mcp_tokens (
  hash TEXT PRIMARY KEY, conexion_id TEXT NOT NULL, tipo TEXT NOT NULL, expira INTEGER NOT NULL DEFAULT 0
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_mcp_tokens_conexion ON mcp_tokens(conexion_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_mcp_conexiones_user ON mcp_conexiones(user_id)');

const VERSION_SERVIDOR = '1.0.0';
const PROTOCOLOS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const DUR_ACCESO = 7 * 86400; // segundos
const DUR_RENOVAR = 180 * 86400;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const nuevoToken = (pref: string) => pref + b64url(randomBytes(32));
const ahora = () => Math.floor(Date.now() / 1000);
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Dirección pública de este servidor (https://app.dealflow.sbs o la local). */
export function baseUrl(req: Request): string {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'app.dealflow.sbs').split(',')[0].trim();
  return `${proto}://${host}`;
}

// ── Usuarios ──────────────────────────────────────────────────────────────────────────────────────
/** Usuario de la conexión, con la tienda que eligió al conectar. null si ya no vale. */
function usuarioDe(userId: string, storeId: string): AuthUser | null {
  const u = db.prepare('SELECT id, email, nombre, role, store_id FROM users WHERE id = ?').get(userId) as { id: string; email: string; nombre: string; role: AuthUser['role']; store_id: string | null } | undefined;
  if (!u) return null;
  const equipo = ['ADMIN', 'SUPERADMIN'].includes(u.role);
  let tienda: string | null = storeId || null;
  if (tienda && !equipo) {
    // La tienda debe seguir siendo suya (la propia o una de la que es dueño) y estar activa.
    const s = db.prepare('SELECT activa, owner_user_id, correo FROM stores WHERE id = ?').get(tienda) as { activa: number; owner_user_id: string | null; correo: string } | undefined;
    if (!s || !s.activa) return null;
    if (u.store_id !== tienda && s.owner_user_id !== u.id && s.correo !== u.email) return null;
  }
  if (!equipo && !tienda) tienda = u.store_id;
  if (!equipo && !tienda) return null;
  return { id: u.id, email: u.email, nombre: u.nombre, role: u.role, storeId: tienda };
}

/** Quién está detrás de este «Bearer …», o null. */
function autenticar(req: Request): { user: AuthUser; conexionId: string } | null {
  const m = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const t = db.prepare(`SELECT t.tipo, t.expira, c.id, c.user_id, c.store_id, c.revocada FROM mcp_tokens t JOIN mcp_conexiones c ON c.id = t.conexion_id WHERE t.hash = ?`).get(sha(m[1].trim())) as
    { tipo: string; expira: number; id: string; user_id: string; store_id: string; revocada: number } | undefined;
  if (!t || t.revocada || t.tipo === 'renovar' || (t.expira && t.expira < ahora())) return null;
  const user = usuarioDe(t.user_id, t.store_id);
  if (!user) return null;
  db.prepare("UPDATE mcp_conexiones SET ultimo_uso = datetime('now'), usos = usos + 1 WHERE id = ?").run(t.id);
  return { user, conexionId: t.id };
}

// ── Descubrimiento (OAuth) ────────────────────────────────────────────────────────────────────────
/**
 * Direcciones del conector: /mcp y /mcp/2 … /mcp/9. Son el MISMO conector; las extra existen porque
 * Claude no deja agregar dos veces la misma dirección, y quien tiene tiendas con correos distintos
 * necesita un conector por cuenta (cada uno inicia sesión con su correo).
 */
const rutaMcp = (req: Request) => (req.params?.n ? `/mcp/${req.params.n}` : '/mcp');
const metadatosRecurso = (req: Request) => ({
  resource: `${baseUrl(req)}${rutaMcp(req)}`,
  authorization_servers: [baseUrl(req)],
  bearer_methods_supported: ['header'],
  resource_name: 'DealFlow',
  resource_documentation: `${baseUrl(req)}/claude`,
});
const metadatosServidor = (req: Request) => {
  const b = baseUrl(req);
  return {
    issuer: b,
    authorization_endpoint: `${b}/oauth/authorize`,
    token_endpoint: `${b}/oauth/token`,
    registration_endpoint: `${b}/oauth/register`,
    revocation_endpoint: `${b}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    scopes_supported: ['dealflow'],
    service_documentation: `${b}/claude`,
  };
};
for (const p of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource/mcp/:n([2-9])']) mcpRouter.get(p, (req, res) => res.json(metadatosRecurso(req)));
for (const p of ['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/mcp', '/.well-known/oauth-authorization-server/mcp/:n([2-9])', '/.well-known/openid-configuration']) mcpRouter.get(p, (req, res) => res.json(metadatosServidor(req)));

// Registro dinámico de clientes (RFC 7591): Claude se registra solo.
mcpRouter.post('/oauth/register', (req, res) => {
  const b = req.body || {};
  const uris = (Array.isArray(b.redirect_uris) ? b.redirect_uris : []).map(String).filter((u: string) => /^https:\/\//i.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(u));
  if (!uris.length) return res.status(400).json({ error: 'invalid_redirect_uri', error_description: 'Falta una redirect_uri https.' });
  const id = 'dfc_' + b64url(randomBytes(16));
  const nombre = String(b.client_name || 'Claude').slice(0, 80);
  db.prepare('INSERT INTO mcp_clientes (client_id, nombre, redirect_uris) VALUES (?,?,?)').run(id, nombre, JSON.stringify(uris));
  res.status(201).json({ client_id: id, client_name: nombre, redirect_uris: uris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', client_id_issued_at: ahora() });
});

function clienteDe(clientId: string): { nombre: string; uris: string[] } | null {
  const c = db.prepare('SELECT nombre, redirect_uris FROM mcp_clientes WHERE client_id = ?').get(clientId) as { nombre: string; redirect_uris: string } | undefined;
  if (!c) return null;
  try { return { nombre: c.nombre, uris: JSON.parse(c.redirect_uris) }; } catch { return { nombre: c.nombre, uris: [] }; }
}

// ── Página «Conectar con DealFlow» ───────────────────────────────────────────────────────────────
interface ParamsAuth { client_id: string; redirect_uri: string; state: string; code_challenge: string; code_challenge_method: string; scope: string; resource: string }
const leerParams = (o: Record<string, unknown>): ParamsAuth => ({
  client_id: String(o.client_id || ''), redirect_uri: String(o.redirect_uri || ''), state: String(o.state || ''), code_challenge: String(o.code_challenge || ''),
  code_challenge_method: String(o.code_challenge_method || 'S256'), scope: String(o.scope || ''), resource: String(o.resource || ''),
});
function validarParams(p: ParamsAuth): string | null {
  const c = clienteDe(p.client_id);
  if (!c) return 'Esta aplicación no está registrada. Vuelve a agregar el conector desde Claude.';
  if (!c.uris.includes(p.redirect_uri)) return 'La dirección de regreso no coincide con la registrada.';
  if (!p.code_challenge || p.code_challenge_method !== 'S256') return 'Falta la verificación de seguridad (PKCE).';
  return null;
}
const ocultos = (p: ParamsAuth) => Object.entries(p).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('');

function pagina(titulo: string, cuerpo: string): string {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)} · DealFlow</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b1220;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;padding:20px}
.card{background:#fff;border-radius:18px;max-width:420px;width:100%;padding:28px;box-shadow:0 20px 60px rgba(0,0,0,.35)}
.logo{display:flex;align-items:center;gap:10px;font-weight:800;font-size:18px;margin-bottom:18px}.logo span{display:inline-flex;width:34px;height:34px;border-radius:10px;background:linear-gradient(135deg,#10b981,#3b82f6);color:#fff;align-items:center;justify-content:center}
h1{font-size:20px;margin:0 0 8px}p{color:#475569;font-size:14px;line-height:1.55;margin:0 0 14px}ul{color:#334155;font-size:13.5px;line-height:1.6;padding-left:18px;margin:0 0 16px}
label{display:block;font-size:12.5px;font-weight:700;color:#475569;margin:10px 0 5px}input[type=email],input[type=password]{width:100%;border:1px solid #cbd5e1;border-radius:10px;padding:11px 12px;font-size:14px}
.btn{width:100%;border:0;border-radius:11px;padding:12px;font-size:15px;font-weight:800;cursor:pointer;margin-top:14px}.si{background:#10b981;color:#fff}.no{background:#f1f5f9;color:#334155}
.quien{background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:10px 12px;font-size:13.5px;margin-bottom:12px}.err{background:#fef2f2;color:#b91c1c;border-radius:10px;padding:9px 12px;font-size:13px;margin-bottom:10px}
.mini{font-size:12px;color:#94a3b8;margin-top:14px}a{color:#2563eb}
</style></head><body><div class="card"><div class="logo"><span>D</span>DealFlow</div>${cuerpo}</div></body></html>`;
}
function tiendaDe(u: AuthUser): string {
  if (!u.storeId) return ['ADMIN', 'SUPERADMIN'].includes(u.role) ? 'Equipo DealFlow (todas las tiendas)' : '';
  return (db.prepare('SELECT nombre FROM stores WHERE id = ?').get(u.storeId) as { nombre: string } | undefined)?.nombre || '';
}
/** La persona real de la sesión del panel (si está «dentro» de una tienda como equipo, es el equipo). */
function personaDeSesion(req: Request): AuthUser | null {
  const s = sesionDeCookie(req);
  if (!s) return null;
  if (s.imp) return usuarioDe(s.imp, '');
  return usuarioDe(s.id, s.storeId || '');
}
function paginaPermitir(p: ParamsAuth, u: AuthUser | null, error = ''): string {
  const cli = clienteDe(p.client_id)?.nombre || 'Claude';
  const lista = `<ul><li>Ver tus pedidos, chats, productos, landings y estadísticas.</li><li>Hacer cambios que le pidas (precios, pedidos, bot, landings).</li><li>Lo que le llega a tus clientes (mensajes, despachos, remarketing) siempre te lo pregunta antes.</li></ul>`;
  if (u) {
    return pagina('Conectar', `<h1>Conectar ${esc(cli)} con DealFlow</h1><p>${esc(cli)} podrá trabajar con DealFlow por ti:</p>${lista}
<div class="quien">Entrarás como <b>${esc(u.nombre || u.email)}</b><br>${esc(tiendaDe(u))}</div>${error ? `<div class="err">${esc(error)}</div>` : ''}
<form method="post" action="/oauth/authorize">${ocultos(p)}<input type="hidden" name="accion" value="permitir"><button class="btn si">Permitir</button></form>
<form method="post" action="/oauth/authorize">${ocultos(p)}<input type="hidden" name="accion" value="cancelar"><button class="btn no">Cancelar</button></form>
<p class="mini">¿Otra cuenta? <a href="/oauth/authorize?${new URLSearchParams({ ...p, otra: '1' } as unknown as Record<string, string>).toString()}">Entrar con otro correo</a>. Puedes desconectarlo cuando quieras en DealFlow → Integraciones → Conectar con Claude.</p>`);
  }
  return pagina('Entrar', `<h1>Conectar ${esc(cli)} con DealFlow</h1><p>Entra con tu cuenta de DealFlow para dar acceso:</p>${lista}${error ? `<div class="err">${esc(error)}</div>` : ''}
<form method="post" action="/oauth/authorize">${ocultos(p)}<input type="hidden" name="accion" value="entrar">
<label>Correo</label><input type="email" name="email" required autocomplete="username"><label>Contraseña</label><input type="password" name="password" required autocomplete="current-password">
<button class="btn si">Entrar y permitir</button></form>
<form method="post" action="/oauth/authorize">${ocultos(p)}<input type="hidden" name="accion" value="cancelar"><button class="btn no">Cancelar</button></form>`);
}

mcpRouter.get('/oauth/authorize', (req, res) => {
  const p = leerParams(req.query as Record<string, unknown>);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  const err = validarParams(p);
  if (err) return res.status(400).type('html').send(pagina('Error', `<h1>No se pudo conectar</h1><p>${esc(err)}</p>`));
  if (String(req.query.response_type || 'code') !== 'code') return res.status(400).type('html').send(pagina('Error', '<h1>No se pudo conectar</h1><p>Tipo de respuesta no soportado.</p>'));
  res.type('html').send(paginaPermitir(p, req.query.otra ? null : personaDeSesion(req)));
});

// Freno simple contra adivinar contraseñas: 8 intentos por IP cada 15 minutos.
const intentos = new Map<string, number[]>();
mcpRouter.post('/oauth/authorize', (req, res) => {
  const p = leerParams(req.body || {});
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  const err = validarParams(p);
  if (err) return res.status(400).type('html').send(pagina('Error', `<h1>No se pudo conectar</h1><p>${esc(err)}</p>`));
  const volver = (q: Record<string, string>) => {
    const u = new URL(p.redirect_uri);
    for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
    if (p.state) u.searchParams.set('state', p.state);
    return res.redirect(302, u.toString());
  };
  const accion = String(req.body?.accion || '');
  if (accion === 'cancelar') return volver({ error: 'access_denied', error_description: 'La persona canceló la conexión.' });
  let user: AuthUser | null = null;
  if (accion === 'entrar') {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const marcas = (intentos.get(ip) || []).filter((t) => Date.now() - t < 15 * 60e3);
    if (marcas.length >= 8) return res.status(429).type('html').send(paginaPermitir(p, null, 'Demasiados intentos. Espera unos minutos.'));
    marcas.push(Date.now()); intentos.set(ip, marcas);
    const row = db.prepare('SELECT id, password_hash, store_id FROM users WHERE email = ?').get(String(req.body?.email || '').toLowerCase().trim()) as { id: string; password_hash: string; store_id: string | null } | undefined;
    if (!row || !verifyPassword(String(req.body?.password || ''), row.password_hash)) return res.status(401).type('html').send(paginaPermitir(p, null, 'Correo o contraseña incorrectos.'));
    user = usuarioDe(row.id, row.store_id || '');
    if (!user) return res.status(403).type('html').send(paginaPermitir(p, null, 'Tu cuenta está desactivada o no tiene tienda.'));
  } else if (accion === 'permitir') {
    user = personaDeSesion(req);
    if (!user) return res.type('html').send(paginaPermitir(p, null, 'Tu sesión venció. Entra de nuevo.'));
  } else {
    return res.status(400).type('html').send(pagina('Error', '<h1>No se pudo conectar</h1>'));
  }
  const code = nuevoToken('dfa_');
  db.prepare('DELETE FROM mcp_codigos WHERE expira < ?').run(ahora());
  db.prepare('INSERT INTO mcp_codigos (hash, client_id, user_id, store_id, redirect_uri, challenge, expira) VALUES (?,?,?,?,?,?,?)')
    .run(sha(code), p.client_id, user.id, user.storeId || '', p.redirect_uri, p.code_challenge, ahora() + 600);
  return volver({ code });
});

// ── Tokens ────────────────────────────────────────────────────────────────────────────────────────
function emitir(conexionId: string): { access_token: string; token_type: 'Bearer'; expires_in: number; refresh_token: string; scope: string } {
  const acceso = nuevoToken('dft_'), renovar = nuevoToken('dfr_');
  db.prepare('INSERT INTO mcp_tokens (hash, conexion_id, tipo, expira) VALUES (?,?,?,?)').run(sha(acceso), conexionId, 'acceso', ahora() + DUR_ACCESO);
  db.prepare('INSERT INTO mcp_tokens (hash, conexion_id, tipo, expira) VALUES (?,?,?,?)').run(sha(renovar), conexionId, 'renovar', ahora() + DUR_RENOVAR);
  db.prepare("DELETE FROM mcp_tokens WHERE expira > 0 AND expira < ?").run(ahora());
  return { access_token: acceso, token_type: 'Bearer', expires_in: DUR_ACCESO, refresh_token: renovar, scope: 'dealflow' };
}
const errorToken = (res: Response, error: string, descripcion: string, status = 400) => res.status(status).json({ error, error_description: descripcion });
function clienteDelPedido(req: Request): string {
  const basic = String(req.headers.authorization || '').match(/^Basic\s+(.+)$/i);
  if (basic) { try { return Buffer.from(basic[1], 'base64').toString().split(':')[0]; } catch { /* nada */ } }
  return String(req.body?.client_id || '');
}

mcpRouter.post('/oauth/token', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const b = req.body || {};
  const clientId = clienteDelPedido(req);
  if (b.grant_type === 'authorization_code') {
    const c = db.prepare('SELECT * FROM mcp_codigos WHERE hash = ?').get(sha(String(b.code || ''))) as { client_id: string; user_id: string; store_id: string; redirect_uri: string; challenge: string; expira: number } | undefined;
    db.prepare('DELETE FROM mcp_codigos WHERE hash = ?').run(sha(String(b.code || ''))); // un solo uso
    if (!c || c.expira < ahora()) return errorToken(res, 'invalid_grant', 'El código venció o ya se usó.');
    if (clientId && clientId !== c.client_id) return errorToken(res, 'invalid_grant', 'El código es de otra aplicación.');
    if (b.redirect_uri && String(b.redirect_uri) !== c.redirect_uri) return errorToken(res, 'invalid_grant', 'La dirección de regreso no coincide.');
    const verif = b64url(createHash('sha256').update(String(b.code_verifier || '')).digest());
    if (verif.length !== c.challenge.length || !timingSafeEqual(Buffer.from(verif), Buffer.from(c.challenge))) return errorToken(res, 'invalid_grant', 'La verificación PKCE no coincide.');
    if (!usuarioDe(c.user_id, c.store_id)) return errorToken(res, 'invalid_grant', 'La cuenta ya no está disponible.');
    const id = uid();
    db.prepare("INSERT INTO mcp_conexiones (id, user_id, store_id, client_id, nombre, tipo) VALUES (?,?,?,?,?, 'oauth')").run(id, c.user_id, c.store_id, c.client_id, clienteDe(c.client_id)?.nombre || 'Claude');
    return res.json(emitir(id));
  }
  if (b.grant_type === 'refresh_token') {
    const t = db.prepare(`SELECT t.hash, t.expira, c.id, c.user_id, c.store_id, c.client_id, c.revocada FROM mcp_tokens t JOIN mcp_conexiones c ON c.id = t.conexion_id WHERE t.hash = ? AND t.tipo = 'renovar'`).get(sha(String(b.refresh_token || ''))) as
      { hash: string; expira: number; id: string; user_id: string; store_id: string; client_id: string; revocada: number } | undefined;
    if (!t || t.revocada || t.expira < ahora()) return errorToken(res, 'invalid_grant', 'La conexión venció o fue desconectada. Conecta DealFlow de nuevo.');
    if (clientId && clientId !== t.client_id) return errorToken(res, 'invalid_grant', 'El token es de otra aplicación.');
    if (!usuarioDe(t.user_id, t.store_id)) return errorToken(res, 'invalid_grant', 'La cuenta ya no está disponible.');
    db.prepare('DELETE FROM mcp_tokens WHERE hash = ?').run(t.hash); // rotación
    return res.json(emitir(t.id));
  }
  return errorToken(res, 'unsupported_grant_type', 'Tipo de permiso no soportado.');
});

mcpRouter.post('/oauth/revoke', (req, res) => {
  const t = db.prepare('SELECT conexion_id FROM mcp_tokens WHERE hash = ?').get(sha(String(req.body?.token || ''))) as { conexion_id: string } | undefined;
  if (t) db.prepare('UPDATE mcp_conexiones SET revocada = 1 WHERE id = ?').run(t.conexion_id);
  res.status(200).end();
});

// ── MCP (JSON-RPC) ────────────────────────────────────────────────────────────────────────────────
const INSTRUCCIONES = `DealFlow es la plataforma de ventas por WhatsApp de tiendas online y dropshippers en Colombia (pago contra entrega): un bot con IA atiende los chats, toma el pedido y se despacha con Effi o Dropi.
Cómo trabajar:
- Responde en español claro y sencillo; los montos en pesos colombianos y las horas de Colombia.
- Para «¿cómo voy?» o un reporte, empieza con resumen_tienda y estadisticas. Para «¿dónde se me devuelven los pedidos?», usa devoluciones. El equipo DealFlow empieza el día con alertas_equipo.
- Si una herramienta trae «OJO: este cliente ya devolvió…», díselo a la persona antes de seguir: cada devolución le cuesta el flete.
- Antes de algo que le llega a un cliente final (responder un chat, confirmar, cambiar a Confirmado/Cancelado, despachar, remarketing, publicar una landing, correos de vencimiento) la herramienta te devuelve «necesitaConfirmacion»: muéstrale a la persona qué se va a hacer y espera su «sí» antes de repetir la llamada con confirmado=true. Nunca lo confirmes por tu cuenta.
- Puedes hacer lo mismo que una persona en el panel, siempre con su «sí»: para despachar, cotiza con cotizar_envio, muéstrale las transportadoras con precio y despacha con la que elija (despachar_pedido con «transportadora»). Si Effi no acepta un pedido por una variante sin vincular, revisa y corrige con vincular_effi (o corregir_variante_pedido si el pedido trae una talla/color que no existe) y vuelve a despachar. Para rehacer un envío, anular_envio_effi. Para escribirle a un cliente con una plantilla aprobada (por ejemplo el aviso de oficina con la dirección), enviar_plantilla con la plantilla que la persona elija. Para mandar fotos de un producto (o de su talla/color) o un archivo por el chat, enviar_archivo_chat. Novedades que Effi no unió a un pedido, revisar ya u ocultar: gestionar_novedad. Tallas y colores de un producto: variantes_producto.
- Los pedidos se nombran DF-123. Los chats se buscan por nombre o celular.
- No inventes datos, reseñas ni testimonios. Si algo falla, explica el error tal cual y qué hacer.
- Los mensajes a clientes finales: cortos y simples (qué pasa con su pedido y qué sigue).
- CUIDA EL NÚMERO DE WHATSAPP (si no, Meta lo bloquea): nunca le mandes el mismo mensaje a muchos clientes por chat (para eso está remarketing_enviar, que sale con plantilla aprobada y de a poco); no le insistas a quien no responde; no hagas acciones masivas (cambiar o confirmar decenas de pedidos de golpe) sin que la persona lo pida claro. DealFlow además pone topes: máximo 2 mensajes proactivos por cliente al día, nada de 9 p. m. a 7 a. m., pausa si baja la calidad, 30 acciones por hora que le escriban a clientes y espera entre una y otra. Si un tope frena algo, explícalo; no intentes saltarlo.`;

/** Dueño con varias tiendas: se le dice a Claude cuáles son y cómo cambiar entre ellas (con «tienda»). */
function variasTiendas(user: AuthUser): string {
  const t = tiendasDe(user);
  if (t.length < 2) return '';
  return `\nEsta persona tiene ${t.length} tiendas en DealFlow: ${t.map((x) => x.nombre).join(', ')}. Por defecto se trabaja en ${tiendaDe(user)}; para otra, pon su nombre en «tienda». Si no queda claro de cuál habla, pregúntale antes de cambiar algo.`;
}

const PROMPTS: { name: string; title: string; description: string; arguments?: { name: string; description: string; required?: boolean }[]; equipo?: boolean; texto: (a: Record<string, string>) => string }[] = [
  { name: 'reporte_del_dia', title: 'Reporte del día', description: 'Cómo va la tienda hoy y qué hay pendiente.', texto: () => 'Hazme el reporte de hoy de mi tienda: ventas y pedidos de hoy comparados con la semana, productos más vendidos, pedidos por despachar o sin confirmar, novedades y chats esperando respuesta. Termina con las 3 cosas más importantes que debería hacer ahora.' },
  { name: 'pendientes', title: 'Qué tengo pendiente', description: 'Pedidos, novedades y chats por atender.', texto: () => 'Revisa todo lo pendiente de mi tienda: pedidos confirmados sin despachar, pedidos sin confirmar de los últimos días, novedades y pedidos en oficina, y chats que esperan respuesta o pidieron asesor. Dame una lista ordenada por urgencia y ofréceme resolver cada cosa (sin hacer nada que le llegue a un cliente sin preguntarme).' },
  { name: 'responder_chats', title: 'Ayúdame con los chats', description: 'Lee los chats esperando respuesta y propone respuestas.', texto: () => 'Lee los chats que esperan respuesta y los que pidieron un asesor. Para cada uno dime qué quiere el cliente y propón una respuesta corta. No envíes nada hasta que yo te diga cuál.' },
  { name: 'crear_landing', title: 'Crear una landing', description: 'Crea una página de venta para un producto, con textos que venden.', arguments: [{ name: 'producto', description: 'Nombre del producto del catálogo', required: true }], texto: (a) => `Crea una landing para el producto «${a.producto || ''}». Primero mira el producto con listar_productos, luego escribe textos de venta claros para Colombia (pago contra entrega): titular, frase gancho, descripción corta, 4 beneficios, barra de anuncios y ofertas por cantidad que tengan sentido con el precio. No inventes reseñas ni datos. Déjala en borrador y muéstrame el enlace.` },
  { name: 'producto_desde_link', title: 'Crear un producto desde un link', description: 'Lee el producto del link del proveedor y lo crea con fotos y descripción.', arguments: [{ name: 'link', description: 'Link del producto', required: true }, { name: 'precio', description: 'Precio de venta (opcional)' }], texto: (a) => `Lee este producto con leer_link_producto: ${a.link || ''}. Muéstrame nombre, descripción y fotos que encontraste.${a.precio ? ` Lo voy a vender a ${a.precio}.` : ' Pregúntame a cuánto lo voy a vender.'} Cuando te confirme, créalo con crear_producto con esas fotos y una descripción corta que venda.` },
  { name: 'mejorar_bot', title: 'Mejorar mi bot', description: 'Revisa la configuración del bot y chats recientes y sugiere mejoras.', texto: () => 'Revisa cómo está configurado mi bot (ver_asistente) y lee algunos chats recientes donde no se cerró la venta. Dime qué está fallando y propón reglas o preguntas frecuentes concretas para mejorarlo. No cambies nada hasta que te diga.' },
  { name: 'revisar_devoluciones', title: 'Dónde se me devuelven los pedidos', description: 'Devoluciones por ciudad, producto y transportadora, y qué hacer.', texto: () => 'Analiza las devoluciones de mi tienda de los últimos 60 días con devoluciones: dime en qué ciudades, productos y transportadoras se me devuelve más y qué clientes devuelven seguido. Termina con 3 acciones concretas para bajar las devoluciones (por ejemplo, llamar antes de despachar a ciertas ciudades o cambiar de transportadora). No cambies nada.' },
  { name: 'alertas_del_dia', title: 'Alertas del día (equipo)', description: 'Cuentas por vencer, tiendas sin ventas, números en riesgo y chats sin atender.', equipo: true, texto: () => 'Dame las alertas de hoy del equipo DealFlow con alertas_equipo: cuentas que vencen o vencieron, tiendas pagas sin ventas en la semana, números de WhatsApp en riesgo, chats pasados al equipo sin respuesta y gasto de IA alto. Ordénalas por urgencia y ofréceme qué hacer con cada una (sin enviarle nada a nadie sin preguntarme).' },
  { name: 'cuentas_por_vencer', title: 'Cuentas por vencer (equipo)', description: 'Cuentas de DealFlow que vencen pronto o vencieron.', equipo: true, texto: () => 'Muéstrame las cuentas de DealFlow que vencen hoy, en los próximos 3 días y las vencidas en la última semana, con su plan y ventas del mes. Ofréceme enviarles el recordatorio de vencimiento.' },
];

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
const ok = (id: Rpc['id'], result: unknown) => ({ jsonrpc: '2.0', id: id ?? null, result });
const errRpc = (id: Rpc['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function atender(m: Rpc, user: AuthUser): Promise<unknown | null> {
  const metodo = String(m.method || '');
  if (m.id === undefined || m.id === null) return null; // notificación: sin respuesta
  const equipo = ['ADMIN', 'SUPERADMIN'].includes(user.role);
  switch (metodo) {
    case 'initialize': {
      const pedido = String(m.params?.protocolVersion || '');
      return ok(m.id, {
        protocolVersion: PROTOCOLOS.includes(pedido) ? pedido : PROTOCOLOS[0],
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
        serverInfo: { name: 'dealflow', title: 'DealFlow', version: VERSION_SERVIDOR },
        instructions: `${INSTRUCCIONES}\nConectado como ${user.nombre || user.email}${user.storeId ? ` · tienda ${tiendaDe(user)}` : ' · equipo DealFlow (usa «tienda» para trabajar en una tienda)'}.${variasTiendas(user)}`,
      });
    }
    case 'ping': return ok(m.id, {});
    case 'tools/list':
      return ok(m.id, {
        tools: herramientasPara(user).map((h) => ({
          name: h.nombre, title: h.titulo, description: h.descripcion, inputSchema: esquemaDe(h, user),
          annotations: { title: h.titulo, readOnlyHint: h.tipo === 'leer', destructiveHint: h.tipo === 'cliente', idempotentHint: h.tipo === 'leer', openWorldHint: h.tipo === 'cliente' },
        })),
      });
    case 'tools/call': {
      const nombre = String(m.params?.name || '');
      const args = (m.params?.arguments && typeof m.params.arguments === 'object' ? m.params.arguments : {}) as Record<string, unknown>;
      const r = await ejecutarHerramienta(nombre, args, { user, via: 'mcp' });
      const texto = r.ok ? JSON.stringify(r.resultado, null, 1) : r.error;
      return ok(m.id, { content: [{ type: 'text', text: texto.length > 90_000 ? texto.slice(0, 90_000) + '\n…(recortado)' : texto }], isError: !r.ok });
    }
    case 'prompts/list':
      return ok(m.id, { prompts: PROMPTS.filter((p) => !p.equipo || equipo).map((p) => ({ name: p.name, title: p.title, description: p.description, arguments: p.arguments || [] })) });
    case 'prompts/get': {
      const p = PROMPTS.find((x) => x.name === m.params?.name && (!x.equipo || equipo));
      if (!p) return errRpc(m.id, -32602, 'Ese atajo no existe.');
      const a = (m.params?.arguments || {}) as Record<string, string>;
      return ok(m.id, { description: p.description, messages: [{ role: 'user', content: { type: 'text', text: p.texto(a) } }] });
    }
    case 'resources/list': return ok(m.id, { resources: [] });
    case 'resources/templates/list': return ok(m.id, { resourceTemplates: [] });
    default: return errRpc(m.id, -32601, `Método no soportado: ${metodo}`);
  }
}

mcpRouter.post(['/mcp', '/mcp/:n([2-9])'], async (req, res) => {
  const quien = autenticar(req);
  if (!quien) {
    res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${baseUrl(req)}/.well-known/oauth-protected-resource${rutaMcp(req)}"`);
    return res.status(401).json(errRpc(null, -32001, 'Conecta tu cuenta de DealFlow para usar este conector.'));
  }
  const cuerpo = req.body;
  const mensajes: Rpc[] = Array.isArray(cuerpo) ? cuerpo : [cuerpo || {}];
  const respuestas = (await Promise.all(mensajes.map((m) => atender(m, quien.user).catch((e) => errRpc(m.id, -32603, (e as Error)?.message || 'Error interno'))))).filter((x) => x !== null);
  if (!respuestas.length) return res.status(202).end();
  res.setHeader('Cache-Control', 'no-store');
  res.json(Array.isArray(cuerpo) ? respuestas : respuestas[0]);
});
mcpRouter.get(['/mcp', '/mcp/:n([2-9])'], (_req, res) => res.status(405).set('Allow', 'POST').json(errRpc(null, -32000, 'Usa POST.')));
mcpRouter.delete(['/mcp', '/mcp/:n([2-9])'], (_req, res) => res.status(405).set('Allow', 'POST').end());

// ── Panel: «Conectar con Claude» (conexiones y claves) ──────────────────────────────────────────
/**
 * Vista «tienda» (Integraciones): lo que ve el CLIENTE. Solo las funciones de la tienda, las conexiones
 * del dueño y lo que la IA hizo en esa tienda. Si el equipo DealFlow entró a la tienda, ve lo mismo que el
 * cliente. Vista «equipo» (Administración → Claude y SKY): la persona real con todas sus funciones.
 */
const personaDeVista = (req: Request) => {
  const u = req.user!;
  const tienda = req.query.vista === 'tienda' || req.body?.vista === 'tienda';
  return { tienda, persona: tienda ? u.id : u.imp || u.id, storeId: tienda ? u.storeId || '' : u.imp ? '' : u.storeId || '' };
};
mcpRouter.get('/api/conector', requireAuth, (req, res) => {
  const u = req.user!;
  const v = personaDeVista(req);
  if (v.tienda && !u.storeId) return res.status(400).json({ error: 'Entra a una tienda para ver esto.' });
  const filas = db.prepare(`SELECT c.id, c.nombre, c.tipo, c.creado, c.ultimo_uso, c.usos, c.store_id, s.nombre tienda FROM mcp_conexiones c LEFT JOIN stores s ON s.id = c.store_id
    WHERE c.user_id = ? AND c.revocada = 0 ${v.tienda ? 'AND c.store_id = ?' : ''} ORDER BY COALESCE(c.ultimo_uso, c.creado) DESC`).all(...(v.tienda ? [v.persona, v.storeId] : [v.persona])) as Record<string, unknown>[];
  const acciones = (v.tienda
    ? db.prepare(`SELECT via, herramienta, ok, detalle, created_at FROM ia_acciones WHERE store_id = ? ORDER BY id DESC LIMIT 30`).all(v.storeId)
    : db.prepare(`SELECT via, herramienta, ok, detalle, created_at FROM ia_acciones WHERE user_id = ? ORDER BY id DESC LIMIT 30`).all(v.persona)) as Record<string, unknown>[];
  const quien = usuarioDe(v.persona, v.storeId) || u;
  const herramientas = herramientasPara(quien).filter((h) => !v.tienda || h.alcance === 'tienda');
  res.json({ url: `${baseUrl(req)}/mcp`, conexiones: filas, acciones, herramientas: herramientas.map((h) => ({ nombre: h.nombre, titulo: h.titulo, tipo: h.tipo, alcance: h.alcance })), comoEquipo: !!(v.tienda && u.imp) });
});
mcpRouter.post('/api/conector/claves', requireAuth, (req, res) => {
  const u = req.user!;
  const v = personaDeVista(req);
  if (v.tienda && u.imp) return res.status(403).json({ error: 'Entraste como equipo DealFlow: las claves de la tienda las crea el dueño desde su cuenta. Las tuyas, en Administración → Claude y SKY.' });
  const real = v.persona;
  const store = v.storeId;
  if (!usuarioDe(real, store)) return res.status(403).json({ error: 'Tu cuenta no puede crear claves.' });
  const n = (db.prepare('SELECT COUNT(*) n FROM mcp_conexiones WHERE user_id = ? AND tipo = ? AND revocada = 0').get(real, 'clave') as { n: number }).n;
  if (n >= 10) return res.status(400).json({ error: 'Ya tienes 10 claves. Borra alguna antes de crear otra.' });
  const id = uid();
  const clave = nuevoToken('dfk_');
  db.prepare("INSERT INTO mcp_conexiones (id, user_id, store_id, nombre, tipo) VALUES (?,?,?,?, 'clave')").run(id, real, store, String(req.body?.nombre || 'Clave de conexión').slice(0, 60));
  db.prepare("INSERT INTO mcp_tokens (hash, conexion_id, tipo, expira) VALUES (?,?, 'clave', 0)").run(sha(clave), id);
  res.json({ id, clave });
});
mcpRouter.delete('/api/conector/:id', requireAuth, (req, res) => {
  const real = personaDeVista(req).persona;
  const r = db.prepare('UPDATE mcp_conexiones SET revocada = 1 WHERE id = ? AND user_id = ?').run(req.params.id, real);
  if (!r.changes) return res.status(404).json({ error: 'Conexión no encontrada.' });
  db.prepare('DELETE FROM mcp_tokens WHERE conexion_id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ── Reporte de cada mañana (interruptor del panel) ──────────────────────────────────────────────
mcpRouter.get('/api/reporte-diario', requireAuth, async (req, res) => {
  if (!req.user!.storeId) return res.status(400).json({ error: 'Entra a una tienda.' });
  const R = await import('./reporteDiario.js');
  res.json({ activo: R.reporteActivo(req.user!.storeId), reporte: R.armarReporte(req.user!.storeId) });
});
mcpRouter.put('/api/reporte-diario', requireAuth, async (req, res) => {
  if (!req.user!.storeId) return res.status(400).json({ error: 'Entra a una tienda.' });
  const { esDuenoDeTienda } = await import('./auth.js');
  if (!req.user!.imp && !esDuenoDeTienda(req.user)) return res.status(403).json({ error: 'Solo el dueño de la tienda puede cambiar esto.' });
  const R = await import('./reporteDiario.js');
  R.activarReporte(req.user!.storeId, req.body?.activo === true);
  if (req.body?.probar === true) await R.enviarReporte(req.user!.storeId);
  res.json({ activo: R.reporteActivo(req.user!.storeId) });
});

// ── Guía pública: /claude (para compartir con las tiendas) ──────────────────────────────────────
mcpRouter.get('/claude', (req, res) => {
  const url = `${baseUrl(req)}/mcp`;
  res.setHeader('Cache-Control', 'public, max-age=600');
  res.type('html').send(pagina('Usa DealFlow desde Claude', `<h1>Usa DealFlow desde Claude</h1>
<p>Gratis para tu tienda: conecta DealFlow a Claude y pregúntale por tus ventas, pedidos y chats, o pídele que despache, responda, cambie precios o cree landings. Lo que le llega a tus clientes siempre te lo pregunta antes.</p>
<label>Dirección del conector</label><div class="quien" style="font-family:ui-monospace,monospace;word-break:break-all">${esc(url)}</div>
<ul><li>En Claude abre <b>Configuración → Conectores</b>.</li><li>Toca <b>Agregar conector personalizado</b>, ponle <b>DealFlow</b> y pega la dirección.</li><li>Toca <b>Conectar</b>, entra con tu cuenta de DealFlow y da <b>Permitir</b>.</li><li>En un chat nuevo pregúntale: «¿cómo voy hoy?».</li></ul>
<p class="mini">Puedes desconectarlo cuando quieras en DealFlow → Integraciones. Para Claude Code o apps sin «Permitir», crea una clave en ese mismo lugar.</p>`));
});
