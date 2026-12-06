import EmbeddedPostgres from "embedded-postgres";
import { createServer } from "node:net";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runMigrations } from "../../src/db/migrate";

export interface TestDb {
  url: string;
  /** The cluster's data directory (deleted by stop). */
  dir: string;
  stop(): Promise<void>;
}

function openPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

/**
 * A throwaway cluster in `dir`. Its data is never synced to disk (it is deleted on stop), which makes start, migrate
 * and stop several times faster and changes nothing a test can see.
 */
function cluster(dir: string, port: number, persistent = false): EmbeddedPostgres {
  return new EmbeddedPostgres({
    databaseDir: dir,
    user: "postgres",
    password: "postgres",
    port,
    persistent,
    // UTF-8 with C ordering, as CI's Linux clusters and scripts/preview.sh use: on Windows initdb would otherwise pick
    // the system code page (WIN1252), which cannot store characters the server stores.
    initdbFlags: ["--no-sync", "--encoding=UTF8", "--locale=C"],
    postgresFlags: ["-c", "fsync=off", "-c", "synchronous_commit=off", "-c", "full_page_writes=off"],
    onLog: () => {},
    onError: (err) => console.error(err),
  });
}

const urlFor = (port: number, database: string) => `postgres://postgres:postgres@127.0.0.1:${port}/${database}`;

/**
 * Starts a throwaway Postgres (temp data dir, free port) and returns its URL.
 * Call once per test file (beforeAll) and stop() in afterAll.
 * All Drizzle migrations are applied before it returns. `port` fixes the
 * port (the e2e server uses one known to every Playwright process).
 */
export async function startTestDb(opts: { port?: number } = {}): Promise<TestDb> {
  const dir = await mkdtemp(join(tmpdir(), "extra-duty-pg-"));
  const port = opts.port ?? (await openPort());
  const pg = cluster(dir, port);
  try {
    await pg.initialise();
    await pg.start();
    await pg.createDatabase("test");
    await runMigrations(urlFor(port, "test"));
  } catch (err) {
    await pg.stop().catch(() => {});
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
  return {
    url: urlFor(port, "test"),
    dir,
    async stop() {
      try {
        await pg.stop();
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}

/**
 * Builds a data directory at `dir` (which must not exist yet) and leaves it stopped: `prepare` runs against the
 * cluster on `port` with the URL of its "postgres" database. Used for the e2e template (tests/e2e/template-db.ts).
 */
export async function buildDataDir(dir: string, port: number, prepare: (url: (database: string) => string, pg: EmbeddedPostgres) => Promise<void>): Promise<void> {
  const pg = cluster(dir, port, true);
  await pg.initialise();
  await pg.start();
  try {
    await prepare((database) => urlFor(port, database), pg);
  } finally {
    await pg.stop();
  }
}

/** Starts Postgres on a copy of a stopped data directory (from buildDataDir); stop() deletes the copy. */
export async function startCopiedDb(source: string, opts: { port: number; database: string }): Promise<TestDb> {
  const dir = await mkdtemp(join(tmpdir(), "extra-duty-pg-"));
  try {
    await cp(source, dir, { recursive: true });
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
  const pg = cluster(dir, opts.port);
  try {
    await pg.start();
  } catch (err) {
    await pg.stop().catch(() => {});
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
  return {
    url: urlFor(opts.port, opts.database),
    dir,
    async stop() {
      try {
        await pg.stop();
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}
