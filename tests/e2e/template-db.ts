/**
 * The e2e template cluster: initialised, migrated and given the built-in seed (src/db/seed.ts) in both the live
 * ("test") and training databases, once per source key, in .local-preview/e2e-template. Each e2e server starts its
 * Postgres on a fresh file copy of it instead of migrating and seeding again. The built-in seed holds no dates, so a
 * copy is the same as a fresh run; everything that depends on the time (the e2e accounts and fixtures, the demo data)
 * is still written by tests/e2e/server.ts when the spec starts.
 */
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createDb } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import { seed } from "@/db/seed";
import { buildDataDir, startCopiedDb, type TestDb } from "../setup/db";
import { ROOT, hashFiles, sourceKey } from "./build-cache";

const TEMPLATE = join(ROOT, ".local-preview", "e2e-template");

function templateKey(): string {
  return hashFiles(["tests/setup/db.ts", "tests/e2e/template-db.ts"], [sourceKey()]);
}

async function migrateAndSeed(url: string): Promise<void> {
  await runMigrations(url);
  const db = createDb(url);
  try {
    await seed(db);
  } finally {
    await db.$client.end();
  }
}

/**
 * Builds the template when it is missing or from other source. `port` is free for the few seconds it takes. With
 * E2E_PREPARED=1 (scripts/e2e-all.sh) the template made at the start of the run is used as it is.
 */
export async function ensureTemplate(port: number): Promise<string> {
  const keyFile = join(TEMPLATE, "KEY");
  if (process.env.E2E_PREPARED === "1" && existsSync(keyFile)) return join(TEMPLATE, "data");
  const key = templateKey();
  if (existsSync(keyFile) && readFileSync(keyFile, "utf8") === key) return join(TEMPLATE, "data");
  // Built beside the template and moved into place, so a lane never copies a half-built one.
  const building = `${TEMPLATE}.${process.pid}`;
  rmSync(building, { recursive: true, force: true });
  await buildDataDir(join(building, "data"), port, async (url, pg) => {
    for (const database of ["test", "training"]) {
      await pg.createDatabase(database);
      await migrateAndSeed(url(database));
    }
  });
  writeFileSync(join(building, "KEY"), key);
  rmSync(TEMPLATE, { recursive: true, force: true });
  try {
    renameSync(building, TEMPLATE);
  } catch {
    // Another server moved its own copy into place first; that one is the same.
    rmSync(building, { recursive: true, force: true });
  }
  return join(TEMPLATE, "data");
}

/** A Postgres for one e2e server, on `port`, from a copy of the template. Its URL is the live "test" database. */
export async function startSpecDb(port: number): Promise<TestDb> {
  return startCopiedDb(await ensureTemplate(port), { port, database: "test" });
}
