import type { FastifyBaseLogger } from 'fastify';
import type { Config } from './config.js';
import { SecretBox } from './crypto.js';
import type { DB } from './db/index.js';
import { InstagramClient, type ApiMode, type FetchLike } from './instagram/client.js';
import { AccountsRepo } from './repos/accounts.js';
import { InstagramMediaRepo } from './repos/instagram-media.js';
import { MediaRepo } from './repos/media.js';
import { PostsRepo } from './repos/posts.js';
import { SessionsRepo, UsersRepo } from './repos/users.js';

/** Dependencias compartidas por rutas, servicios y programador. */
export type AppContext = {
  config: Config;
  db: DB;
  box: SecretBox;
  users: UsersRepo;
  sessions: SessionsRepo;
  accounts: AccountsRepo;
  media: MediaRepo;
  posts: PostsRepo;
  instagramMedia: InstagramMediaRepo;
  sleep: (ms: number) => Promise<void>;
  /** Cliente de Instagram para el modo de API de una cuenta. */
  igClient: (mode: ApiMode) => InstagramClient;
  now: () => Date;
  logger: FastifyBaseLogger;
};

export type ContextOverrides = {
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
};

export function createContext(
  config: Config,
  db: DB,
  logger: FastifyBaseLogger,
  overrides: ContextOverrides = {},
): AppContext {
  const now = overrides.now ?? (() => new Date());
  const clients = new Map<ApiMode, InstagramClient>();
  const igClient = (mode: ApiMode) => {
    let client = clients.get(mode);
    if (!client) {
      client = new InstagramClient({
        mode,
        host: config.IG_GRAPH_HOST,
        version: config.IG_GRAPH_VERSION,
        fetch: overrides.fetch,
        sleep: overrides.sleep,
        now: () => now().getTime(),
        pollIntervalMs: config.IG_POLL_INTERVAL_MS,
        maxPollIntervalMs: config.IG_POLL_MAX_INTERVAL_MS,
        containerTimeoutMs: config.IG_CONTAINER_TIMEOUT_MS,
      });
      clients.set(mode, client);
    }
    return client;
  };
  return {
    config,
    db,
    box: new SecretBox(config.ENCRYPTION_KEY),
    users: new UsersRepo(db),
    sessions: new SessionsRepo(db),
    accounts: new AccountsRepo(db),
    media: new MediaRepo(db),
    posts: new PostsRepo(db),
    instagramMedia: new InstagramMediaRepo(db),
    sleep: overrides.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    igClient,
    now,
    logger,
  };
}
