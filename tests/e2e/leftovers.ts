/**
 * Windows only: cleaning up after an e2e server that did not stop. Windows has no SIGTERM, so when Playwright stops
 * the server there it ends the process outright and none of the server's stop handlers run; the embedded Postgres
 * (and sometimes Next) is left running, holding its port, and the next run fails with "webServer exited early".
 * So the server, before it starts, stops whatever still listens on its ports (only a postgres.exe or node.exe, never
 * another program) and deletes the data folder the earlier run recorded; and while it runs it also stops on 'exit',
 * SIGBREAK and when its parent process is gone (see tests/e2e/server.ts). Linux and macOS never call this.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ROOT } from "./build-cache";

/** Ends a process and every process it started. */
export function killTree(pid: number): void {
  spawnSync("taskkill", ["/pid", String(pid), "/t", "/f"], { stdio: "ignore" });
}

/** The image name of a running process ("postgres.exe"), or null when there is none. */
function imageName(pid: number): string | null {
  const out = spawnSync("tasklist", ["/fi", `PID eq ${pid}`, "/fo", "csv", "/nh"], { encoding: "utf8" }).stdout ?? "";
  const m = /^"([^"]+)","(\d+)"/m.exec(out);
  return m && Number(m[2]) === pid ? m[1].toLowerCase() : null;
}

/** The processes listening on a TCP port, from netstat. */
function listeners(port: number): number[] {
  const out = spawnSync("netstat", ["-ano"], { encoding: "utf8" }).stdout ?? "";
  const pids = new Set<number>();
  for (const line of out.split(/\r?\n/)) {
    const [proto, local, , state, pid] = line.trim().split(/\s+/);
    if (proto === "TCP" && state === "LISTENING" && local?.endsWith(`:${port}`) && Number(pid) > 0) pids.add(Number(pid));
  }
  return [...pids];
}

/** Stops a leftover `image` (postgres.exe, node.exe) listening on `port`. Another program on the port is left alone. */
function freePort(port: number, image: string): void {
  for (const pid of listeners(port)) {
    if (imageName(pid) !== image) continue;
    console.error(`e2e server: stopping a leftover ${image} (pid ${pid}) on port ${port}`);
    killTree(pid);
  }
}

/** Where a running server records its Postgres data folder, one file per database port. */
const stateFile = (dbPort: number) => join(ROOT, ".local-preview", `e2e-server-${dbPort}.json`);

/** Stops what an earlier server left on these ports, and deletes the data folder it recorded. */
export function stopLeftovers(ports: { db: number; app: number; nominatim: number }): void {
  freePort(ports.db, "postgres.exe");
  freePort(ports.app, "node.exe");
  freePort(ports.nominatim, "node.exe");
  const file = stateFile(ports.db);
  if (!existsSync(file)) return;
  try {
    const { dir } = JSON.parse(readFileSync(file, "utf8")) as { dir?: string };
    // Retries: Windows keeps the files locked for a moment after the process ends.
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (err) {
    console.error(`e2e server: could not remove the earlier run's data folder: ${String(err)}`);
  }
  rmSync(file, { force: true });
}

/** Records this server's Postgres data folder, for the next run to delete if this one is left running. */
export function recordDataDir(dbPort: number, dir: string): void {
  mkdirSync(dirname(stateFile(dbPort)), { recursive: true });
  writeFileSync(stateFile(dbPort), JSON.stringify({ dir }));
}

/** Synchronous, for the 'exit' handler: ends the Postgres running on `dir`, from its postmaster.pid. */
export function killPostgres(dir: string): void {
  const pidFile = join(dir, "postmaster.pid");
  if (!existsSync(pidFile)) return;
  const pid = Number(readFileSync(pidFile, "utf8").split(/\r?\n/)[0]);
  if (pid > 0 && imageName(pid) === "postgres.exe") killTree(pid);
}
