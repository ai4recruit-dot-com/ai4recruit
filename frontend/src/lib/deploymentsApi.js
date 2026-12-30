// Admin API for client domains (routes/deployments.js on the backend).
// Kept out of api.js so that file stays as it is; it uses the same axios
// instance and the same admin-session helper as every other admin call.

import api, { adminConfig } from '../api.js';

const base = '/admin/deployments';
const one = (id) => `${base}/${encodeURIComponent(id)}`;

/** Saves a file the API answers with. An error arrives as a file too, so it is read back first. */
async function save(path, fallbackName, body = {}) {
  try {
    const res = await api.post(path, body, adminConfig({ responseType: 'blob', timeout: 60_000 }));
    const name = /filename="([^"]+)"/.exec(res.headers['content-disposition'] || '')?.[1] || fallbackName;
    const url = URL.createObjectURL(res.data);
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return name;
  } catch (err) {
    if (err.response?.data instanceof Blob) {
      try { err.response.data = JSON.parse(await err.response.data.text()); } catch { err.response.data = null; }
    }
    throw err;
  }
}

export const deploymentsAPI = {
  /** { data: [deployment], setup: { upstream, apiOrigin, statuses } } */
  list: () => api.get(base, adminConfig()).then(r => r.data),
  /** { deployment, setup } */
  get: (id) => api.get(one(id), adminConfig()).then(r => r.data),
  /** { stats } - counts of this client's candidates and assessments, null with no client database. */
  stats: (id) => api.get(`${one(id)}/stats`, adminConfig()).then(r => r.data.stats),
  create: (data) => api.post(base, data, adminConfig()).then(r => r.data),
  update: (id, patch) => api.patch(one(id), patch, adminConfig()).then(r => r.data),
  /** Who can sign in on the client's address: [{ id, role, email, name, lastLoginAt }] */
  logins: (id) => api.get(`${one(id)}/logins`, adminConfig()).then(r => r.data.logins),
  /** { role: 'admin' | 'recruiter', email, password, name? } */
  addLogin: (id, data) => api.post(`${one(id)}/logins`, data, adminConfig()).then(r => r.data),
  setLoginPassword: (id, loginId, password) => api.put(`${one(id)}/logins/${loginId}`, { password }, adminConfig()).then(r => r.data),
  removeLogin: (id, loginId) => api.delete(`${one(id)}/logins/${loginId}`, adminConfig()).then(r => r.data),
  /** This client's own AI keys, for components/ai/ClientAiKeys.jsx. Each answers { providers }. */
  ai: (id) => ({
    usage: () => api.get(`${one(id)}/ai`, adminConfig()).then(r => r.data),
    // The key is tried with the provider before it is saved.
    save: (data) => api.put(`${one(id)}/ai/key`, data, adminConfig({ timeout: 90_000 })).then(r => r.data),
    remove: (provider) => api.delete(`${one(id)}/ai/key/${provider}`, adminConfig()).then(r => r.data),
  }),
  /** Brings over what the account made on our own site. */
  copyData: (id) => api.post(`${one(id)}/copy-data`, {}, adminConfig({ timeout: 180_000 })).then(r => r.data),
  /** How to put the site on their domain, as a PDF for their web team. `rules` is what allSnippets() returns. */
  downloadSetupGuide: (id, rules) => save(`${one(id)}/setup-guide`, 'domain-setup.pdf', { rules }),
  /** This client's own copy of the site, as a ZIP. */
  downloadCode: (id) => save(`${one(id)}/code`, 'client-code.zip'),
  downloadLicenceKey: (id) => save(`${one(id)}/licence-key`, 'licence-key.txt'),
  remove: (id) => api.delete(one(id), adminConfig()).then(r => r.data),
  /** Fetches the client's address from the server; allows for slow sites. */
  check: (id) => api.post(`${one(id)}/check`, {}, adminConfig({ timeout: 60_000 })).then(r => r.data),
};
