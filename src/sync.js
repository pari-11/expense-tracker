// Firebase sync over the REST API (Google sign-in + Firestore).
const AUTH = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=';
const TOKEN = 'https://securetoken.googleapis.com/v1/token?key=';

function parseConfig(text) {
  const pick = key => (String(text).match(new RegExp(key + `["']?\\s*[:=]\\s*["']([^"']+)["']`)) || [])[1];
  const apiKey = pick('apiKey');
  const projectId = pick('projectId');
  if (!apiKey || !projectId || !/^[a-z0-9-]+$/.test(projectId)) {
    throw new Error('Could not find apiKey and projectId. Paste the whole firebaseConfig block.');
  }
  return { apiKey, projectId };
}

const toDoc = (base, r) => ({
  name: `${base}/records/${r.id}`,
  fields: {
    type: { stringValue: r.type },
    eventId: { stringValue: r.eventId },
    json: { stringValue: JSON.stringify(r.data) },
    updatedAt: { integerValue: String(r.updatedAt) },
    deleted: { booleanValue: !!r.deleted }
  }
});

const fromDoc = d => ({
  id: d.name.split('/').pop(),
  type: d.fields.type.stringValue,
  eventId: d.fields.eventId.stringValue,
  data: JSON.parse(d.fields.json.stringValue),
  updatedAt: Number(d.fields.updatedAt.integerValue),
  deleted: d.fields.deleted.booleanValue
});

class Sync {
  constructor(store, settings, onStatus, fetchFn = fetch) {
    this.store = store;
    this.settings = settings; // { get(), set(patch) }
    this.onStatus = onStatus;
    this.fetch = fetchFn;
    this.idToken = null;
    this.expires = 0;
    this.status = { state: 'off', message: '' };
    this.running = null;
  }

  setStatus(state, message = '') {
    this.status = { state, message, at: Date.now() };
    this.onStatus(this.status);
  }

  async call(url, options) {
    const res = await this.fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = (Array.isArray(body) ? body[0] : body).error || {};
      throw Object.assign(new Error(err.message || `Request failed (${res.status})`), { status: res.status });
    }
    return body;
  }

  // Blank boxes mean "use what was saved last time". getGoogleToken runs the browser sign-in.
  async signIn({ config, clientId, clientSecret }, getGoogleToken) {
    const saved = this.settings.get();
    const { apiKey, projectId } = config ? parseConfig(config) : saved;
    clientId = clientId || saved.clientId;
    clientSecret = clientSecret || saved.clientSecret;
    if (!apiKey || !projectId || !clientId || !clientSecret) {
      throw new Error('Fill in the Firebase config, client ID and client secret.');
    }
    const googleToken = await getGoogleToken({ clientId, clientSecret });
    const body = await this.call(AUTH + encodeURIComponent(apiKey), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        postBody: new URLSearchParams({ id_token: googleToken, providerId: 'google.com' }).toString(),
        requestUri: 'http://localhost',
        returnSecureToken: true
      })
    });
    this.settings.set({ apiKey, projectId, clientId, clientSecret, email: body.email, refreshToken: body.refreshToken });
    this.idToken = body.idToken;
    this.expires = Date.now() + (Number(body.expiresIn) - 60) * 1000;
    // A different project has none of this data yet, so send everything.
    if (this.store.data.projectId !== projectId) {
      this.store.data.projectId = projectId;
      this.store.data.cursor = null;
      for (const r of Object.values(this.store.data.records)) r.dirty = true;
      this.store.save();
    }
  }

  signOut() {
    this.idToken = null;
    this.settings.set({ refreshToken: null });
    this.setStatus('off');
  }

  async token() {
    if (this.idToken && Date.now() < this.expires) return this.idToken;
    const { apiKey, refreshToken } = this.settings.get();
    const body = await this.call(TOKEN + encodeURIComponent(apiKey), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }).toString()
    });
    this.idToken = body.id_token;
    this.expires = Date.now() + (Number(body.expires_in) - 60) * 1000;
    return this.idToken;
  }

  // Only one sync at a time; calls made meanwhile run once more afterwards.
  run() {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    // Resolves with everything received, including by the runs asked for meanwhile.
    this.running = (async () => {
      let received = 0;
      do {
        this.again = false;
        received += await this.cycle() || 0;
      } while (this.again);
      return received;
    })().finally(() => { this.running = null; });
    return this.running;
  }

  async cycle() {
    const { refreshToken, projectId } = this.settings.get();
    if (!refreshToken) return this.setStatus('off');
    this.setStatus('syncing');
    let received = 0; // kept if sending fails after receiving
    try {
      const base = `projects/${projectId}/databases/(default)/documents`;
      const api = `https://firestore.googleapis.com/v1/${base}`;
      const headers = { Authorization: `Bearer ${await this.token()}`, 'Content-Type': 'application/json' };

      // Pull first, so an older local edit never overwrites a newer one.
      const query = { from: [{ collectionId: 'records' }], orderBy: [{ field: { fieldPath: 'syncedAt' }, direction: 'ASCENDING' }] };
      if (this.store.data.cursor) {
        query.where = { fieldFilter: { field: { fieldPath: 'syncedAt' }, op: 'GREATER_THAN', value: { timestampValue: this.store.data.cursor } } };
      }
      const rows = await this.call(`${api}:runQuery`, { method: 'POST', headers, body: JSON.stringify({ structuredQuery: query }) });
      const docs = rows.filter(x => x.document).map(x => x.document);
      received = this.store.merge(docs.map(fromDoc));
      if (docs.length) this.store.data.cursor = docs[docs.length - 1].fields.syncedAt.timestampValue;
      this.store.save();

      const dirty = Object.values(this.store.data.records).filter(r => r.dirty);
      for (let i = 0; i < dirty.length; i += 400) {
        const batch = dirty.slice(i, i + 400);
        const sent = batch.map(r => r.updatedAt);
        const writes = batch.map(r => ({
          update: toDoc(base, r),
          updateTransforms: [{ fieldPath: 'syncedAt', setToServerValue: 'REQUEST_TIME' }]
        }));
        await this.call(`${api}:commit`, { method: 'POST', headers, body: JSON.stringify({ writes }) });
        // Stay dirty if it was edited again while uploading.
        batch.forEach((r, n) => {
          const now = this.store.data.records[r.id];
          if (now.updatedAt === sent[n]) now.dirty = false;
        });
        this.store.save();
      }
      this.setStatus('synced');
      return received;
    } catch (e) {
      this.failed(e);
      return received;
    }
  }

  failed(e) {
      if (/TOKEN_EXPIRED|INVALID_REFRESH_TOKEN|USER_DISABLED|USER_NOT_FOUND/.test(e.message)) {
        this.settings.set({ refreshToken: null });
        return this.setStatus('error', 'Please sign in again in Settings.');
      }
      if (e.status === 403) return this.setStatus('error', 'Firebase refused access. Check that your Google email is in the security rules.');
      if (!e.status) return this.setStatus('offline', 'No internet. Changes are saved here and will sync later.');
      this.setStatus('error', e.message);
  }
}

module.exports = { Sync, parseConfig };
