import type { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { documents } from "@/lib/db/schema";
import { getPdf } from "@/lib/r2";
import { error, handleError } from "@/lib/api";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const rows = await getDb().select().from(documents).where(eq(documents.id, id)).limit(1);
    const document = rows[0];
    if (!document || document.userId !== user.id) return error("That document could not be found.", 404);

    const format = request.nextUrl.searchParams.get("format") ?? "pdf";
    const download = request.nextUrl.searchParams.get("download") === "1";
    const safeName = (document.label || "cv")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase()
      .slice(0, 60);

    if (format === "tex") {
      return new Response(document.latex, {
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "content-disposition": `${download ? "attachment" : "inline"}; filename="${safeName}.tex"`,
        },
      });
    }

    if (format === "txt" || format === "ats") {
      return new Response(document.atsText, {
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "content-disposition": `${download ? "attachment" : "inline"}; filename="${safeName}.txt"`,
        },
      });
    }

    let pdf;
    try {
      pdf = await getPdf(document.pdfKey);
    } catch (err) {
      console.error("[r2] could not read a PDF:", err);
      return error("The PDF could not be loaded from storage.", 502);
    }
    if (!pdf) return error("That PDF is no longer available.", 404);

    return new Response(pdf.body, {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `${download ? "attachment" : "inline"}; filename="${safeName}.pdf"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (err) {
    if (err instanceof Error && err.message === "UNAUTHORIZED") return error("Sign in to continue.", 401);
    return handleError(err);
  }
}
