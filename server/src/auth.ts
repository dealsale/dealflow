import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db.js';

const JWT_SECRET = process.env.JWT_SECRET || 'cambia-esto-en-produccion';
const COOKIE = 'df_token';

export interface AuthUser {
  id: string;
  email: string;
  nombre: string;
  role: 'VENDEDOR' | 'ADMIN' | 'SUPERADMIN' | 'SOPORTE' | 'MARKETING';
  storeId: string | null;
  /** Si el admin está "entrando" a una tienda (impersonando), aquí va su id para poder volver. */
  imp?: string;
  /** Foto de perfil (URL), opcional. */
  foto?: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export const hashPassword = (p: string) => bcrypt.hashSync(p, 10);
export const verifyPassword = (p: string, hash: string) => bcrypt.compareSync(p, hash);

/**
 * Dominio de la cookie de sesión. Para que las MISMAS credenciales sirvan en
 * todos los subdominios (ad.dealflow.sbs, academy.dealflow.sbs, …) la cookie se
 * emite en el dominio padre `.dealflow.sbs`. En la URL de Railway o en localhost
 * queda host-only (undefined), para no romper nada. Se puede forzar con COOKIE_DOMAIN.
 */
function cookieDomain(host?: string): string | undefined {
  // Solo se emite en un dominio padre si se pide EXPRESAMENTE con COOKIE_DOMAIN
  // (p. ej. ".dealflow.sbs" para compartir sesión con academy.*). Por defecto la
  // cookie es host-only (comportamiento de siempre), para no romper el login.
  const explicit = process.env.COOKIE_DOMAIN;
  if (!explicit) return undefined;
  const h = String(host || '').toLowerCase().split(':')[0];
  const base = explicit.replace(/^\./, '');
  // Solo aplica el dominio si el host actual pertenece a él (si no, host-only).
  return h === base || h.endsWith('.' + base) ? explicit : undefined;
}

export function setAuthCookie(res: Response, user: AuthUser, host?: string) {
  // jwt.verify() deja las claims estándar (iat/exp/nbf) dentro del objeto user.
  // Si reenviamos ese objeto a jwt.sign() con expiresIn, lanza:
  //   "Bad options.expiresIn option the payload already has an exp property".
  // Pasaba al crear/cambiar de tienda o editar el perfil (spread de req.user),
  // rompiendo esas acciones con un 500. Quitamos las claims antes de firmar.
  const { iat, exp, nbf, ...limpio } = user as AuthUser & { iat?: number; exp?: number; nbf?: number };
  void iat; void exp; void nbf;
  const token = jwt.sign(limpio, JWT_SECRET, { expiresIn: '30d' });
  // La pestaña que hizo esta petición pasa a ser de esta tienda (ver «pestaña de otra tienda»).
  try { res.setHeader('X-DF-Tienda-Cambio', limpio.storeId || ''); } catch { /* respuesta ya enviada */ }
  const dom = cookieDomain(host);
  // Auto-sanación: si NO usamos dominio padre, borramos cualquier cookie de
  // sesión con dominio padre que haya quedado de un deploy anterior. Dos cookies
  // con el mismo nombre (una host-only y otra de dominio) pueden romper el login.
  if (!dom) {
    for (const d of ['.dealflow.sbs', '.zennku.sbs']) {
      try { res.clearCookie(COOKIE, { domain: d }); } catch { /* ignore */ }
    }
  }
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 30 * 24 * 3600 * 1000,
    domain: dom,
  });
}

/** Nombre de la cookie de sesión (la usan las herramientas de IA para llamar a la API interna). */
export const COOKIE_SESION = COOKIE;
/** Sesión interna de 10 minutos para que el conector de Claude y SKY usen la API con los permisos de esa persona. */
export function tokenInterno(user: AuthUser): string {
  const { iat, exp, nbf, ...limpio } = user as AuthUser & { iat?: number; exp?: number; nbf?: number };
  void iat; void exp; void nbf;
  return jwt.sign(limpio, JWT_SECRET, { expiresIn: '10m' });
}

export function clearAuthCookie(res: Response, host?: string) {
  try { res.setHeader('X-DF-Tienda-Cambio', ''); } catch { /* respuesta ya enviada */ }
  res.clearCookie(COOKIE, { domain: cookieDomain(host) });
}

/** Lo que cambia de tienda (entrar, salir, cambiar, iniciar sesión) se permite desde cualquier pestaña. */
const CAMBIAN_TIENDA = /^\/api\/(auth\/|cambiar-tienda\/|crear-tienda$|admin\/stores\/[^/]+\/impersonate$|superadmin\/biblioteca\/(entrar$|[^/]+\/editar$))/;

/** La sesión del panel (cookie) de esta petición, o null. Para páginas que no son de la API (permitir el conector de Claude). */
export function sesionDeCookie(req: Request): AuthUser | null {
  const token = req.cookies?.[COOKIE];
  if (!token) return null;
  try { return jwt.verify(token, JWT_SECRET) as AuthUser; } catch { return null; }
}
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.[COOKIE];
  if (!token) return res.status(401).json({ error: 'Inicia sesión para continuar.' });
  try {
    req.user = jwt.verify(token, JWT_SECRET) as AuthUser;
  } catch {
    return res.status(401).json({ error: 'Tu sesión venció. Vuelve a iniciar sesión.' });
  }
  // Equipo DealFlow: si al usuario lo eliminaron o le cambiaron el rol, su sesión deja de valer.
  if (req.user.role === 'ADMIN' || req.user.role === 'SOPORTE' || req.user.role === 'MARKETING') {
    const u = db.prepare('SELECT role FROM users WHERE id = ?').get(req.user.id) as { role: string } | undefined;
    if (!u || u.role !== req.user.role) return res.status(401).json({ error: 'Tu cuenta cambió o ya no existe. Vuelve a iniciar sesión.' });
  }
  if (req.user.role === 'VENDEDOR') {
    const store = db.prepare('SELECT activa FROM stores WHERE id = ?').get(req.user.storeId) as { activa: number } | undefined;
    if (!store) return res.status(401).json({ error: 'Tu cuenta ya no existe.' });
    if (!store.activa) return res.status(403).json({ error: 'Tu cuenta está desactivada. Escríbenos para reactivarla.' });
  }
  // Pestaña de otra tienda: la sesión (la cookie) es UNA para todas las pestañas. Si en otra
  // pestaña se entró a otra tienda, esta pestaña sigue mostrando la anterior pero sus cambios
  // caerían en la nueva. Cada pestaña manda la tienda que tiene cargada (X-DF-Tienda): si no
  // coincide con la de la sesión, NO se guarda nada y la pestaña pide recargar.
  const actual = req.user.storeId || '';
  res.setHeader('X-DF-Sesion-Tienda', actual);
  const pestana = req.headers['x-df-tienda'];
  if (typeof pestana === 'string' && req.method !== 'GET' && req.method !== 'HEAD' && pestana !== actual && !CAMBIAN_TIENDA.test(req.originalUrl.split('?')[0])) {
    return res.status(409).json({ error: 'Esta pestaña es de otra tienda: en otra pestaña entraste a una tienda distinta. Recarga esta página antes de guardar (no se guardó nada).', otraTienda: true });
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  // El superadmin también puede usar todo lo del admin.
  if (req.user?.role !== 'ADMIN' && req.user?.role !== 'SUPERADMIN') return res.status(403).json({ error: 'Solo el equipo DealFlow puede entrar aquí.' });
  next();
}

/** Todo el equipo DealFlow, incluido Soporte (que solo entra a Soporte en vivo y Trazabilidad). */
export function requireEquipo(req: Request, res: Response, next: NextFunction) {
  if (!['ADMIN', 'SUPERADMIN', 'SOPORTE'].includes(req.user?.role || '')) return res.status(403).json({ error: 'Solo el equipo DealFlow puede entrar aquí.' });
  next();
}

export function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== 'SUPERADMIN') return res.status(403).json({ error: 'Solo el superadmin puede entrar aquí.' });
  next();
}

export function requireStore(req: Request, res: Response, next: NextFunction) {
  if (!req.user?.storeId) return res.status(403).json({ error: 'Tu usuario no tiene tienda asignada.' });
  next();
}

/** El dueño de la tienda es el usuario cuyo correo coincide con el de la tienda. */
export function esDuenoDeTienda(user?: AuthUser): boolean {
  if (!user?.storeId) return false;
  const s = db.prepare('SELECT correo, owner_user_id FROM stores WHERE id = ?').get(user.storeId) as { correo: string; owner_user_id: string | null } | undefined;
  if (!s) return false;
  // Es dueño si la tienda lo marca como owner (fuente de verdad), o —compatibilidad—
  // si su correo coincide con el de la tienda y es VENDEDOR (no un agente).
  return s.owner_user_id === user.id || (user.role === 'VENDEDOR' && s.correo === user.email);
}

/** Solo el dueño de la tienda (no los agentes) puede pasar. */
export function requireOwner(req: Request, res: Response, next: NextFunction) {
  if (!esDuenoDeTienda(req.user)) return res.status(403).json({ error: 'Solo el dueño de la tienda puede hacer esto.' });
  next();
}
