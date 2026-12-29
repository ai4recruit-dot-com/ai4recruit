import api from '../api.js';
import { brand } from '../config/brand.js';
import { getDeployment } from './deployment.js';

/**
 * Session and API for a client's own admin panel (<client address>/admin).
 *
 * Its own storage keys, apart from the super admin's and the recruiter's: a
 * super admin previewing a client site has all three in one browser, and
 * signing out of one must not end the others.
 */
const TOKEN_KEY = `${brand.storagePrefix}_client_admin_token`;
const ADMIN_KEY = `${brand.storagePrefix}_client_admin`;

const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };

export const getClientAdminToken = () => read(TOKEN_KEY);

export function getClientAdmin() {
  try { return JSON.parse(read(ADMIN_KEY) || 'null'); } catch { return null; }
}

function save(token, admin) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(ADMIN_KEY, JSON.stringify(admin));
  } catch { /* storage unavailable (private mode) */ }
}

export function clearClientAdmin() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(ADMIN_KEY);
  } catch { /* ignore */ }
}

const send = (method, path, { data, params } = {}) => api.request({
  method,
  url: `/client-admin${path}`,
  data,
  params,
  _clientAdmin: true,
  headers: { Authorization: `Bearer ${getClientAdminToken() || ''}` },
}).then(r => r.data);
const get = (path, params) => send('get', path, { params });
const privacyPath = (id) => `/privacy/${encodeURIComponent(id)}`;

export const clientAdminAPI = {
  login: async ({ email, password }) => {
    const { data } = await api.post('/client-admin/login',
      { email, password, deploymentId: getDeployment()?.id }, { _clientAdmin: true });
    save(data.token, data.admin);
    return data.admin;
  },
  me: async () => {
    const { admin } = await get('/me');
    save(null, admin);
    return admin;
  },
  stats: () => get('/stats'),
  /** { page, pageSize, q, stage } */
  students: (params) => get('/students', params),
  licence: () => get('/licence'),
  support: () => get('/support'),
  /** The client's own AI keys and what they have used. Each answers { providers }. */
  ai: {
    usage: () => get('/ai'),
    /** { defaultProvider } or { provider, enabled?, balanceUsd?, price? } */
    update: (change) => send('patch', '/ai', { data: change }),
    /** { provider, apiKey, model, endpoint }. The key is tried before it is saved. */
    save: (data) => send('put', '/ai/key', { data }),
    remove: (provider) => send('delete', `/ai/key/${provider}`),
  },
  /** Personal data requests made on this address: see components/privacy/PrivacyDesk.jsx. */
  privacy: {
    list: () => get('/privacy'),
    get: (id) => get(privacyPath(id)),
    update: (id, data) => send('patch', privacyPath(id), { data }),
    erase: (id) => send('post', `${privacyPath(id)}/erase`, { data: {} }),
    sendSummary: (id) => send('post', `${privacyPath(id)}/send-summary`, { data: {} }),
  },
};

let checked = null; // { token, promise }

/** Confirms the stored session with the API, once per token. */
export function verifyClientAdmin() {
  const token = getClientAdminToken();
  if (!token) return Promise.resolve(false);
  if (checked?.token !== token) {
    checked = {
      token,
      promise: clientAdminAPI.me().then(() => true).catch((err) => {
        checked = null;
        const status = err?.response?.status;
        if (status === 401 || status === 403) {
          clearClientAdmin();
          return false;
        }
        // A network blip must not sign anyone out.
        return true;
      }),
    };
  }
  return checked.promise;
}

export function signOutClientAdmin() {
  checked = null;
  clearClientAdmin();
}
