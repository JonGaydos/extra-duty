import { byText } from "@/lib/sort";
import { beforeAll, describe, expect, test } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { useTestDb } from "../../setup/test-db";
import { setupFixture } from "../assignments/helpers";
import { auditLog, files, jobAttachments, jobs, vendorDocuments } from "@/db/schema";
import type { Actor } from "@/domain/actor";
import { ForbiddenError, NotFoundError, ValidationError } from "@/domain/errors";
import { deleteStoredFiles, listStoredFiles } from "@/domain/files/cleanup";
import { readStoredFile, storeFile } from "@/domain/files/files";
import { addDeputyDocument, attachContractToJob, removeDeputyDocument } from "@/domain/jobs/attachments";
import { updateSettings } from "@/domain/settings/settings";
import { addVendorDocument } from "@/domain/vendors/vendors";

const PDF = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.from("map body ".repeat(20))]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
const pdf = (filename: string) => ({ body: PDF, filename, contentType: "application/pdf" });
const YEAR = 365 * 24 * 3_600_000;

describe("stored files: list and delete (owner decision 2026-12-06)", () => {
  const get = useTestDb();
  let fx: Awaited<ReturnType<typeof setupFixture>>;
  let deputy: Actor;
  let pastJob: { id: string; number: number };
  let upcomingJob: { id: string; number: number };
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    process.env.STORAGE_DRIVER = "local";
    process.env.STORAGE_LOCAL_DIR = await mkdtemp(join(tmpdir(), "extra-duty-cleanup-"));
    const { db } = get();
    fx = await setupFixture(db, "cleanup");
    deputy = await fx.person();
    const past = (await fx.mkJob()).job;
    // Worked four years ago.
    await db.update(jobs).set({ startAt: new Date(Date.now() - 4 * YEAR), endAt: new Date(Date.now() - 4 * YEAR + 4 * 3_600_000) }).where(eq(jobs.id, past.id));
    pastJob = { id: past.id, number: past.number };
    const upcoming = (await fx.mkJob()).job;
    upcomingJob = { id: upcoming.id, number: upcoming.number };

    ids.oldMap = (await fx.run((tx) => addDeputyDocument(fx.coord, tx, pastJob.id, { label: "Site map", file: pdf("map.pdf") }))).fileId!;
    ids.oldContract = (await fx.run((tx) => attachContractToJob(fx.coord, tx, pastJob.id, { label: "Event contract", file: pdf("contract.pdf") }))).fileId!;
    ids.upcomingLog = (await fx.run((tx) => addDeputyDocument(fx.coord, tx, upcomingJob.id, { label: "Security log form", file: pdf("log.pdf") }))).fileId!;
    ids.vendorDoc = (await fx.run((tx) => addVendorDocument(fx.coord, tx, fx.vendorId, { kind: "contract", label: "Agreement 2022", file: PDF, filename: "agreement.pdf", contentType: "application/pdf" }))).fileId!;
    const removed = await fx.run((tx) => addDeputyDocument(fx.coord, tx, pastJob.id, { label: "Wrong file", file: pdf("wrong.pdf") }));
    await fx.run((tx) => removeDeputyDocument(fx.coord, tx, pastJob.id, removed.id));
    ids.unused = removed.fileId!;
    const logo = await fx.run((tx) => storeFile(fx.coord, tx, { kind: "attachment", filename: "logo.png", contentType: "image/png", body: PNG }, { only: "png" }));
    await fx.run((tx) => updateSettings(fx.coord, tx, { agency: { logoFileId: logo.id, logoWidth: 8, logoHeight: 8, logoTransparent: false } }));
    ids.logo = logo.id;
  });

  test("lists documents, contracts, vendor documents and unused files with where they are used and when last used; never the logo", async () => {
    const { files: list } = await fx.run((tx) => listStoredFiles(fx.coord, tx, {}));
    const byId = new Map(list.map((f) => [f.id, f]));
    expect(byId.has(ids.logo)).toBe(false);
    expect(byId.get(ids.oldMap)).toMatchObject({ category: "document", protected: false, uses: [expect.objectContaining({ number: pastJob.number })] });
    expect(byId.get(ids.oldContract)?.category).toBe("contract");
    expect(byId.get(ids.vendorDoc)?.category).toBe("vendor");
    expect(byId.get(ids.unused)).toMatchObject({ category: "unused", uses: [] });
    expect(byId.get(ids.upcomingLog)).toMatchObject({ category: "document", protected: true });
    expect(byId.get(ids.oldMap)!.lastUsed.getTime()).toBeLessThan(Date.now() - 3 * YEAR);
  });

  test("filters by type and by last used before a date", async () => {
    const docs = await fx.run((tx) => listStoredFiles(fx.coord, tx, { category: "document" }));
    expect(docs.files.every((f) => f.category === "document")).toBe(true);
    const old = await fx.run((tx) => listStoredFiles(fx.coord, tx, { usedBefore: new Date(Date.now() - 3 * YEAR) }));
    expect(old.files.map((f) => f.id).sort(byText)).toEqual([ids.oldContract, ids.oldMap].sort(byText));
    expect(old.totalBytes).toBe(2 * PDF.length);
  });

  test("only coordinators and admins list or delete files", async () => {
    await expect(fx.run((tx) => listStoredFiles(deputy, tx, {}))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(fx.run((tx) => deleteStoredFiles(deputy, tx, [ids.oldMap]))).rejects.toBeInstanceOf(ForbiddenError);
  });

  test("a file on an upcoming detail and the agency logo cannot be deleted", async () => {
    await expect(fx.run((tx) => deleteStoredFiles(fx.coord, tx, [ids.upcomingLog]))).rejects.toBeInstanceOf(ValidationError);
    await expect(fx.run((tx) => deleteStoredFiles(fx.coord, tx, [ids.logo]))).rejects.toBeInstanceOf(NotFoundError);
  });

  test("deleting removes the file from its details and vendor, marks it deleted, audits it and returns the storage keys", async () => {
    const { db } = get();
    const result = await fx.run((tx) => deleteStoredFiles(fx.coord, tx, [ids.oldMap, ids.vendorDoc, ids.unused]));
    expect(result).toMatchObject({ count: 3, bytes: 3 * PDF.length });
    expect(result.storageKeys).toHaveLength(3);
    expect(await db.select().from(jobAttachments).where(eq(jobAttachments.fileId, ids.oldMap))).toHaveLength(0);
    expect(await db.select().from(vendorDocuments).where(eq(vendorDocuments.fileId, ids.vendorDoc))).toHaveLength(0);
    const [row] = await db.select().from(files).where(eq(files.id, ids.oldMap));
    expect(row.deletedAt).not.toBeNull();
    expect(row.deletedBy).toBe(fx.coord.userId);
    expect(await db.select().from(auditLog).where(and(eq(auditLog.action, "file.delete"), eq(auditLog.entityId, ids.oldMap)))).toHaveLength(1);
    await expect(fx.run((tx) => readStoredFile(tx, ids.oldMap))).rejects.toBeInstanceOf(NotFoundError);
    const after = await fx.run((tx) => listStoredFiles(fx.coord, tx, {}));
    expect(after.files.map((f) => f.id)).not.toContain(ids.oldMap);
    // Deleted once: a second delete finds nothing.
    await expect(fx.run((tx) => deleteStoredFiles(fx.coord, tx, [ids.oldMap]))).rejects.toBeInstanceOf(NotFoundError);
  });
});
