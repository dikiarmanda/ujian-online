import { z } from "zod";
import { resetParticipantSession } from "@/server/auth/service";
import { createExam, deleteExam, updateExam, getOmbnPesertaCount } from "@/server/exams";
import { releaseLock } from "@/server/grading";
import { json, readBody, requestIp, requireApiUser, withErrors } from "@/server/http";
import { storeQuestionImage } from "@/server/image-upload";
import {
  createQuestionPackage,
  deleteQuestionPackage,
  updateQuestionPackage,
} from "@/server/packages";
import { bulkDeleteQuestions, bulkToggleQuestionStatus, cleanupOrphanedCategories, commitQuestionImport, createCategory, createQuestion, deleteQuestion, stageQuestionImport, toggleQuestionStatus, updateQuestion } from "@/server/questions";
import { syncParticipants, syncExamResultsToOmbn } from "@/server/sync";
import { addExtraTime, finalizeAttempt } from "@/server/attempts";
import { prisma } from "@/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ action: string }> };

export async function POST(req: Request, ctx: Ctx) {
  return withErrors(async () => {
    const user = await requireApiUser(req, ["ADMIN"]);
    const { action } = await ctx.params;
    const ip = requestIp(req);
    if (action === "sinkron") {
      const log = await syncParticipants(user.userId, ip);
      return json({ id: log.id, successCount: log.successCount, failedCount: log.failedCount });
    }
    if (action === "sinkron-hasil-ujian") {
      const body = await readBody(req, z.object({ examId: z.number().int().positive() }));
      const log = await syncExamResultsToOmbn(body.examId, user.userId, ip);
      return json({ id: log.id, successCount: log.successCount, failedCount: log.failedCount });
    }
    if (action === "sesi-login") {
      const body = await readBody(req, z.object({ userId: z.number().int().positive() }));
      await resetParticipantSession(user.userId, body.userId, ip);
      return json({ ok: true });
    }
    if (action === "kategori") {
      const category = await createCategory(await req.json(), user.userId);
      return json({ id: category.id });
    }
    if (action === "cleanup-kategori") {
      const result = await cleanupOrphanedCategories(user.userId, ip);
      return json(result);
    }
    if (action === "soal") {
      const body: { id?: number } = await req.json();
      if (body.id) {
        await updateQuestion(body.id, body, user.userId, ip);
        return json({ id: body.id });
      }
      const question = await createQuestion(body, user.userId, ip);
      return json({ id: question.id });
    }
    if (action === "hapus-soal") {
      const body = await readBody(req, z.object({ id: z.number().int().positive() }));
      await deleteQuestion(body.id, user.userId, ip);
      return json({ ok: true });
    }
    if (action === "toggle-soal") {
      const body = await readBody(req, z.object({ id: z.number().int().positive() }));
      const newStatus = await toggleQuestionStatus(body.id, user.userId, ip);
      return json({ isActive: newStatus });
    }
    if (action === "bulk-toggle-soal") {
      const body = await readBody(req, z.object({ ids: z.array(z.number().int().positive()), activate: z.boolean() }));
      await bulkToggleQuestionStatus(body.ids, body.activate, user.userId, ip);
      return json({ ok: true });
    }
    if (action === "bulk-hapus-soal") {
      const body = await readBody(req, z.object({ ids: z.array(z.number().int().positive()) }));
      await bulkDeleteQuestions(body.ids, user.userId, ip);
      return json({ ok: true });
    }
    if (action === "impor") {
      const body = await readBody(req, z.object({ data: z.string().min(1) }));
      return json(await stageQuestionImport(body.data, user.userId));
    }
    if (action === "impor-simpan") {
      const body = await readBody(
        req,
        z.object({
          token: z.string().regex(/^[a-f0-9]{32}$/),
          rows: z.array(z.number().int().positive()).max(5000),
        }),
      );
      return json(await commitQuestionImport(body.token, body.rows, user.userId, ip));
    }
    if (action === "unggah") {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) throw new Error("Berkas tidak ada.");
      if (!file.type.startsWith("image/") || file.size > 2_000_000) {
        return json({ error: "Unggah gambar maksimal 2 MB." }, 400);
      }
      const result = await storeQuestionImage(file);
      return json({ path: result.path });
    }
    if (action === "ujian") {
      const body = await req.json();
      if (body.id) {
        await updateExam(body.id, body, user.userId, ip);
        return json({ id: body.id });
      }
      const exam = await createExam(body, user.userId, ip);
      return json({ id: exam.id });
    }
    if (action === "paket-soal") {
      const body: { id?: number } = await req.json();
      if (body.id) {
        await updateQuestionPackage(body.id, body, user.userId, ip);
        return json({ id: body.id });
      }
      const pack = await createQuestionPackage(body, user.userId, ip);
      return json({ id: pack.id });
    }
    if (action === "hapus-paket-soal") {
      const body = await readBody(req, z.object({ id: z.number().int().positive() }));
      await deleteQuestionPackage(body.id, user.userId, ip);
      return json({ ok: true });
    }
    if (action === "hapus-ujian") {
      const body = await readBody(req, z.object({ id: z.number().int().positive() }));
      await deleteExam(body.id, user.userId, ip);
      return json({ ok: true });
    }
    if (action === "bulk-ujian") {
      const body = await readBody(
        req,
        z.object({
          ids: z.array(z.number().int().positive()),
          status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
          phase: z.enum(["NOT_STARTED", "RUNNING", "ENDED"]).optional(),
        }),
      );
      if (!body.status && !body.phase) {
        return json({ error: "Pilih status atau phase untuk diupdate." }, 400);
      }
      for (const id of body.ids) {
        await updateExam(id, { status: body.status, phase: body.phase }, user.userId, ip);
      }
      return json({ ok: true, count: body.ids.length });
    }
    if (action === "waktu") {
      const body = await readBody(
        req,
        z.object({
          attemptId: z.number().int().positive(),
          minutes: z.number().int().positive().max(60),
          reason: z.string().trim().min(5).max(500),
        }),
      );
      await addExtraTime(body.attemptId, body.minutes * 60, user.userId, ip, body.reason);
      return json({ ok: true });
    }
    if (action === "kunci") {
      const body = await readBody(
        req,
        z.object({ answerId: z.number().int().positive(), graderId: z.number().int().positive().optional() }),
      );
      await releaseLock(body.answerId, user.userId, body.graderId, ip);
      return json({ ok: true });
    }
    if (action === "akhiri-attempt") {
      const body = await readBody(
        req,
        z.object({ attemptId: z.number().int().positive() }),
      );
      await finalizeAttempt(body.attemptId, "SUBMITTED", user.userId, ip, "manual");
      return json({ ok: true });
    }
    if (action === "hapus-attempt") {
      const body = await readBody(
        req,
        z.object({ attemptId: z.number().int().positive() }),
      );
      await prisma.examAttempt.delete({ where: { id: body.attemptId } });
      return json({ ok: true });
    }
    if (action === "ombn-peserta-count") {
      const body = await readBody(req, z.object({ examId: z.number().int().positive() }));
      const count = await getOmbnPesertaCount(body.examId);
      return json({ count });
    }
    return json({ error: "Tindakan tidak dikenal." }, 404);
  });
}
