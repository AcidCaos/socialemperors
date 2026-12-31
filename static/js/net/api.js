// Comunicación con el servidor. Toda acción lleva CSRF y un identificador único,
// así un reintento tras un corte de red nunca cobra dos veces.

import { language } from '../core/i18n.js';
import { keepToken, server, token } from './site.js';

const state = { csrf: '', generation: null };

export class ApiError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export function setSession(data) {
  state.csrf = data.csrf || state.csrf;
  state.generation = data.generation ?? null;
}

async function request(path, body, { retries = 2, keepalive = false } = {}) {
  const options = { keepalive, credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    options.method = 'POST';
    options.headers['Content-Type'] = body instanceof Blob ? body.type : 'application/json';
    options.headers['X-CSRF-Token'] = state.csrf;
    if (state.generation !== null) options.headers['X-Game-Generation'] = String(state.generation);
    options.body = body instanceof Blob ? await body.arrayBuffer() : JSON.stringify(body);
  }
  const signed = token();
  if (signed) options.headers['X-Session'] = signed;
  for (let attempt = 0; ; attempt += 1) {
    let response;
    try {
      response = await fetch(server(path), options);
      keepToken(response.headers.get('X-Session'));
    } catch {
      if (attempt < retries) {
        await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
        continue;
      }
      throw new ApiError('offline', 'No hay conexión con el servidor. Inténtalo de nuevo.');
    }
    if ([502, 503, 504].includes(response.status) && attempt < retries) {
      await new Promise(resolve => setTimeout(resolve, 700 * 2 ** attempt));
      continue;
    }
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      throw new ApiError(data?.error || `http_${response.status}`,
        data?.message || 'El servidor no pudo completar la acción.', response.status);
    }
    return data;
  }
}

const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join(''));

// Las acciones se envían de una en una: cada una parte del estado que dejó la anterior.
let tail = Promise.resolve();
let pending = 0;
function serial(task) {
  pending += 1;
  const run = tail.then(task, task).finally(() => { pending -= 1; });
  tail = run.catch(() => {});
  return run;
}

export const busy = () => pending > 0;
export const session = () => request('/api/html5/session');
export const login = fields => request('/api/html5/login', fields, { retries: 0 });
export const register = fields => request('/api/html5/register', fields, { retries: 0 });
export const logout = () => request('/api/html5/logout', {});
export const catalog = () => request(`/api/html5/catalog?lang=${language}`);
export const config = () => request(`/api/html5/config?lang=${language}`);
export const site = () => request('/api/html5/site');
export const online = () => request('/api/html5/online', {}, { retries: 0 });
export const purchases = () => request('/api/html5/purchases');
export const report = fields => request('/api/html5/report', fields, { retries: 0 });
export const reportImage = (id, blob) => request(`/api/html5/report/${id}/image`, blob, { retries: 0 });
export const email = () => request('/api/html5/email');
export const changeEmail = fields => request('/api/html5/email', fields, { retries: 0 });
export const recover = fields => request('/api/html5/recover', fields, { retries: 0 });
export const resetPassword = fields => request('/api/html5/reset', fields, { retries: 0 });
export const gameSave = () => serial(() => request('/api/game-save'));
export const village = pid => request(`/api/html5/village/${encodeURIComponent(pid)}`);
export const skirmishes = () => request('/api/html5/skirmishes');
export const savePreferences = values => request('/api/preferences', values);

// `args` puede ser una función: se evalúa al enviar, con las posiciones ya al día.
// Devolver null cancela la acción (por ejemplo, si la unidad murió mientras esperaba).
export function command(cmd, args = {}) {
  const id = uuid();
  return serial(() => {
    const values = typeof args === 'function' ? args() : args;
    return values === null ? null : request('/api/html5/command', { cmd, args: values, request: id });
  });
}
export function moveUnits(collect) {
  const id = uuid();
  return serial(() => {
    const moves = collect();
    // `keepalive`: la petición termina aunque el jugador cierre la pestaña en ese momento.
    return moves.length ? request('/api/game-save/move', { moves, request: id }, { keepalive: true }) : null;
  });
}
export const startSkirmish = body => serial(() => request('/api/html5/skirmish/start',
  { ...(typeof body === 'function' ? body() : body), request: uuid() }));
export const finishSkirmish = body => {
  const id = uuid();
  return serial(() => request('/api/html5/skirmish-reward', { ...body, request: id }, { retries: 4 }));
};

// Aliados: el servicio social responde {ok, data} o {ok: false, error: {code, message}}.
export async function social(action, data = {}) {
  const signed = token();
  const response = await fetch(server('/api/social'), { method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRF-Token': state.csrf, ...(signed ? { 'X-Session': signed } : {}) },
    body: JSON.stringify({ id: uuid(), action, data }) }).catch(() => null);
  const answer = await response?.json().catch(() => null);
  if (!answer?.ok) throw new ApiError(answer?.error?.code || 'offline', answer?.error?.message || 'No hay conexión con el servidor. Inténtalo de nuevo.', response?.status);
  return answer.data;
}
