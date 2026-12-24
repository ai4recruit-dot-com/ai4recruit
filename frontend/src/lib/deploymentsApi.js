// Admin API for client domains (routes/deployments.js on the backend).
// Kept out of api.js so that file stays as it is; it uses the same axios
// instance and the same admin-session helper as every other admin call.

import api, { adminConfig } from '../api.js';

const base = '/admin/deployments';
const one = (id) => `${base}/${encodeURIComponent(id)}`;

export const deploymentsAPI = {
  /** { data: [deployment], setup: { upstream, apiOrigin, statuses } } */
  list: () => api.get(base, adminConfig()).then(r => r.data),
  /** { deployment, setup } */
  get: (id) => api.get(one(id), adminConfig()).then(r => r.data),
  /** { stats } - counts of this client's students and assessments, null with no client database. */
  stats: (id) => api.get(`${one(id)}/stats`, adminConfig()).then(r => r.data.stats),
  create: (data) => api.post(base, data, adminConfig()).then(r => r.data),
  update: (id, patch) => api.patch(one(id), patch, adminConfig()).then(r => r.data),
  /** Who can sign in on the client's address: [{ id, role, email, name, lastLoginAt }] */
  logins: (id) => api.get(`${one(id)}/logins`, adminConfig()).then(r => r.data.logins),
  /** { role: 'admin' | 'recruiter', email, password, name? } */
  addLogin: (id, data) => api.post(`${one(id)}/logins`, data, adminConfig()).then(r => r.data),
  setLoginPassword: (id, loginId, password) => api.put(`${one(id)}/logins/${loginId}`, { password }, adminConfig()).then(r => r.data),
  removeLogin: (id, loginId) => api.delete(`${one(id)}/logins/${loginId}`, adminConfig()).then(r => r.data),
  remove: (id) => api.delete(one(id), adminConfig()).then(r => r.data),
  /** Fetches the client's address from the server; allows for slow sites. */
  check: (id) => api.post(`${one(id)}/check`, {}, adminConfig({ timeout: 60_000 })).then(r => r.data),
};
