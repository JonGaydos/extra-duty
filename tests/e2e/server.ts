/**
 * Playwright webServer: an embedded Postgres copied from the migrated and seeded template (tests/e2e/template-db.ts)
 * with the e2e accounts added, then a production build of the app (`next build`, `next start`, in .next-e2e so a
 * running preview's .next is untouched) against it, so pages respond at real speed. With E2E_REUSE_BUILD=1 the build
 * is reused while the source is unchanged (tests/e2e/build-cache.ts). Next's output goes to test-results/e2e-server.log
 * (or the lane folder's). SIGTERM or SIGINT stops Next and Postgres.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, openSync } from "node:fs";
import { dirname, join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { createDb, runInMode } from "@/db/client";
import { seedDemo } from "@/db/demo-seed";
import { ranks, settings, users, vendors, vendorUsers } from "@/db/schema";
import { DEFAULT_SETTINGS } from "@/domain/settings/defaults";
import { E2E, E2E_USERS } from "./env";
import { seedCoordinator } from "./coordinator-fixtures";
import { seedPersonnel } from "./personnel-fixtures";
import { seedAdmin } from "./admin-fixtures";
import { seedVendor } from "./vendor-fixtures";
import { startFakeNominatim } from "./fake-nominatim";
import { seedApprovedW9 } from "./w9-seed";
import { DIST_DIR, NEXT_CLI, ROOT, ensureBuild } from "./build-cache";
import { startSpecDb } from "./template-db";

// E2E_DEMO=staging runs the site as staging on the demo agency (for scripts/capture-screenshots.ts): the live
// database holds the demo data instead of the e2e accounts.
const stagingDemo = process.env.E2E_DEMO === "staging";
const tdb = await startSpecDb(E2E.dbPort);
const db = createDb(tdb.url);
// The template already holds the built-in seed (src/db/seed.ts) in both databases.
async function seedE2E(): Promise<void> {
  // A made-up agency name, the same one the demo data uses.
  await db.insert(settings).values({ value: { agency: { ...DEFAULT_SETTINGS.agency, name: "Bayside County Sheriff's Office" } } });
  const [deputyRank] = await db.select({ id: ranks.id }).from(ranks).where(eq(ranks.name, "Deputy Sheriff"));
  const [vendor] = await db.insert(vendors).values({ name: "Lakeview Community" }).returning();
  for (const u of Object.values(E2E_USERS)) {
    const [row] = await db
      .insert(users)
      .values({
        name: u.name,
        email: u.email,
        emailVerified: true,
        role: u.role,
        rankId: u.role === "personnel" ? deputyRank.id : null,
      })
      .returning();
    if (u.role === "vendor") await db.insert(vendorUsers).values({ userId: row.id, vendorId: vendor.id });
  }
  await seedPersonnel(db);
  await seedCoordinator(db);
  await seedAdmin(db);
  await seedVendor(db);
  // Everyone who works details has an approved W-9, except the two people the specs need without one.
  const noW9 = new Set(["capped@e2e.test", "riley@e2e.test"]);
  const people = await db.select({ id: users.id, email: users.email }).from(users).where(sql`${users.role} <> 'vendor'`);
  // Sequential: each W-9 is stored and recorded in its own transaction.
  for (const p of people) if (!noW9.has(p.email)) await seedApprovedW9(db, p.id);
}
// The W-9s seeded below are stored like uploads: encrypted, in the live folder the server reads.
Object.assign(process.env, { FILE_MASTER_KEY: E2E.appEnv.FILE_MASTER_KEY, STORAGE_DRIVER: "local", ...(E2E.storageDir ? { STORAGE_LOCAL_DIR: E2E.storageDir } : {}) });
const stagingStorage = E2E.storageDir ?? "test-results/e2e-storage";
try {
  if (stagingDemo) {
    Object.assign(process.env, { STORAGE_DRIVER: "local", STORAGE_LOCAL_DIR: stagingStorage });
    await runInMode("live", () => seedDemo(db));
  } else await seedE2E();
} finally {
  await db.$client.end();
}
// Training mode: its own database on the same server (in the template), with the demo data, and its own file folder.
Object.assign(process.env, { STORAGE_DRIVER: "local", TRAINING_STORAGE_LOCAL_DIR: E2E.appEnv.TRAINING_STORAGE_LOCAL_DIR });
const training = createDb(E2E.trainingDatabaseURL);
try {
  await runInMode("training", () => seedDemo(training));
} finally {
  await training.$client.end();
}

mkdirSync(dirname(E2E.serverLog), { recursive: true });
const log = openSync(E2E.serverLog, "w");
const nominatim = await startFakeNominatim(E2E.nominatimPort);
const env = { ...process.env, ...E2E.appEnv, ...(stagingDemo ? { APP_ENV: "staging", STORAGE_LOCAL_DIR: stagingStorage } : {}), DATABASE_URL: tdb.url, NEXT_DIST_DIR: DIST_DIR, NOMINATIM_URL: `http://127.0.0.1:${E2E.nominatimPort}/search`, GOOGLE_MAPS_JS_URL: `http://127.0.0.1:${E2E.nominatimPort}/maps/api/js`, GOOGLE_GEOCODE_URL: `http://127.0.0.1:${E2E.nominatimPort}/maps/api/geocode/json` };
// E2E_REUSE_BUILD=1 reuses the e2e build while the source it was built from is unchanged; otherwise this builds.
// The Next binary is found by an absolute path from the repository root.
// E2E_NEXT_DEV=1 runs the development server instead of a production build, for React's full error messages
// (hydration mismatches report only a code in production). Slower; for investigating, not for test runs.
const dev = process.env.E2E_NEXT_DEV === "1";
if (!dev && !ensureBuild(env, log)) {
  nominatim.close();
  await tdb.stop();
  console.error(`next build failed; see ${E2E.serverLog}`);
  process.exit(1);
}
const next = spawn(process.execPath, [NEXT_CLI, dev ? "dev" : "start", "--port", String(E2E.port)], { stdio: ["ignore", log, log], env: dev ? { ...env, NEXT_DIST_DIR: ".next-e2e-dev" } : env });

let stopping = false;
async function stop(code: number): Promise<void> {
  if (stopping) return;
  stopping = true;
  if (next.exitCode === null && next.signalCode === null) {
    next.kill("SIGTERM");
    await once(next, "exit");
  }
  nominatim.close();
  await tdb.stop();
  process.exit(code);
}

process.on("SIGTERM", () => void stop(0));
process.on("SIGINT", () => void stop(0));
next.on("exit", (code) => void stop(code ?? 1));
