// Autenticação: senhas com scrypt, sessões em memória, bloqueio por tentativas.

import crypto from 'node:crypto';

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 horas
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  const [alg, saltHex, hashHex] = String(stored).split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

export function randomPassword(len = 14) {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[crypto.randomInt(alphabet.length)];
  return out;
}

export class Sessions {
  constructor() {
    this.map = new Map(); // tokenHash -> { userId, exp }
  }
  static hash(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
  }
  create(userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    this.map.set(Sessions.hash(token), { userId, exp: Date.now() + SESSION_TTL_MS });
    return token;
  }
  get(token) {
    if (!token) return null;
    const key = Sessions.hash(token);
    const s = this.map.get(key);
    if (!s) return null;
    if (s.exp < Date.now()) {
      this.map.delete(key);
      return null;
    }
    return s;
  }
  destroy(token) {
    if (token) this.map.delete(Sessions.hash(token));
  }
  destroyAllFor(userId) {
    for (const [k, s] of this.map) if (s.userId === userId) this.map.delete(k);
  }
  ttlSeconds() {
    return SESSION_TTL_MS / 1000;
  }
}

export class LoginLimiter {
  constructor() {
    this.fails = new Map(); // chave -> { n, until }
  }
  key(ip, user) {
    return `${ip}|${String(user).toLowerCase()}`;
  }
  isLocked(ip, user) {
    const f = this.fails.get(this.key(ip, user));
    return !!f && f.until > Date.now();
  }
  fail(ip, user) {
    const k = this.key(ip, user);
    const f = this.fails.get(k) || { n: 0, until: 0 };
    f.n += 1;
    if (f.n >= MAX_FAILS) {
      f.until = Date.now() + LOCK_MS;
      f.n = 0;
    }
    this.fails.set(k, f);
  }
  success(ip, user) {
    this.fails.delete(this.key(ip, user));
  }
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
