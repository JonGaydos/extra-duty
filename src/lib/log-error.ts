/** Drizzle's query errors end with "params: ..." (the query's values, which can be personal data). */
const PARAMS = /\s*params:[\s\S]*$/;

function one(err: unknown): string {
  if (!(err instanceof Error)) return typeof err === "string" ? err.replace(PARAMS, "") : "Unknown error";
  const code = (err as { code?: unknown }).code;
  const tag = typeof code === "string" || typeof code === "number" ? ` [${code}]` : "";
  return `${err.name}${tag}: ${err.message.replace(PARAMS, "")}`;
}

/**
 * An error for the log: its name, code and message, and those of its causes (Drizzle wraps the driver's error), with
 * no query parameters and no stack. Log this instead of the error object, whose message and stack carry the params.
 */
export function errorForLog(err: unknown): string {
  const parts = [one(err)];
  let cur = err instanceof Error ? err.cause : undefined;
  for (let i = 0; cur !== undefined && cur !== null && i < 4; i++) {
    parts.push(one(cur));
    cur = cur instanceof Error ? cur.cause : undefined;
  }
  return parts.join("; caused by ");
}
