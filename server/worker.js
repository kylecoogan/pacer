// Cloudflare Worker entry for the Pacer sync server. One Durable Object holds the whole team, so every
// request runs against one consistent store (and future reservations can be made atomic there).
// The API itself lives in sync-core.cjs, shared with the local runner that the tests use.
import core from './sync-core.cjs';

export class PacerSync {
  constructor(state, env) {
    this.handle = core.createSyncHandler({ store: state.storage, adminToken: env.PACER_ADMIN_TOKEN });
  }

  fetch(request) {
    return this.handle(request);
  }
}

export default {
  fetch(request, env) {
    // Health checks and requests without a token never wake the Durable Object, which has a daily free quota.
    const early = core.answerWithoutStore(request);
    if (early) return early;
    const team = env.PACER_SYNC.get(env.PACER_SYNC.idFromName('team'));
    return team.fetch(request);
  },
};
