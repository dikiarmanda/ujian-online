import { z } from "zod";
import { bulkReportWorkbook, bulkReport } from "@/server/reports";
import { json, readBody, requireApiUser, withErrors } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function formatDateForFilename(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export async function POST(req: Request) {
  return withErrors(async () => {
    await requireApiUser(req, ["ADMIN"]);
    const body = await readBody(req, z.object({ ids: z.array(z.number().int().positive()) }));

    const ids = body.ids;
    if (!ids || ids.length === 0) {
      return json({ error: "Tidak ada sesi yang dipilih." }, 400);
    }

    const reports = await bulkReport(ids);
    if (reports.length === 0) {
      return json({ error: "Gagal mengambil data laporan." }, 500);
    }

    const firstReport = reports[0].report;
    const baseFilename = `laporan-ujian-${formatDateForFilename(firstReport.startsAt)}`;
    const workbookBody = bulkReportWorkbook(reports);

    return new Response(workbookBody, {
      headers: {
        "content-type": "application/vnd.ms-excel; charset=utf-8",
        "content-disposition": `attachment; filename="${baseFilename}.xls"`,
      },
    });
  });
}
