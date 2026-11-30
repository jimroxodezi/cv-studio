import "server-only";
import { getDb } from "@/lib/db";
import { documents } from "@/lib/db/schema";
import { deletePdf, newPdfKey, putPdf } from "@/lib/r2";

type NewDocument = Omit<typeof documents.$inferInsert, "id" | "pdfKey" | "userId">;

/**
 * Upload the PDF first, then insert the row. If the insert fails the object is
 * removed again, so the bucket never keeps a file no row points at. Callers get
 * the new document id; the key is an implementation detail they never store.
 */
export async function createDocument(userId: string, pdf: Buffer, values: NewDocument): Promise<string> {
  const pdfKey = newPdfKey(userId);
  await putPdf(pdfKey, pdf);
  try {
    const [created] = await getDb()
      .insert(documents)
      .values({ ...values, userId, pdfKey })
      .returning({ id: documents.id });
    return created.id;
  } catch (err) {
    await deletePdf(pdfKey).catch((cleanup) => {
      console.error("[r2] could not remove an orphaned PDF:", cleanup);
    });
    throw err;
  }
}
