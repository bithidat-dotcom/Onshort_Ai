const CUSTOM_API_KEY = 'onshort_api_base_url_v1';

export function normalizeBaseUrl(raw: string | undefined | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) return '';
  return trimmed;
}

export function getConfiguredApiBase(): string {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const custom = normalizeBaseUrl(window.localStorage.getItem(CUSTOM_API_KEY));
      if (custom) return custom;
    }
  } catch {
    // ignore storage restriction
  }
  try {
    const envMeta = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env;
    const envBase = normalizeBaseUrl(envMeta?.VITE_API_BASE_URL);
    if (envBase) return envBase;
  } catch {
    // ignore non-vite runtimes
  }
  return '';
}

export function setConfiguredApiBase(url: string): string {
  const normalized = normalizeBaseUrl(url);
  if (typeof window !== 'undefined' && window.localStorage) {
    if (normalized) {
      window.localStorage.setItem(CUSTOM_API_KEY, normalized);
    } else {
      window.localStorage.removeItem(CUSTOM_API_KEY);
    }
  }
  return normalized;
}

export function resolveApiUrl(path: string, baseOverride?: string): string {
  if (!path) return '';
  if (/^(https?:|blob:|data:)/i.test(path)) return path;
  const base = normalizeBaseUrl(baseOverride ?? getConfiguredApiBase());
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export function resolveWsUrl(path = '/ws', baseOverride?: string, locationObj?: { protocol: string; host: string }): string {
  const base = normalizeBaseUrl(baseOverride ?? getConfiguredApiBase());
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (base) {
    const isSecure = base.startsWith('https://');
    const hostPart = base.replace(/^https?:\/\//i, '');
    return `${isSecure ? 'wss:' : 'ws:'}//${hostPart}${normalizedPath}`;
  }
  const loc = locationObj ?? (typeof window !== 'undefined' ? window.location : null);
  if (!loc) return `ws://localhost:3000${normalizedPath}`;
  const proto = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${loc.host}${normalizedPath}`;
}
