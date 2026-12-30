// The admin panel's session and API calls. Kept apart from the recruiter
// session, so one browser can be signed in to both.

import api from '../api.js';
import { storageKeys } from '../config/brand.js';

const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };

export const getAdminToken = () => read(storageKeys.adminToken);

export function getAdmin() {
  try { return JSON.parse(read(storageKeys.admin) || 'null'); } catch { return null; }
}

function save(token, admin) {
  try {
    if (token) localStorage.setItem(storageKeys.adminToken, token);
    if (admin) localStorage.setItem(storageKeys.admin, JSON.stringify(admin));
  } catch { /* private browsing */ }
}

export function clearAdmin() {
  try {
    localStorage.removeItem(storageKeys.adminToken);
    localStorage.removeItem(storageKeys.admin);
  } catch { /* private browsing */ }
}

const call = (method, path, { params, body } = {}) => api.request({
  method,
  url: `/admin${path}`,
  params,
  data: body,
  _admin: true,
  headers: { Authorization: `Bearer ${getAdminToken() || ''}` },
}).then(r => r.data);

const request = (id, path = '') => `/privacy/requests/${encodeURIComponent(id)}${path}`;

export const adminAPI = {
  login: async ({ email, password }) => {
    const { data } = await api.post('/admin/login', { email, password }, { _admin: true });
    save(data.token, data.admin);
    return data.admin;
  },
  me: async () => {
    const { admin } = await call('get', '/me');
    save(null, admin);
    return admin;
  },
  stats: () => call('get', '/stats'),
  students: (params) => call('get', '/students', { params }),
  licence: () => call('get', '/licence'),

  aiUsage: () => call('get', '/ai'),
  updateAi: (body) => call('patch', '/ai', { body }),

  supportQueries: (params) => call('get', '/support/queries', { params }),
  updateSupportQuery: (id, body) => call('patch', `/support/queries/${encodeURIComponent(id)}`, { body }),
  replyToSupportQuery: (id, body) => call('post', `/support/queries/${encodeURIComponent(id)}/reply`, { body: { body } }),

  team: () => call('get', '/team'),
  addLogin: (body) => call('post', '/team', { body }),
  setLoginPassword: async (id, password) => {
    const data = await call('put', `/team/${encodeURIComponent(id)}/password`, { body: { password } });
    // Changing your own password ends the old session; this is the new one.
    if (data.token) save(data.token, null);
    return data;
  },
  removeLogin: (id) => call('delete', `/team/${encodeURIComponent(id)}`),

  privacy: {
    list: () => call('get', '/privacy/requests'),
    get: (id) => call('get', request(id)),
    update: (id, body) => call('patch', request(id), { body }),
    erase: (id) => call('post', request(id, '/erase'), { body: {} }),
    sendSummary: (id) => call('post', request(id, '/send-summary'), { body: {} }),
  },
};

let checked = null;

/** Asks the server once per token whether the session is still good. */
export function verifyAdmin() {
  const token = getAdminToken();
  if (!token) return Promise.resolve(false);
  if (checked?.token !== token) {
    checked = {
      token,
      promise: adminAPI.me().then(() => true).catch((err) => {
        checked = null;
        const status = err?.response?.status;
        if (status !== 401 && status !== 403) return true; // a network problem is not a sign-out
        clearAdmin();
        return false;
      }),
    };
  }
  return checked.promise;
}

export function signOutAdmin() {
  checked = null;
  clearAdmin();
}
