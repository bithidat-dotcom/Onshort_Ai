import { resolveApiUrl } from './apiConfig';
import { validateAuthCredentials } from './authValidation';

export interface CustomUser {
  uid: string;
  username: string;
  displayName: string;
  bookmarks?: string[];
  createdAt: number;
}

interface StoredLocalCredential {
  uid: string;
  username: string;
  displayName: string;
  saltHex: string;
  hashHex: string;
  createdAt: number;
}

const AUTH_SESSION_KEY = 'onshort_auth_session_v2';
const LOCAL_REGISTRY_KEY = 'onshort_local_accounts_v2';
const LEGACY_AUTH_KEY = 'onshort_custom_user_v1';

interface StoredSession {
  user: CustomUser;
  token: string;
}

function readSession(): StoredSession | null {
  try {
    if (typeof window === 'undefined') return null;
    window.localStorage.removeItem(LEGACY_AUTH_KEY);
    const raw = window.localStorage.getItem(AUTH_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (parsed?.user?.uid && parsed?.user?.username) {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeSession(session: StoredSession): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore
  }
}

export function getStoredUser(): CustomUser | null {
  return readSession()?.user ?? null;
}

export function getStoredAuthToken(): string | null {
  return readSession()?.token ?? null;
}

export function clearStoredUser(): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(AUTH_SESSION_KEY);
    window.localStorage.removeItem(LEGACY_AUTH_KEY);
  } catch {
    // ignore
  }
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hashBuf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function readLocalRegistry(): StoredLocalCredential[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_REGISTRY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredLocalCredential[]) : [];
  } catch {
    return [];
  }
}

function writeLocalRegistry(items: StoredLocalCredential[]): void {
  try {
    window.localStorage.setItem(LOCAL_REGISTRY_KEY, JSON.stringify(items));
  } catch {
    // ignore
  }
}

async function upsertLocalCredential(username: string, password: string, user: CustomUser): Promise<void> {
  const list = readLocalRegistry();
  const saltHex = Array.from(crypto.getRandomValues(new Uint8Array(12)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const hashHex = await sha256Hex(`${saltHex}:${password}`);
  const entry: StoredLocalCredential = {
    uid: user.uid,
    username,
    displayName: user.displayName,
    saltHex,
    hashHex,
    createdAt: user.createdAt,
  };
  writeLocalRegistry([entry, ...list.filter((i) => i.username !== username)]);
}

async function verifyOrCreateLocalFallback(
  mode: 'login' | 'register',
  username: string,
  displayName: string,
  password: string
): Promise<{ user: CustomUser; token: string }> {
  const list = readLocalRegistry();
  const existing = list.find((i) => i.username === username);

  if (mode === 'register') {
    if (existing) {
      throw new Error(`Username "${username}" already exists. Sign in instead.`);
    }
    const uid = `usr_${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
    const user: CustomUser = {
      uid,
      username,
      displayName: displayName || username,
      bookmarks: [],
      createdAt: Date.now(),
    };
    await upsertLocalCredential(username, password, user);
    const token = `local.${uid}`;
    writeSession({ user, token });
    return { user, token };
  }

  if (!existing) {
    const err = new Error(`No account found for "@${username}". Create a new account below.`);
    (err as Error & { code?: string }).code = 'USER_NOT_FOUND';
    throw err;
  }

  const candidateHash = await sha256Hex(`${existing.saltHex}:${password}`);
  if (candidateHash !== existing.hashHex) {
    throw new Error('Incorrect password. Please try again.');
  }

  const user: CustomUser = {
    uid: existing.uid,
    username: existing.username,
    displayName: existing.displayName,
    bookmarks: [],
    createdAt: existing.createdAt,
  };
  const token = `local.${user.uid}`;
  writeSession({ user, token });
  return { user, token };
}

export async function loginWithUsernamePassword(
  usernameRaw: string,
  password: string
): Promise<CustomUser> {
  const checked = validateAuthCredentials(usernameRaw, password);
  if (!checked.valid) {
    throw new Error(checked.error || 'Invalid credentials.');
  }

  try {
    const resp = await fetch(resolveApiUrl('/api/auth/login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: checked.username, password }),
    });

    if (resp.status === 404) {
      const data = await resp.json().catch(() => ({}));
      if (data?.code === 'USER_NOT_FOUND') {
        // Check local verified registry in case server is stateless serverless (/tmp cold start)
        const localHit = readLocalRegistry().find((i) => i.username === checked.username);
        if (localHit) {
          const out = await verifyOrCreateLocalFallback('login', checked.username, checked.username, password);
          return out.user;
        }
        const err = new Error(data?.error || `No account found for "@${checked.username}".`);
        (err as Error & { code?: string }).code = 'USER_NOT_FOUND';
        throw err;
      }
      // Route missing (404 HTML) -> local verified fallback
      const out = await verifyOrCreateLocalFallback('login', checked.username, checked.username, password);
      return out.user;
    }

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const err = new Error(data?.error || 'Incorrect username or password.');
      (err as Error & { code?: string }).code = data?.code;
      throw err;
    }

    const user = data.user as CustomUser;
    const token = String(data.token || '');
    writeSession({ user, token });
    await upsertLocalCredential(checked.username, password, user);
    return user;
  } catch (err) {
    if (err instanceof TypeError) {
      const out = await verifyOrCreateLocalFallback('login', checked.username, checked.username, password);
      return out.user;
    }
    throw err;
  }
}

export async function registerWithUsernamePassword(
  usernameRaw: string,
  password: string,
  displayName?: string
): Promise<CustomUser> {
  const checked = validateAuthCredentials(usernameRaw, password);
  if (!checked.valid) {
    throw new Error(checked.error || 'Invalid credentials.');
  }
  const cleanDisplay = (displayName || usernameRaw).trim().slice(0, 48) || checked.username;

  try {
    const resp = await fetch(resolveApiUrl('/api/auth/register'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: checked.username,
        password,
        displayName: cleanDisplay,
      }),
    });

    if (resp.status === 404) {
      const out = await verifyOrCreateLocalFallback('register', checked.username, cleanDisplay, password);
      return out.user;
    }

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data?.error || 'Could not create account.');
    }

    const user = data.user as CustomUser;
    const token = String(data.token || '');
    writeSession({ user, token });
    await upsertLocalCredential(checked.username, password, user);
    return user;
  } catch (err) {
    if (err instanceof TypeError) {
      const out = await verifyOrCreateLocalFallback('register', checked.username, cleanDisplay, password);
      return out.user;
    }
    throw err;
  }
}

export async function refreshStoredUserSession(): Promise<CustomUser | null> {
  const sess = readSession();
  if (!sess) return null;
  if (!sess.token || sess.token.startsWith('local.')) return sess.user;
  try {
    const resp = await fetch(resolveApiUrl('/api/auth/me'), {
      headers: { Authorization: `Bearer ${sess.token}` },
      cache: 'no-store',
    });
    if (resp.ok) {
      const data = await resp.json();
      if (data?.user) {
        writeSession({ user: data.user as CustomUser, token: sess.token });
        return data.user as CustomUser;
      }
    }
  } catch {
    // keep cached session when offline
  }
  return sess.user;
}

export async function syncAccountBookmark(videoId: string, saved: boolean): Promise<string[] | null> {
  const token = getStoredAuthToken();
  if (!token || token.startsWith('local.')) return null;
  try {
    const resp = await fetch(resolveApiUrl('/api/auth/bookmarks'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ videoId, saved }),
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const list = Array.isArray(data?.bookmarks) ? (data.bookmarks as string[]) : null;
    const current = readSession();
    if (current && list) {
      writeSession({ ...current, user: { ...current.user, bookmarks: list } });
    }
    return list;
  } catch {
    return null;
  }
}
