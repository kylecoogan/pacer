'use strict';
// Run the sync server on this computer, for tests and local trials. Data lives in memory only.
// Production runs the same handler in a Cloudflare Worker (worker.js).
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createSyncHandler, MemoryStore } = require('./sync-core.cjs');

// The body as a web stream the handler can stop reading at its size limit. Cancelling it discards the
// rest of the upload instead of destroying the socket, so the client still receives the answer.
function bodyStream(incoming) {
  return new ReadableStream({
    start(controller) {
      incoming.on('data', chunk => {
        controller.enqueue(new Uint8Array(chunk));
        if (controller.desiredSize <= 0) incoming.pause();
      });
      incoming.on('end', () => { try { controller.close(); } catch { /* already cancelled */ } });
      incoming.on('error', error => { try { controller.error(error); } catch { /* already cancelled */ } });
    },
    pull() { incoming.resume(); },
    cancel() {
      incoming.removeAllListeners('data');
      incoming.resume();
    },
  }, { highWaterMark: 4 });
}

function toRequest(incoming, origin) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
  }
  const hasBody = !['GET', 'HEAD'].includes(incoming.method);
  return new Request(new URL(incoming.url, origin), {
    method: incoming.method, headers, body: hasBody ? bodyStream(incoming) : undefined, duplex: 'half',
  });
}

/**
 * Start a sync server in this process on 127.0.0.1.
 * @param {{adminToken: string, port?: number}} options port 0 (default) picks a free port.
 * @returns {Promise<{url: string, port: number, close: () => Promise<void>}>}
 */
async function startServer({ adminToken, port = 0 } = {}) {
  const handle = createSyncHandler({ store: new MemoryStore(), adminToken });
  const server = http.createServer(async (incoming, outgoing) => {
    try {
      const request = toRequest(incoming, 'http://127.0.0.1');
      const response = await handle(request);
      if (!incoming.complete) {
        // A refused body may still be arriving. Discard the rest so the client can read the answer, and
        // drop a client that is still sending 10 seconds later.
        if (request.body && !request.body.locked) request.body.cancel().catch(() => {});
        const socket = outgoing.socket;
        setTimeout(() => { if (!incoming.complete && socket) socket.destroy(); }, 10000).unref();
      }
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      outgoing.writeHead(500, { 'content-type': 'application/json' });
      outgoing.end(JSON.stringify({ error: 'server_error', message: 'The sync server failed to answer.' }));
    }
  });
  // Node closes an idle connection after 5 seconds by default. A client that reuses it at that moment gets a
  // connection reset, which made tests with a pause of that length fail now and then.
  server.keepAliveTimeout = 60000;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const actual = server.address().port;
  return {
    url: 'http://127.0.0.1:' + actual,
    port: actual,
    close: () => new Promise(resolve => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

/**
 * Start a sync server in a child process, so a test can call real commands with spawnSync
 * (which blocks this process's own event loop) while the server keeps answering.
 * If it has not started within startTimeoutMs, the child is stopped by its own id and the promise rejects.
 * @param {{adminToken: string, port?: number, startTimeoutMs?: number}} options
 * @returns {Promise<{url: string, port: number, pid: number, stop: () => Promise<void>}>}
 */
function spawnServer({ adminToken, port = 0, startTimeoutMs = 10000 } = {}) {
  const child = spawn(process.execPath, [path.join(__dirname, 'local.cjs'), '--port', String(port)], {
    env: { ...process.env, PACER_ADMIN_TOKEN: adminToken }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const exited = new Promise(resolve => child.once('exit', resolve));
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  };
  return new Promise((resolve, reject) => {
    let output = '', errors = '';
    const fail = error => {
      clearTimeout(timer);
      error.pid = child.pid;
      stop().then(() => reject(error));
    };
    const timer = setTimeout(() => fail(Error('The sync server did not start within ' + startTimeoutMs + ' ms. ' + errors)),
      startTimeoutMs);
    child.stderr.on('data', chunk => { errors += chunk; });
    child.stdout.on('data', chunk => {
      output += chunk;
      const match = /listening on (http:\/\/127\.0\.0\.1:(\d+))/.exec(output);
      if (match) {
        clearTimeout(timer);
        resolve({ url: match[1], port: Number(match[2]), pid: child.pid, stop });
      }
    });
    child.once('error', fail);
    child.once('exit', code => fail(Error('The sync server stopped before it started (exit ' + code + '). ' + errors)));
  });
}

if (require.main === module) {
  const at = process.argv.indexOf('--port');
  const port = at > 0 ? Number(process.argv[at + 1]) : 8787;
  const adminToken = process.env.PACER_ADMIN_TOKEN;
  if (!adminToken) {
    console.error('Set PACER_ADMIN_TOKEN to a made-up admin token before starting a local sync server.');
    process.exit(2);
  }
  startServer({ adminToken, port }).then(server => {
    console.log('Pacer sync server listening on ' + server.url);
    const stop = () => server.close().then(() => process.exit(0));
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  }, error => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = { startServer, spawnServer };
