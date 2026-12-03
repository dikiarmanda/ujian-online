import { z } from "zod";
import { addTimeForAll, delayExamStart, endExam } from "@/server/exams";
import { json, readBody, requestIp, requireApiUser, withErrors } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const alasan = z.string().trim().min(5, "Alasan minimal 5 karakter.").max(500, "Alasan maksimal 500 karakter.");

const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("tunda"),
    startsAt: z.string().min(1, "Isi jam mulai yang baru."),
    reason: alasan,
  }),
  z.object({
    action: z.literal("tambah"),
    minutes: z.number().int("Menit harus bilangan bulat.").min(1, "Tambahan waktu minimal 1 menit.").max(60, "Tambahan waktu maksimal 60 menit."),
    reason: alasan,
  }),
  z.object({
    action: z.literal("akhiri"),
    reason: alasan,
  }),
]);

export async function POST(req: Request, ctx: Ctx) {
  return withErrors(async () => {
    const user = await requireApiUser(req, ["ADMIN"]);
    const { id } = await ctx.params;
    const examId = Number(id);
    if (!Number.isFinite(examId) || examId < 1) return json({ error: "Ujian tidak ditemukan." }, 404);
    const body = await readBody(req, bodySchema);
    const ip = requestIp(req);
    if (body.action === "tunda") {
      const exam = await delayExamStart(examId, body.startsAt, body.reason, user.userId, ip);
      return json({ id: exam.id, startsAt: exam.startsAt.toISOString(), endsAt: exam.endsAt.toISOString() });
    }
    if (body.action === "tambah") {
      const result = await addTimeForAll(examId, body.minutes, body.reason, user.userId, ip);
      return json({ endsAt: result.endsAt.toISOString(), updatedAttempts: result.updatedAttempts });
    }
    const exam = await endExam(examId, user.userId, ip, body.reason);
    return json({ id: exam.id, endedAt: exam.endedAt?.toISOString() ?? null });
  });
}
