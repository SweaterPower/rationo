#!/usr/bin/env node
// See web-api-url-boot.mjs (this is the part that runs on its own too):
//
//   docker/web-api-url-cli.mjs   # prints the decision, used by verify + tests
//
// Decides NEXT_PUBLIC_API_URL for the web container when the operator did not
// (backlog R-7.1).
//
// The UI runs in the browser and calls the API at NEXT_PUBLIC_API_URL. Next
// inlines `process.env.NEXT_PUBLIC_*` at build time, and the web image here is
// built *before* anyone knows the domain (a fresh VPS, maybe a self-hosted
// machine on a LAN). So the selfhost stack leaves the value empty at build
// time and this runs inside the container right before the server starts,
// setting it to /api — a relative URL, i.e. "the same origin the browser used".
// Behind nginx that is the domain; on a bare `http://box:3000` it is box:3000,
// whose /api nginx (or the documented Rationo port-publish) reaches. The UI's
// calls then leave as /api/... and come back in on the same host, with the
// certificate and — after R-7.2 — the session cookie.
//
// An absolute value is still honoured, with one repair: a URL pointing at the
// machine itself (localhost / 127.0.0.1) is what a browser *elsewhere* can
// never resolve, so it is replaced with /api rather than obeyed.
//
// Prints one line saying what it decided; exits 1 only on a malformed URL.

const SAME_ORIGIN = '/api';
const raw = (process.env.NEXT_PUBLIC_API_URL || '').trim();

if (raw === '') {
  process.env.NEXT_PUBLIC_API_URL = SAME_ORIGIN;
  console.log(
    'web-api-url: no explicit API URL, using ' + JSON.stringify(SAME_ORIGIN) + ' (same origin)',
  );
} else if (raw.startsWith('/')) {
  if (!raw.startsWith('/api')) {
    console.error('web-api-url: relative API URL must start with /api, got ' + JSON.stringify(raw));
    process.exit(1);
  }
  console.log('web-api-url: using ' + JSON.stringify(raw) + ' (same origin)');
} else {
  let url;
  try {
    url = new URL(raw);
  } catch {
    console.error(
      'web-api-url: NEXT_PUBLIC_API_URL is not an absolute URL: ' +
        JSON.stringify(raw) +
        ' — use https://<domain>/api, /api, or leave it empty',
    );
    process.exit(1);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    console.error('web-api-url: NEXT_PUBLIC_API_URL must be http(s): ' + JSON.stringify(raw));
    process.exit(1);
  }
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].indexOf(url.hostname) !== -1;
  if (local) {
    // Harmless on the machine itself and wrong the moment someone opens the
    // app from another device: the browser then looks for the API on *its
    // own* machine.
    process.env.NEXT_PUBLIC_API_URL = SAME_ORIGIN;
    console.log(
      'web-api-url: ' +
        JSON.stringify(raw) +
        ' points at this machine; using ' +
        JSON.stringify(SAME_ORIGIN) +
        ' so it works from any device',
    );
  } else {
    console.log('web-api-url: using the explicit ' + JSON.stringify(raw));
  }
}
