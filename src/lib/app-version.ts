import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * This install's version, from package.json in the app's folder (the image copies it there). Read from the file, not
 * imported, so every runtime that loads it (the server, the worker, the test runners) reads it the same way.
 */
export const APP_VERSION: string = (JSON.parse(readFileSync(join(/*turbopackIgnore: true*/ process.cwd(), "package.json"), "utf8")) as { version: string }).version;
