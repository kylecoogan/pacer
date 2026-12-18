# Pacer sync server

The sync server lets a small team share Pacer snapshots. Each member's Pacer sends its own snapshot, and any member can read the whole team's. It is a Cloudflare Worker with one Durable Object for the team. The same handler runs in Node for tests.

| File | Contents |
| --- | --- |
| `sync-core.cjs` | The HTTP API. It uses only web-standard `Request`, `Response` and `crypto`, never Node built-ins |
| `local.cjs` | A local runner on `127.0.0.1` with data in memory, for tests and trials |
| `worker.js`, `wrangler.json` | The Worker entry and its deploy settings |
| `admin.cjs` | The admin command that adds, rotates, revokes and removes a member in this server and in agent-mail together |
| `deploy-wizard.sh`, `deploy-wizard-calls.cjs` | The guided deploy to Cloudflare, and the HTTP calls it makes |

## API

Send tokens as `Authorization: Bearer <token>`. Bodies are JSON, at most 64 KB (65536 bytes).

| Request | Token | Result |
| --- | --- | --- |
| `GET /v1/health` | None | `{ ok, service, api }` |
| `POST /v1/members` `{ name }` | Admin | `201 { name, token }` |
| `GET /v1/members` | Admin | `{ members: [{ name, addedAt, hasToken, tokenIssuedAt }] }` |
| `POST /v1/members/<name>/token` | Admin | `{ name, token }`. Rotates: the old token stops working |
| `DELETE /v1/members/<name>/token` | Admin | Revokes the token. The member and their last snapshot stay |
| `DELETE /v1/members/<name>` | Admin | Removes the member and their snapshot |
| `PUT /v1/snapshots/<name>` `{ version, reportedAt, data }` | That member | `{ name, version, reportedAt, receivedAt }` |
| `GET /v1/snapshots` | Any member, or admin | `{ serverTime, members: [{ name, snapshot }] }` |
| `GET /v1/snapshots/<name>` | Any member, or admin | `{ serverTime, name, snapshot }` |

`snapshot` is `null` until the member first sends one. Otherwise it is `{ version, reportedAt, receivedAt, data }`. `version` is the snapshot schema version, a whole number from 1. The server stores `data` as sent and accepts any version, so readers decide what they understand. `reportedAt` is the sender's clock, a full ISO 8601 timestamp with seconds and a zone (for example `2026-10-13T20:00:00Z`), at most 5 minutes ahead of the server. `receivedAt` is the server's clock.

Member names use 1 to 64 lowercase letters, digits, `_` or `-`, with no dots. They match the member's agent-mail name.

Errors return `{ error, message }`:

| Status | `error` | Cause |
| --- | --- | --- |
| 400 | `invalid_name`, `invalid_json`, `invalid_snapshot` | A malformed name or body |
| 400 | `clock_ahead` | `reportedAt` is more than 5 minutes ahead of the server. The sender may keep trying: a send works once its clock is right |
| 401 | `unauthorized` | No token, or an unknown, revoked or replaced one. Any request except the health check gets this without a bearer token |
| 403 | `forbidden` | A member writing another member's snapshot, the admin writing any snapshot, or a member managing members |
| 404 | `unknown_member`, `not_found` | No such member or endpoint |
| 405 | `method_not_allowed` | Wrong method for the endpoint |
| 409 | `member_exists` | The name is taken |
| 413 | `too_large` | A body over 64 KB |

Member tokens are random, shown once when issued and stored only as SHA-256 hashes. The admin token is a deploy secret, `PACER_ADMIN_TOKEN`, so changing members never needs a redeploy. Member changes run one at a time, so only one add of a name succeeds and only the most recently issued token works.

The Worker answers the health check, and any request without a bearer token, before it reaches the Durable Object, so that traffic does not use the Durable Object's free quota.

The server keeps each member's latest snapshot until a newer one replaces it or the admin removes the member. It never trims the history inside a snapshot, so the 8 days that Pacer sends are kept. Storage keys are grouped by kind (`member/`, `token/`, `snapshot/`), and future reservations can use their own group in the same Durable Object.

## Manage members in both services

Each member has one name in Pacer and in agent-mail. `admin.cjs` changes both at once, so use it instead of calling either admin API by hand:

```sh
node server/admin.cjs add <name>      # adds the member and prints a Pacer token and an agent-mail token
node server/admin.cjs rotate <name>   # replaces both member tokens and prints the new ones; lets a revoked member back in
node server/admin.cjs revoke <name>   # stops both member tokens; the member stays in both services
node server/admin.cjs remove <name>   # removes the member from both services and deletes their Pacer snapshot
```

Set `PACER_SYNC_URL` and `AGENT_MAIL_URL` to the two services. Each must use `https`, unless it runs on this computer, so that no admin token crosses the network in the clear. The command checks both addresses before it asks for a token or sends anything, and it never follows a redirect. Set `PACER_ADMIN_TOKEN` and `AGENT_MAIL_ADMIN_TOKEN` to the admin tokens, or leave them unset and type them at the hidden prompt. The command never takes a token on the command line and never prints an admin token. It prints each member token once, on standard output.

A new member's name must suit both services: 1 to 32 lowercase letters, digits, `_` or `-`, starting with a letter or digit, with no dots, and not `team` or `agent-mail` (agent-mail keeps those). `rotate`, `revoke` and `remove` accept any name either service allows, so they can clear up any member. If only Pacer has the member and agent-mail does not accept the name, `rotate` changes nothing. The command checks the name, then reads both member lists to check that both services answer and accept their admin tokens. It changes neither service unless all of these pass.

Pacer changes first, then agent-mail. If agent-mail then refuses:

| Command | Result |
| --- | --- |
| `add` | The member is taken out of Pacer again, so neither service changes. If that also fails, the command says the member may still be in Pacer |
| `rotate` | The new Pacer token is printed, and the agent-mail token is unchanged. Run `rotate` again to replace both |
| `revoke` | The Pacer token no longer works, and the agent-mail token is unchanged. Run `revoke` again to finish |
| `remove` | The member and their snapshot are out of Pacer, and the member is still in agent-mail. Run `remove` again to finish |

Only a 4xx with the service's own JSON error counts as a refusal. After any other failure (no answer, a timeout, a 5xx, a 408, a redirect or a web page) the change may have been made. Then `add` takes the member out of each service that may have added them. If another admin added the same name there at the same time, that undoes their add too, and the message says so. If a service does not have the member yet, the lost add could still arrive, so `add` exits 3 and says to run it again. The other commands exit 3, say the change may have been made, and name the command to run again. A rotated, revoked or removed token cannot be brought back, so those three are finished rather than undone. Running `revoke` or `remove` again is safe.

After `revoke`, the member is still registered in both services, with their Pacer snapshot and their mail, and no one holds a working token. Pacer deletes the token. agent-mail has no revoke of its own, so the command replaces the token there and throws the new one away without showing it. agent-mail does not record this as a revoke: its member list looks the same, and the command cannot tell whether a member was revoked there before. Running `revoke` again is harmless. If the member is missing from one service, the command stops the token in the other and says so.

If only agent-mail has the member, run `remove` and then `add`. When a member is removed, agent-mail sets their old mail and offers aside, so the re-added member starts with none.

To let a revoked member back in, run `rotate`. It prints new tokens for both services and keeps the snapshot and mail. `rotate` also adds a member to agent-mail if only Pacer has them, which repairs a half-registered member without losing their snapshot.

Exit codes: 0 done; 1 refused, nothing changed; 2 a bad command, name or setting, nothing changed; 3 the two services now differ or may differ, and the message says how and what to run next. An `add` that is undone after an unclear answer also exits 1, although it may have undone another admin's add of that name, as its message says.

## Run it in a test

Use made-up tokens only.

```js
const { startServer, spawnServer } = require('../../server/local.cjs');

// Same process: call it with fetch.
const server = await startServer({ adminToken: 'made-up-admin-token' });
t.after(() => server.close());

// Child process: use this when the test runs commands with spawnSync, which blocks the test's own event loop.
const child = await spawnServer({ adminToken: 'made-up-admin-token' });
t.after(() => child.stop()); // Stops only this server, by its own process.
```

Both pick a free port and return its `url`. If the child has not started within `startTimeoutMs` (default 10000), `spawnServer` stops it and rejects. Each start has an empty store, so a test creates its members with the admin token first.

To try it by hand, set `PACER_ADMIN_TOKEN` to a made-up value and run `node server/local.cjs --port 8787`.

The admin command's tests (`tests/server/admin-both.test.cjs`) run against a small stand-in for agent-mail's admin API. To run them against agent-mail itself, set `AGENT_MAIL_DIR` to a clone of agent-mail with its dependencies installed. The tests then start it with `wrangler dev` on this computer, which needs no Cloudflare account. CI uses the stand-in only.

Last run against agent-mail itself: 2026-12-18, agent-mail `team-mode` at commit `f11eafc`, on Windows with Node 24. In PowerShell, `$env:AGENT_MAIL_DIR = '<agent-mail clone>'; node --test tests/server/admin-both.test.cjs` passed all 40 tests.

## Deploy

You need Node.js 24 and a free Cloudflare account with a `workers.dev` subdomain. No paid plan, Zero Trust or domain is needed. On Windows, use Git Bash:

```sh
bash server/deploy-wizard.sh
```

The wizard goes through six stages and stops with a reason if one fails:

1. Checks Node.js and downloads a pinned Wrangler with `npx`. Wrangler is not added to Pacer's dependencies.
2. Signs you in to Cloudflare, if you are not signed in already.
3. Deploys `wrangler.json`: the Worker `pacer-sync`, its Durable Object and a SQLite-backed migration, which the free plan requires.
4. Makes a random admin token and sets it as the Worker secret `PACER_ADMIN_TOKEN`.
5. Calls `GET /v1/health`, and checks that the server accepts the admin token.
6. Adds you as a member, shows your Pacer token once, and says what to enter on Pacer's **Team** settings page. If agent-mail is set up on this computer and has no such member, you are added there too. If it has one already, its mail and token stay as they are.

The server address and the admin token are saved in `~/.config/pacer/admin.env`. The token is never shown. Do not put it in `wrangler.json` or anywhere else in the repo.

It is safe to run the wizard again, after a failure or to deploy a new version. It keeps the admin token and the members, and asks before it replaces a member's Pacer token. To replace the admin token, delete the `PACER_ADMIN_TOKEN` line from `~/.config/pacer/admin.env` and run the wizard again.

`admin.cjs` reads its settings only from the environment. Load both services' files for one command, in parentheses so that the tokens do not stay in your shell:

```sh
(set -a; . ~/.config/pacer/admin.env; . ~/.config/agent-mail/admin.env; node server/admin.cjs add <name>)
```

The wizard's tests use stand-ins for Wrangler and Cloudflare. A real deploy has not been tested yet.

Keep local secrets in `.dev.vars`, which Git ignores.
