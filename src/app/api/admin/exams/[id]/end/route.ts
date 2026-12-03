import { z } from "zod";
import { endExam } from "@/server/exams";
import { json, readBody, requestIp, requireApiUser, withErrors } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  return withErrors(async () => {
    const user = await requireApiUser(req, ["ADMIN"]);
    const { id } = await ctx.params;
    const examId = Number(id);
    const body = await readBody(req, z.object({ reason: z.string().trim().min(5).max(500) }));
    const exam = await endExam(examId, user.userId, requestIp(req), body.reason);
    return json({ id: exam.id, phase: exam.phase, endedAt: exam.endedAt?.toISOString() ?? null });
  });
}
