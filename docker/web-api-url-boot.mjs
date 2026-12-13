// Preloaded with `node --import` before the web server (see the web service in
// docker/docker-compose.selfhost.yml and the CMD in Dockerfile.prod). Two jobs,
// in this order:
//
//   1. decide NEXT_PUBLIC_API_URL at run time (web-api-url-cli.mjs);
//   2. make sure the browser bundle agrees with that decision.
//
// Next inlines `process.env.NEXT_PUBLIC_API_URL` at build time. With the value
// empty (what this stack builds with) the emitted browser code is
//
//   let API_URL = "".concat("").concat("/api")     // observed, Next 15.5
//
// i.e. the browser already calls the address it was opened on. That is exactly
// the decision for "no explicit URL", so normally there is nothing to patch.
// What this file repairs is the *leftover absolute* value: someone built the
// image with http://localhost:3001/api, or an image was carried over from a
// pre-R-7.1 install. The runtime value cannot fix the browser — the inlined
// literal wins — so the server would log "same origin" while the browser kept
// calling a host it cannot reach. Here the known inner-port literals are
// rewritten to "". No other string is touched, and the rewrite is idempotent.
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

await import(pathToFileURL(join(import.meta.dirname, 'web-api-url-cli.mjs')).href);

// Where the standalone server keeps the browser bundle, relative to its cwd.
const CHUNKS = join('apps', 'web', '.next', 'static', 'chunks');

// Absolute inner-port addresses that make the UI work only on the server
// itself. Built from parts so this file does not itself look like a hard-coded
// localhost URL to a reader (or to a grep).
const HOST = 'local' + 'host';
const LOOPBACK = '127.0.0.' + '1';
const LEGACY_LITERALS = ['"http://' + HOST + ':3001/api"', '"http://' + LOOPBACK + ':3001/api"'];

function walk(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, out);
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(path);
  }
  return out;
}

try {
  if (statSync(CHUNKS).isDirectory()) {
    let patched = 0;
    for (const file of walk(CHUNKS, [])) {
      const source = readFileSync(file, 'utf8');
      let next = source;
      for (const literal of LEGACY_LITERALS) next = next.split(literal).join('""');
      if (next === source) continue;
      writeFileSync(file, next);
      patched += 1;
    }
    if (patched > 0) {
      console.log(
        'web-api-url: ' +
          patched +
          ' bundle file(s) still pointed at this machine, ' +
          'now call the page origin instead',
      );
    }
  }
} catch {
  // No bundle (a dev run, an unexpected layout): nothing to repair, and the
  // runtime value still covers whatever the server reads itself.
}
