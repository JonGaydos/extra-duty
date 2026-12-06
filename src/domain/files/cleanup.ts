import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { files, jobAttachments, jobs, opsPlans, opsPlanVersions, users, vendorDocuments, vendors } from "@/db/schema";
import type { Actor } from "../actor";
import { recordAudit } from "../audit/audit";
import { assertCan } from "../auth/policy";
import { NotFoundError, ValidationError } from "../errors";
import { getSettings } from "../settings/settings";

/**
 * Stored files that coordinators and admins may delete once they are no longer needed (owner decision 2026-12-06):
 * documents for deputies, detail contracts, vendor contracts and documents, ops plans, and files nothing uses any more.
 * W-9s and the agency logo in use are never listed. There are no retention holds: the people deleting decide.
 */

export type FileCategory = "document" | "contract" | "vendor" | "ops_plan" | "unused";

export type FileUse =
  | { kind: "document" | "contract" | "ops_plan"; jobId: string; number: number; title: string; endAt: Date; upcoming: boolean }
  | { kind: "ops_plan_library"; label: string; at: Date }
  | { kind: "vendor"; vendorId: string; vendorName: string; label: string; at: Date };

export type StoredFile = {
  id: string;
  filename: string;
  size: number;
  uploadedAt: Date;
  uploadedBy: string | null;
  category: FileCategory;
  uses: FileUse[];
  /** The latest end of a detail it is on; for a vendor document its expiry, else its upload; unused: the upload. */
  lastUsed: Date;
  /** On a detail that has not ended: it cannot be deleted yet. */
  protected: boolean;
};

export type FileFilter = { category?: FileCategory; usedBefore?: Date; sort?: "oldest" | "largest" };

/** How many rows the page shows at most; the totals cover every match. */
export const FILE_LIST_LIMIT = 300;

const CLOSED_STATES = new Set(["canceled", "declined"]);

/** Every use of the given files, by file id. */
async function usesOf(tx: Tx, fileIds: string[], now: Date): Promise<Map<string, FileUse[]>> {
  if (fileIds.length === 0) return new Map();
  const out = new Map<string, FileUse[]>(fileIds.map((id) => [id, []]));
  const live = (state: string, endAt: Date) => !CLOSED_STATES.has(state) && endAt.getTime() > now.getTime();

  const attached = await tx
    .select({ fileId: jobAttachments.fileId, isContract: jobAttachments.isContract, jobId: jobs.id, number: jobs.number, title: jobs.title, endAt: jobs.endAt, state: jobs.state })
    .from(jobAttachments)
    .innerJoin(jobs, eq(jobs.id, jobAttachments.jobId))
    .where(inArray(jobAttachments.fileId, fileIds));
  for (const a of attached) {
    out.get(a.fileId!)?.push({ kind: a.isContract ? "contract" : "document", jobId: a.jobId, number: a.number, title: a.title, endAt: a.endAt, upcoming: live(a.state, a.endAt) });
  }

  const vendorDocs = await tx
    .select({ fileId: vendorDocuments.fileId, label: vendorDocuments.label, expiresOn: vendorDocuments.expiresOn, createdAt: vendorDocuments.createdAt, vendorId: vendors.id, vendorName: vendors.name })
    .from(vendorDocuments)
    .innerJoin(vendors, eq(vendors.id, vendorDocuments.vendorId))
    .where(inArray(vendorDocuments.fileId, fileIds));
  for (const d of vendorDocs) {
    const at = d.expiresOn ? new Date(`${d.expiresOn}T12:00:00Z`) : d.createdAt;
    out.get(d.fileId!)?.push({ kind: "vendor", vendorId: d.vendorId, vendorName: d.vendorName, label: d.label, at });
  }

  const plans = await tx
    .select({ fileId: opsPlanVersions.fileId, submittedAt: opsPlanVersions.submittedAt, jobId: jobs.id, number: jobs.number, title: jobs.title, endAt: jobs.endAt, state: jobs.state, eventName: opsPlans.eventName, year: opsPlans.year })
    .from(opsPlanVersions)
    .innerJoin(opsPlans, eq(opsPlans.id, opsPlanVersions.opsPlanId))
    .leftJoin(jobs, eq(jobs.id, opsPlans.jobId))
    .where(inArray(opsPlanVersions.fileId, fileIds));
  for (const p of plans) {
    if (p.jobId && p.number !== null && p.endAt && p.state) {
      out.get(p.fileId)?.push({ kind: "ops_plan", jobId: p.jobId, number: p.number, title: p.title ?? "", endAt: p.endAt, upcoming: live(p.state, p.endAt) });
    } else {
      out.get(p.fileId)?.push({ kind: "ops_plan_library", label: p.eventName ? `${p.eventName} ${p.year}` : "Ops plan library", at: p.submittedAt });
    }
  }
  return out;
}

function categoryOf(uses: FileUse[]): FileCategory {
  if (uses.some((u) => u.kind === "ops_plan" || u.kind === "ops_plan_library")) return "ops_plan";
  if (uses.some((u) => u.kind === "vendor")) return "vendor";
  if (uses.some((u) => u.kind === "contract")) return "contract";
  if (uses.some((u) => u.kind === "document")) return "document";
  return "unused";
}

function lastUsedOf(uses: FileUse[], uploadedAt: Date): Date {
  const times = uses.map((u) => ("endAt" in u ? u.endAt : u.at).getTime());
  return new Date(times.length ? Math.max(...times) : uploadedAt.getTime());
}

/** The files that may be listed: not W-9s, not encrypted, not deleted, not the agency logo in use. */
async function candidates(tx: Tx, only?: string[]) {
  const logoId = (await getSettings(tx)).agency.logoFileId ?? null;
  const rows = await tx
    .select({ f: files, uploadedBy: users.name })
    .from(files)
    .leftJoin(users, eq(users.id, files.ownerUserId))
    .where(and(ne(files.kind, "w9"), eq(files.encrypted, false), isNull(files.deletedAt), only ? inArray(files.id, only) : undefined));
  return rows.filter((r) => r.f.id !== logoId);
}

/** Coordinators and admins: stored files with where each is used and when it was last used. */
export async function listStoredFiles(
  actor: Actor,
  tx: Tx,
  filter: FileFilter,
  now: Date = new Date(),
): Promise<{ files: StoredFile[]; totalBytes: number; total: number }> {
  assertCan(actor, "files.manage");
  const rows = await candidates(tx);
  const uses = await usesOf(tx, rows.map((r) => r.f.id), now);
  let list: StoredFile[] = rows.map(({ f, uploadedBy }) => {
    const u = uses.get(f.id) ?? [];
    return {
      id: f.id,
      filename: f.filename,
      size: f.size,
      uploadedAt: f.createdAt,
      uploadedBy,
      category: categoryOf(u),
      uses: u,
      lastUsed: lastUsedOf(u, f.createdAt),
      protected: u.some((x) => "upcoming" in x && x.upcoming),
    };
  });
  if (filter.category) list = list.filter((f) => f.category === filter.category);
  if (filter.usedBefore) list = list.filter((f) => f.lastUsed.getTime() < filter.usedBefore!.getTime());
  list.sort(filter.sort === "largest" ? (a, b) => b.size - a.size || a.lastUsed.getTime() - b.lastUsed.getTime() : (a, b) => a.lastUsed.getTime() - b.lastUsed.getTime() || b.size - a.size);
  return { files: list.slice(0, FILE_LIST_LIMIT), totalBytes: list.reduce((n, f) => n + f.size, 0), total: list.length };
}

/**
 * Deletes files for good: takes each off every detail and vendor that uses it, marks it deleted (the row stays, so ops
 * plan history and the audit log still name it) and returns the storage keys for the caller to remove once the
 * transaction has committed. A file on a detail that has not ended is refused. Audited, one entry per file.
 */
export async function deleteStoredFiles(
  actor: Actor,
  tx: Tx,
  fileIds: string[],
  now: Date = new Date(),
): Promise<{ count: number; bytes: number; storageKeys: string[] }> {
  assertCan(actor, "files.manage");
  const wanted = [...new Set(fileIds)];
  if (wanted.length === 0) throw new ValidationError("Choose at least one file.");
  const rows = await candidates(tx, wanted);
  if (rows.length !== wanted.length) throw new NotFoundError("A chosen file was not found. It may already be deleted. Reload the page.");
  const uses = await usesOf(tx, wanted, now);
  const blocked = rows.filter(({ f }) => (uses.get(f.id) ?? []).some((u) => "upcoming" in u && u.upcoming));
  if (blocked.length) {
    const names = blocked.map(({ f }) => f.filename).join(", ");
    throw new ValidationError(`Still on a detail that has not ended: ${names}. Delete ${blocked.length === 1 ? "it" : "them"} after the detail.`);
  }
  await tx.delete(jobAttachments).where(inArray(jobAttachments.fileId, wanted));
  await tx.delete(vendorDocuments).where(inArray(vendorDocuments.fileId, wanted));
  await tx.update(files).set({ deletedAt: now, deletedBy: actor.userId, updatedAt: now }).where(inArray(files.id, wanted));
  for (const { f } of rows) {
    const u = uses.get(f.id) ?? [];
    await recordAudit(tx, {
      actor,
      action: "file.delete",
      entityType: "file",
      entityId: f.id,
      before: { filename: f.filename, size: f.size, kind: f.kind, category: categoryOf(u), uses: u },
      after: { deletedAt: now },
    });
  }
  return { count: rows.length, bytes: rows.reduce((n, r) => n + r.f.size, 0), storageKeys: rows.map((r) => r.f.storageKey) };
}
