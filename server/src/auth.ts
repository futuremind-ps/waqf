import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Db } from './db.js';

const SECRET = process.env.JWT_SECRET || 'waqf-dev-secret-change-me';
export function hashPassword(p: string): string {
  const s = randomBytes(16).toString('hex');
  return `${s}:${scryptSync(p, s, 64).toString('hex')}`;
}
export function verifyPassword(p: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const c = scryptSync(p, salt, 64);
  const e = Buffer.from(hash, 'hex');
  return c.length === e.length && timingSafeEqual(c, e);
}
const b64 = (s: string) => Buffer.from(s).toString('base64url');
export function signToken(userId: number): string {
  const h = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const p = b64(JSON.stringify({ sub: userId, iat: now, exp: now + 7 * 86400 }));
  return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`;
}
export function verifyToken(token: string): number | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, p, sig] = parts;
  const expected = createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url');
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const d = JSON.parse(Buffer.from(p, 'base64url').toString()) as { sub: number; exp: number };
    return d.exp < Math.floor(Date.now() / 1000) ? null : d.sub;
  } catch { return null; }
}
export interface AuthedRequest extends Request { userId?: number; fundId?: number; fundName?: string }
export function requireAuth(db: Db) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const header = req.headers.authorization || '';
    const userId = header.startsWith('Bearer ') ? verifyToken(header.slice(7)) : null;
    if (!userId) { res.status(401).json({ error: 'غير مصرّح — سجّل الدخول أولًا' }); return; }
    const row = db.prepare('SELECT name FROM users WHERE id=?').get(userId) as { name: string } | undefined;
    if (!row) { res.status(401).json({ error: 'الحساب غير موجود' }); return; }
    req.userId = userId; req.fundId = userId; req.fundName = row.name;
    next();
  };
}
export function randomCode(prefix: string, len = 6): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  const bytes = randomBytes(len);
  for (let i = 0; i < len; i++) out += alphabet[bytes[i] % alphabet.length];
  return `${prefix}-${out}`;
}
