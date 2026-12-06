"use server";

import { deleteStoredFiles } from "@/domain/files/cleanup";
import { getStorage } from "@/lib/storage";
import { withTx } from "@/ui/shell/request";
import { plural } from "../../_personnel/format";
import { actOutsideTx, type ActionResult } from "../../_personnel/result";
import { sizeText } from "./size";

/**
 * Deletes the chosen files for good. The database change commits first; the stored objects are removed after it, so
 * a failure there leaves only an unreferenced object, never a detail pointing at a missing file.
 */
export async function deleteFilesAction(ids: string[]): Promise<ActionResult> {
  return actOutsideTx(async (actor) => {
    const done = await withTx((tx) => deleteStoredFiles(actor, tx, Array.isArray(ids) ? ids.map(String) : []));
    const storage = getStorage();
    for (const key of done.storageKeys) {
      await storage.remove(key).catch((e: unknown) => console.error("A deleted file's stored object was not removed:", key, e instanceof Error ? e.message : e));
    }
    return { ok: true, message: `Deleted ${plural(done.count, "file")}. ${sizeText(done.bytes)} freed.` };
  });
}
