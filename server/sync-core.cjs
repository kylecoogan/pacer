'use strict';
// The Pacer sync server's HTTP API, written against web-standard Request, Response and crypto so the
// same handler runs in a Cloudflare Worker (worker.js) and in Node (local.cjs). Do not import Node built-ins here.
//
// Storage keys (one namespace per kind, so reservations can be added later under their own prefix):
//   member/<name>   { name, tokenHash | null, addedAt, tokenIssuedAt }
//   token/<hash>    <name>
//   snapshot/<name> { version, reportedAt, receivedAt, data }

const api = 1;
const namePattern = /^[a-z0-9_-]{1,64}$/;
const maxBodyBytes = 64 * 1024;

/** Storage with the same calls as a Durable Object's storage: get, put, delete and list({prefix}). */
class MemoryStore {
  constructor() { this.map = new Map(); }
  async get(key) { return this.map.has(key) ? structuredClone(this.map.get(key)) : undefined; }
  async put(key, value) { this.map.set(key, structuredClone(value)); }
  async delete(key) { return this.map.delete(key); }
  async list({ prefix = '' } = {}) {
    const keys = [...this.map.keys()].filter(key => key.startsWith(prefix)).sort();
    return new Map(keys.map(key => [key, structuredClone(this.map.get(key))]));
  }
}

class Refusal extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function hex(buffer) {
  return [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
async function hash(token) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
}
function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return 'pacer_' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function checkName(name) {
  if (typeof name !== 'string' || !namePattern.test(name)) {
    throw new Refusal(400, 'invalid_name',
      'Member names use 1 to 64 lowercase letters, digits, "_" or "-", with no dots.');
  }
  return name;
}

async function readJson(request) {
  const tooLarge = () => new Refusal(413, 'too_large', 'Request bodies, snapshots included, are limited to 64 KB (65536 bytes).');
  if (Number(request.headers.get('content-length')) > maxBodyBytes) throw tooLarge();
  // Read the stream and stop as soon as it passes the limit, whatever the client claims about its length.
  const bytes = new Uint8Array(maxBodyBytes);
  let size = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > maxBodyBytes) {
        reader.cancel().catch(() => {});
        throw tooLarge();
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)));
  } catch {
    throw new Refusal(400, 'invalid_json', 'Send a UTF-8 JSON body.');
  }
}

// A snapshot is { version: positive integer, reportedAt: ISO time, data: object }. The server stores data
// as sent; readers judge versions they do not know.
// reportedAt must be a full ISO 8601 timestamp with seconds and a zone, at most 5 minutes ahead of the server.
const isoTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const maxAheadMs = 5 * 60 * 1000;

function checkSnapshot(body, serverNow) {
  const fail = message => { throw new Refusal(400, 'invalid_snapshot', message); };
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('Send a snapshot object.');
  if (!Number.isSafeInteger(body.version) || body.version < 1) fail('Give the snapshot schema version as a whole number from 1.');
  const reported = typeof body.reportedAt === 'string' && isoTimestamp.test(body.reportedAt) ? Date.parse(body.reportedAt) : NaN;
  if (!Number.isFinite(reported)) {
    fail('Give reportedAt as a full ISO 8601 timestamp with a zone, such as 2026-10-13T20:00:00Z.');
  }
  if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) fail('Give the snapshot contents as a data object.');
  // Last, and with its own code: a snapshot with only this wrong is accepted once the sender's clock is right,
  // so the sender may keep trying.
  if (reported > serverNow + maxAheadMs) {
    throw new Refusal(400, 'clock_ahead', 'reportedAt is more than 5 minutes ahead of the server clock.');
  }
  return body;
}

const bearer = /^Bearer (\S+)$/i;

/**
 * Answer the requests that need no storage: the health check, and any other request without a bearer
 * token (401). The Worker calls this first so such traffic never wakes the Durable Object.
 * @param {Request} request
 * @returns {Response | null} null when the request needs the store.
 */
function answerWithoutStore(request) {
  const { pathname } = new URL(request.url);
  if (pathname === '/v1/health') {
    return request.method === 'GET' ? json(200, { ok: true, service: 'pacer-sync', api })
      : json(405, { error: 'method_not_allowed', message: 'Use GET.' });
  }
  if (!bearer.test(request.headers.get('authorization') || '')) {
    return json(401, { error: 'unauthorized', message: 'Send a member or admin token as "Authorization: Bearer <token>".' });
  }
  return null;
}

/**
 * Create the sync server's request handler.
 * @param {{store: MemoryStore | DurableObjectStorage, adminToken: string, now?: () => number}} options
 * @returns {(request: Request) => Promise<Response>}
 */
function createSyncHandler({ store, adminToken, now = () => Date.now() }) {
  const adminHash = adminToken ? hash(adminToken) : null;

  // Run changes to members, tokens and snapshots one at a time, so a check and the write it guards cannot
  // interleave with another request's (each await would otherwise let one in).
  let tail = Promise.resolve();
  function exclusive(work) {
    const run = tail.then(work);
    tail = run.catch(() => {});
    return run;
  }

  // Who is calling: { admin: true }, { member: name } or a 401 refusal. A member token counts only while
  // the member's record still names its hash, so a replaced or orphaned token never works.
  async function caller(request) {
    const match = bearer.exec(request.headers.get('authorization') || '');
    if (!match) throw new Refusal(401, 'unauthorized', 'Send a member or admin token as "Authorization: Bearer <token>".');
    const tokenHash = await hash(match[1]);
    if (adminHash && tokenHash === await adminHash) return { admin: true };
    const name = await store.get('token/' + tokenHash);
    const member = name && await store.get('member/' + name);
    if (member && member.tokenHash === tokenHash) return { member: name };
    throw new Refusal(401, 'unauthorized', 'This token is unknown, revoked or replaced.');
  }
  async function requireAdmin(request) {
    const who = await caller(request);
    if (!who.admin) throw new Refusal(403, 'forbidden', 'Only the admin token manages members.');
  }
  async function requireReader(request) {
    return caller(request);
  }
  async function requireMember(name) {
    const member = await store.get('member/' + name);
    if (!member) throw new Refusal(404, 'unknown_member', 'No member is registered as ' + name + '.');
    return member;
  }

  async function issueToken(member) {
    const token = newToken();
    const tokenHash = await hash(token);
    await store.put('token/' + tokenHash, member.name);
    member.tokenHash = tokenHash;
    member.tokenIssuedAt = new Date(now()).toISOString();
    await store.put('member/' + member.name, member);
    return token;
  }

  async function addMember(request) {
    await requireAdmin(request);
    const body = await readJson(request);
    const name = checkName(body && body.name);
    return exclusive(async () => {
      if (await store.get('member/' + name)) throw new Refusal(409, 'member_exists', name + ' is already a member.');
      const member = { name, addedAt: new Date(now()).toISOString(), tokenHash: null, tokenIssuedAt: null };
      const token = await issueToken(member);
      return json(201, { name, token });
    });
  }

  async function dropToken(member) {
    if (member.tokenHash) await store.delete('token/' + member.tokenHash);
    member.tokenHash = null;
    member.tokenIssuedAt = null;
  }

  // Replace a member's token (or issue one after a revoke). The old token stops working at once.
  async function rotateToken(request, name) {
    await requireAdmin(request);
    checkName(name);
    return exclusive(async () => {
      const member = await requireMember(name);
      await dropToken(member);
      return json(200, { name, token: await issueToken(member) });
    });
  }

  async function revokeToken(request, name) {
    await requireAdmin(request);
    checkName(name);
    return exclusive(async () => {
      const member = await requireMember(name);
      await dropToken(member);
      await store.put('member/' + name, member);
      return json(200, { name, hasToken: false });
    });
  }

  async function removeMember(request, name) {
    await requireAdmin(request);
    checkName(name);
    return exclusive(async () => {
      const member = await requireMember(name);
      await dropToken(member);
      await store.delete('snapshot/' + name);
      await store.delete('member/' + name);
      return json(200, { name, removed: true });
    });
  }

  async function listMembers(request) {
    await requireAdmin(request);
    const members = [...(await store.list({ prefix: 'member/' })).values()]
      .map(({ name, addedAt, tokenHash, tokenIssuedAt }) => ({ name, addedAt, hasToken: !!tokenHash, tokenIssuedAt }));
    return json(200, { members });
  }

  async function putSnapshot(request, name) {
    const who = await caller(request);
    if (who.member !== name) {
      throw new Refusal(403, 'forbidden', 'A member token writes only its own member\'s snapshot.');
    }
    const body = checkSnapshot(await readJson(request), now());
    return exclusive(async () => {
      // Check again: the token may have been rotated or the member removed while the body arrived.
      if ((await caller(request)).member !== name) throw new Refusal(401, 'unauthorized', 'This token is unknown, revoked or replaced.');
      const record = {
        version: body.version, reportedAt: body.reportedAt, receivedAt: new Date(now()).toISOString(), data: body.data,
      };
      await store.put('snapshot/' + name, record);
      return json(200, { name, version: record.version, reportedAt: record.reportedAt, receivedAt: record.receivedAt });
    });
  }

  async function team(request) {
    await requireReader(request);
    const members = await store.list({ prefix: 'member/' });
    const snapshots = await store.list({ prefix: 'snapshot/' });
    return json(200, {
      serverTime: new Date(now()).toISOString(),
      members: [...members.values()].map(({ name }) => ({ name, snapshot: snapshots.get('snapshot/' + name) || null })),
    });
  }

  async function oneSnapshot(request, name) {
    await requireReader(request);
    checkName(name);
    await requireMember(name);
    return json(200, {
      serverTime: new Date(now()).toISOString(), name, snapshot: (await store.get('snapshot/' + name)) || null,
    });
  }

  const routes = [
    [/^\/v1\/members$/, { GET: listMembers, POST: addMember }],
    [/^\/v1\/members\/([^/]+)$/, { DELETE: removeMember }],
    [/^\/v1\/members\/([^/]+)\/token$/, { POST: rotateToken, DELETE: revokeToken }],
    [/^\/v1\/snapshots$/, { GET: team }],
    [/^\/v1\/snapshots\/([^/]+)$/, { GET: oneSnapshot, PUT: putSnapshot }],
  ];

  return async function handle(request) {
    try {
      const early = answerWithoutStore(request);
      if (early) return early;
      const { pathname } = new URL(request.url);
      for (const [pattern, methods] of routes) {
        const match = pattern.exec(pathname);
        if (!match) continue;
        const action = methods[request.method];
        if (!action) throw new Refusal(405, 'method_not_allowed', 'Use ' + Object.keys(methods).join(' or ') + '.');
        // Names never need escaping, so a percent sign is simply an invalid name.
        return await action(request, ...match.slice(1));
      }
      throw new Refusal(404, 'not_found', 'No such endpoint.');
    } catch (error) {
      if (error instanceof Refusal) return json(error.status, { error: error.code, message: error.message });
      return json(500, { error: 'server_error', message: 'The sync server failed to answer.' });
    }
  };
}

module.exports = { createSyncHandler, answerWithoutStore, MemoryStore, api };
