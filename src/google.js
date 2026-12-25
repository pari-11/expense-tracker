// Google sign-in for a desktop app: the system browser, then a one-time reply to this computer.
const http = require('http');
const crypto = require('crypto');

const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';

let cancelPrevious = () => {};

// Resolves with a Google ID token. `open` shows a URL in the user's browser.
async function googleIdToken({ clientId, clientSecret, open, fetchFn = fetch, timeout = 180000 }) {
  cancelPrevious(); // pressing the button again starts over
  const verifier = crypto.randomBytes(32).toString('base64url');
  const state = crypto.randomBytes(16).toString('base64url');
  const server = http.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const redirect = `http://127.0.0.1:${server.address().port}`;
  let timer;
  try {
    const code = await new Promise((resolve, reject) => {
      cancelPrevious = () => reject(new Error('Sign-in was started again.'));
      timer = setTimeout(() => reject(new Error('Sign-in took too long. Please try again.')), timeout);
      server.on('request', (req, res) => {
        const reply = new URL(req.url, redirect).searchParams;
        if (reply.get('state') !== state) { res.writeHead(404).end(); return; }
        const got = reply.get('code');
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
        res.end(got ? 'Done. Go back to Stall & Camp Tracker.' : 'Sign-in was cancelled. Go back to Stall & Camp Tracker.');
        if (got) resolve(got); else reject(new Error('Google sign-in was cancelled.'));
      });
      Promise.resolve(open(AUTH + '?' + new URLSearchParams({
        client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: 'openid email', state, prompt: 'select_account',
        code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256'
      }))).catch(reject);
    });
    const res = await fetchFn(TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, code_verifier: verifier, redirect_uri: redirect, grant_type: 'authorization_code' }).toString(),
      signal: AbortSignal.timeout(20000)
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.id_token) throw new Error('Google refused the sign-in. Check the client ID and secret.');
    return body.id_token;
  } finally {
    clearTimeout(timer);
    server.close();
  }
}

module.exports = { googleIdToken };
