import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";
import { formatInvoiceNumber, invoiceHref, invoicePath, jobHref, parseInvoiceRef } from "@/domain/links";

const ROOT = join(__dirname, "..", "..", "..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.tsx?$/.test(name) ? [p] : [];
  });
}

/** A detail or invoice path built from an id: `/jobs/${job.id}`, `/invoices/${invoiceId}` and the like. */
const ID_LINK = /(?<!api\/v1)\/(jobs|invoices)\/\$\{[^}]*(\.id|Id|\bid)\}/g;
/** The API keeps ids in its paths (/api/v1/jobs/{id}); that is its contract, not a link anyone reads. */
const ALLOWED = [/^src\/app\/api\//];

describe("numbered links (owner request 2026-11-28)", () => {
  test("no alert, email or page link is built from a detail or invoice id", () => {
    const found: string[] = [];
    for (const path of files(join(ROOT, "src"))) {
      const rel = relative(ROOT, path).replaceAll("\\", "/");
      if (ALLOWED.some((a) => a.test(rel))) continue;
      const src = readFileSync(path, "utf8");
      for (const m of src.matchAll(ID_LINK)) found.push(`${rel}: ${m[0]}`);
    }
    expect(found).toEqual([]);
  });

  test("the helpers build the numbered paths, and an invoice address reads back to its number", () => {
    expect(jobHref({ number: 1042 })).toBe("/jobs/1042");
    expect(jobHref({ number: 9 }, "?tab=manage#ops-plan")).toBe("/jobs/9?tab=manage#ops-plan");
    expect(formatInvoiceNumber("ED-", 4)).toBe("ED-000004");
    expect(invoiceHref({ number: 4 }, "ED-")).toBe("/invoices/ED-000004");
    expect(invoicePath("ED-000004")).toBe("/invoices/ED-000004");
    expect(parseInvoiceRef("ED-000004")).toBe(4);
    expect(parseInvoiceRef("INV000123")).toBe(123);
    expect(parseInvoiceRef("4")).toBe(4);
    expect(parseInvoiceRef("01a22321-0000-4000-8000-000000000000")).toBeNull();
    expect(parseInvoiceRef("../etc")).toBeNull();
  });
});
