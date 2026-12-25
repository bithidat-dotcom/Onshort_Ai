import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface StoredAuthUser {
  uid: string;
  username: string;
  displayName: string;
  passwordSalt: string;
  passwordHash: string;
  bookmarks: string[];
  createdAt: number;
  updatedAt: number;
}

export interface PublicAuthUser {
  uid: string;
  username: string;
  displayName: string;
  bookmarks: string[];
  createdAt: number;
}

const DATA_ROOT = path.resolve(process.cwd(), 'data');
const USERS_FILE = path.join(DATA_ROOT, 'users.json');
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const USERNAME_PATTERN = /^[a-z0-9._-]{3,32}$/;

const AUTH_SECRET =
  process.env.ONSHORT_AUTH_SECRET ||
  process.env.ONSHORT_VAULT_SECRET ||
  crypto
    .createHash('sha256')
    .update(`${process.cwd()}:onshort-auth-secret-v1`)
    .digest('hex');

function ensureUsersFile(): boolean {
  try {
    fs.mkdirSync(DATA_ROOT, { recursive: true });
    return true;
  } catch {
    return false;
  }
}

function readUsers(): StoredAuthUser[] {
  if (!ensureUsersFile() || !fs.existsSync(USERS_FILE)) return [];
  try {
    const raw = fs.readFileSync(USERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredAuthUser[]) : [];
  } catch {
    return [];
  }
}

function writeUsers(users: StoredAuthUser[]): boolean {
  if (!ensureUsersFile()) return false;
  try {
    const tmp = `${USERS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(users, null, 2), 'utf8');
    fs.renameSync(tmp, USERS_FILE);
    return true;
  } catch {
    return false;
  }
}

export function normalizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().replace(/\s+/g, '_');
}

export function validateCredentialsInput(usernameRaw: unknown, passwordRaw: unknown): {
  ok: boolean;
  username: string;
  password: string;
  error?: string;
} {
  const username = normalizeUsername(usernameRaw);
  const password = typeof passwordRaw === 'string' ? passwordRaw : '';

  if (!username || !USERNAME_PATTERN.test(username)) {
    return {
      ok: false,
      username,
      password,
      error: 'Username must be 3–32 characters using letters, numbers, ".", "_", or "-".',
    };
  }
  if (password.trim().length < 4 || password.length > 128) {
    return {
      ok: false,
      username,
      password,
      error: 'Password must be between 4 and 128 characters.',
    };
  }
  return { ok: true, username, password };
}

function hashPassword(password: string, saltHex: string): string {
  return crypto.scryptSync(password, saltHex, 64).toString('hex');
}

function verifyPasswordHash(password: string, saltHex: string, expectedHex: string): boolean {
  try {
    const derived = crypto.scryptSync(password, saltHex, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function signSessionToken(uid: string, username: string, displayName: string): string {
  const exp = Date.now() + TOKEN_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ uid, username, displayName, exp }), 'utf8').toString(
    'base64url'
  );
  const sig = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(
  token: string | undefined | null
): { uid: string; username: string; displayName: string; exp: number } | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', AUTH_SECRET)
    .update(payload)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid?: string;
      username?: string;
      displayName?: string;
      exp?: number;
    };
    if (!parsed.uid || !parsed.username || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return {
      uid: parsed.uid,
      username: parsed.username,
      displayName: parsed.displayName || parsed.username,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

function toPublicUser(u: StoredAuthUser): PublicAuthUser {
  return {
    uid: u.uid,
    username: u.username,
    displayName: u.displayName,
    bookmarks: Array.isArray(u.bookmarks) ? u.bookmarks : [],
    createdAt: u.createdAt,
  };
}

export function registerAccount(params: {
  username: unknown;
  password: unknown;
  displayName?: unknown;
}): { status: number; user?: PublicAuthUser; token?: string; error?: string; code?: string } {
  const checked = validateCredentialsInput(params.username, params.password);
  if (!checked.ok) {
    return { status: 400, error: checked.error, code: 'INVALID_INPUT' };
  }

  const users = readUsers();
  const existing = users.find((u) => u.username === checked.username);
  if (existing) {
    return {
      status: 409,
      error: `Username "${checked.username}" already exists. Sign in instead.`,
      code: 'USERNAME_TAKEN',
    };
  }

  const now = Date.now();
  const uid = `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const rawDisplay =
    typeof params.displayName === 'string' && params.displayName.trim()
      ? params.displayName.trim().slice(0, 48)
      : checked.username;
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPassword(checked.password, salt);

  const created: StoredAuthUser = {
    uid,
    username: checked.username,
    displayName: rawDisplay,
    passwordSalt: salt,
    passwordHash,
    bookmarks: [],
    createdAt: now,
    updatedAt: now,
  };

  writeUsers([created, ...users]);
  const token = signSessionToken(created.uid, created.username, created.displayName);
  return { status: 201, user: toPublicUser(created), token };
}

export function loginAccount(params: {
  username: unknown;
  password: unknown;
}): { status: number; user?: PublicAuthUser; token?: string; error?: string; code?: string } {
  const checked = validateCredentialsInput(params.username, params.password);
  if (!checked.ok) {
    return { status: 400, error: checked.error, code: 'INVALID_INPUT' };
  }

  const users = readUsers();
  const found = users.find((u) => u.username === checked.username);
  if (!found) {
    return {
      status: 404,
      error: `No account found for "@${checked.username}". Create a new account below.`,
      code: 'USER_NOT_FOUND',
    };
  }

  if (!verifyPasswordHash(checked.password, found.passwordSalt, found.passwordHash)) {
    return {
      status: 401,
      error: 'Incorrect password. Please try again.',
      code: 'WRONG_PASSWORD',
    };
  }

  const token = signSessionToken(found.uid, found.username, found.displayName);
  return { status: 200, user: toPublicUser(found), token };
}

export function getAccountByToken(token: string | undefined | null): PublicAuthUser | null {
  const decoded = verifySessionToken(token);
  if (!decoded) return null;
  const users = readUsers();
  const found = users.find((u) => u.uid === decoded.uid);
  if (found) return toPublicUser(found);
  return {
    uid: decoded.uid,
    username: decoded.username,
    displayName: decoded.displayName,
    bookmarks: [],
    createdAt: Date.now(),
  };
}

export function toggleUserBookmark(
  token: string | undefined | null,
  videoId: string,
  shouldSave: boolean
): { ok: boolean; bookmarks?: string[] } {
  const decoded = verifySessionToken(token);
  if (!decoded || !videoId) return { ok: false };
  const users = readUsers();
  const idx = users.findIndex((u) => u.uid === decoded.uid);
  if (idx < 0) return { ok: false };
  const current = new Set(Array.isArray(users[idx].bookmarks) ? users[idx].bookmarks : []);
  if (shouldSave) current.add(videoId);
  else current.delete(videoId);
  const nextBookmarks = Array.from(current).slice(0, 200);
  users[idx] = { ...users[idx], bookmarks: nextBookmarks, updatedAt: Date.now() };
  writeUsers(users);
  return { ok: true, bookmarks: nextBookmarks };
}
