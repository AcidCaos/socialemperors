// Construye rutas respetando el base path /html5/
const RAW_BASE = import.meta.env.BASE_URL ?? '/html5/';
const BASE = RAW_BASE.replace(/\/$/, '');

const envApi = import.meta.env.VITE_API_BASE as string | undefined;
const envWs = import.meta.env.VITE_WS_URL as string | undefined;

export const CONFIG = {
  basePath: BASE,
  // Nginx sirve FastAPI bajo /api/ en producción y Vite hace proxy de /api en dev
  apiBase: envApi ?? '/api',
  wsUrl:
    envWs ??
    `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`,
  assetBase: `${BASE}/assets`,
  thumbBase: `${BASE}/assets/buildingthumbs`,
  musicBase: `${BASE}/assets/music`,
  swPath: `${BASE}/sw.js`,
  swScope: `${BASE}/`,
} as const;

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem('se_token');
  } catch {
    return null;
  }
}

export function setAuthToken(token: string | null): void {
  try {
    if (token) localStorage.setItem('se_token', token);
    else localStorage.removeItem('se_token');
  } catch {
    // Ignore storage errors in private mode
  }
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string> | undefined) ?? {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${CONFIG.apiBase}${path}`, {
    ...init,
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${res.status}: ${text}`);
  }
  return res.json() as Promise<T>;
}
