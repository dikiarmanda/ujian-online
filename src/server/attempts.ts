import { Prisma } from "@/generated/prisma/client";
import { asExamClock, entryDeadline, getExamStatus, isAnswerAccepted, MAX_EXTRA_MINUTES } from "@/lib/exam-schedule";
import type { JenjangGroup } from "@/lib/jenjang";
import { writeAudit } from "./audit";
import { prisma } from "./db";
import { AppError } from "./errors";
import { computeDeadline, parseStoredInstant, scoreObjectiveAnswer, type AnswerSnapshot } from "./exam-rules";
import { clockFromCache, readAttemptExpires, readExamState, writeAttemptExpires } from "./exam-state";
import { logEvent, logWarn } from "./logger";
import { packageCacheKey, prefetchExamPackages } from "./packages";
import { redis } from "./redis";
import { sanitizeRichText } from "./rich-text";

export type PublicOption = { id: number; label: string; body: string; imagePath: string | null };
export type PublicQuestion = {
  id: number;
  type: "MULTIPLE_CHOICE" | "ESSAY" | "SHORT_ANSWER";
  body: string;
  imagePath: string | null;
  weight: string;
  options: PublicOption[];
};

type StoredAnswer = AnswerSnapshot & { answeredAt: string | null };

function answersKey(attemptId: number): string {
  return `attempt:${attemptId}:answers`;
}
function metaKey(attemptId: number): string {
  return `attempt:${attemptId}:meta`;
}
function revKey(attemptId: number): string {
  return `attempt:${attemptId}:rev`;
}
function closedKey(attemptId: number): string {
  return `attempt:${attemptId}:closed`;
}
function lockKey(attemptId: number): string {
  return `attempt:${attemptId}:lock`;
}

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

async function withAttemptLock<T>(attemptId: number, fn: () => Promise<T>): Promise<T> {
  for (let i = 0; i < 40; i += 1) {
    const locked = await redis.set(lockKey(attemptId), "1", "EX", 15, "NX");
    if (locked) {
      try {
        return await fn();
      } finally {
        await redis.del(lockKey(attemptId));
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new AppError("Penyimpanan jawaban sedang sibuk. Coba lagi.", 503);
}

export async function readRedisAnswers(attemptId: number): Promise<Record<number, StoredAnswer>> {
  const raw = await redis.hgetall(answersKey(attemptId));
  const result: Record<number, StoredAnswer> = {};
  for (const [field, value] of Object.entries(raw)) {
    result[Number(field)] = JSON.parse(value) as StoredAnswer;
  }
  return result;
}

async function loadPackageQuestions(examPackageId: number): Promise<PublicQuestion[]> {
  const cached = await redis.get(packageCacheKey(examPackageId));
  if (cached) return JSON.parse(cached) as PublicQuestion[];
  const rows = await prisma.examPackageQuestion.findMany({
    where: { examPackageId },
    include: { question: { include: { options: { orderBy: { sortOrder: "asc" } } } } },
    orderBy: { sortOrder: "asc" },
  });
  const pack: PublicQuestion[] = rows.map((row) => ({
    id: row.questionId,
    type: row.question.type,
    body: sanitizeRichText(row.question.body),
    imagePath: row.question.imagePath,
    weight: row.weight.toString(),
    options: row.question.options.map((option) => ({
      id: option.id,
      label: option.label,
      body: sanitizeRichText(option.body),
      imagePath: option.imagePath,
    })),
  }));
  await redis.set(packageCacheKey(examPackageId), JSON.stringify(pack), "EX", 60 * 60 * 6);
  return pack;
}

async function resolveExamPackage(examId: number, jenjangGroup: JenjangGroup) {
  const pack = await prisma.examPackage.findUnique({
    where: { examId_jenjang: { examId, jenjang: jenjangGroup } },
    include: { questions: { include: { question: { include: { options: true } } }, orderBy: { sortOrder: "asc" } } },
  });
  if (!pack) {
    console.error(`ExamPackage tidak ditemukan examId=${examId} jenjang=${jenjangGroup}`);
    throw new AppError(`Paket soal untuk jenjang ${jenjangGroup} belum diatur pada ujian ini.`, 404);
  }
  if (pack.questions.length === 0) throw new AppError("Paket soal masih kosong.", 409);
  return pack;
}

export async function attend(
  examId: number,
  userId: number,
  jenjangGroup: JenjangGroup,
  ipAddress: string,
  userAgent: string | null,
) {
  const exam = await prisma.exam.findUnique({ where: { id: examId, deletedAt: null } });
  if (!exam || exam.status !== "PUBLISHED") throw new AppError("Ujian tidak ditemukan.", 404);
  const now = new Date();
  const scheduleStatus = getExamStatus(asExamClock(exam), now);
  if (scheduleStatus === "selesai") throw new AppError("Ujian sudah ditutup.", 409);
  if (scheduleStatus !== "ruang_tunggu" && scheduleStatus !== "berlangsung") {
    throw new AppError("Absensi belum dibuka.", 409);
  }

  const examPack = await resolveExamPackage(examId, jenjangGroup);
  await prisma.examAttempt.upsert({
    where: { examId_userId: { examId, userId } },
    create: {
      examId,
      userId,
      jenjang: jenjangGroup,
      packageId: examPack.packageId,
      attendedAt: now,
      status: "IN_PROGRESS",
      gradingStatus: "NOT_GRADED",
    },
    update: {
      attendedAt: now,
      jenjang: jenjangGroup,
      packageId: examPack.packageId,
    },
  });
  await writeAudit({ userId, action: "ATTEND", entityType: "exam", entityId: examId, ipAddress, meta: { userAgent } });
  logEvent("absensi", { userId, ujianId: examId, ip: ipAddress });
}

/** Peserta pertama kali mengambil soal: set startedAt/expiresAt atomik & idempoten. */
export async function startAttempt(examId: number, userId: number, jenjangGroup: JenjangGroup, ipAddress?: string) {
  const exam = await prisma.exam.findUnique({ where: { id: examId, deletedAt: null } });
  if (!exam || exam.status !== "PUBLISHED") {
    logWarn("ujian_akses_ditolak", { userId, ujianId: examId, ip: ipAddress, alasan: "ujian tidak ditemukan" });
    throw new AppError("Ujian tidak ditemukan.", 404);
  }

  const now = new Date();
  const scheduleStatus = getExamStatus(asExamClock(exam), now);

  let existing = await prisma.examAttempt.findUnique({ where: { examId_userId: { examId, userId } } });
  let examPack;
  if (existing?.startedAt && existing.expiresAt) {
    if (existing.status !== "IN_PROGRESS") {
      logWarn("ujian_akses_ditolak", { userId, ujianId: examId, ip: ipAddress, alasan: "sudah dikirim", sesiId: existing.id });
      throw new AppError("Ujian ini sudah dikirim.", 409);
    }
    if (exam.endedAt || !isAnswerAccepted(existing.expiresAt, now)) {
      await finalizeAttempt(existing.id, "TIME_EXPIRED", userId, ipAddress, exam.endedAt ? "ujian_diakhiri" : "lapis_1");
      logWarn("ujian_akses_ditolak", { userId, ujianId: examId, ip: ipAddress, alasan: "waktu habis", sesiId: existing.id });
      throw new AppError("Waktu ujian sudah habis. Jawaban tidak dapat diubah.", 409);
    }
    await writeAttemptExpires(examId, userId, existing.expiresAt);
    logEvent("ujian_lanjut", {
      userId,
      ujianId: examId,
      sesiId: existing.id,
      ip: ipAddress,
      sisaWaktuDetik: Math.max(0, Math.floor((existing.expiresAt.getTime() - now.getTime()) / 1000)),
      penyebab: "resume",
    });
    return existing.id;
  }

  if (existing && existing.status !== "IN_PROGRESS") {
    throw new AppError("Ujian ini sudah dikirim.", 409);
  }
  if (scheduleStatus !== "berlangsung") {
    throw new AppError(
      scheduleStatus === "ruang_tunggu" ? "Ujian belum dimulai. Tetap di ruang tunggu." : "Ujian belum dapat dimulai.",
      409,
    );
  }
  const deadline = entryDeadline(exam);
  if (now.getTime() > deadline.getTime()) {
    const selisihDetik = Math.floor((now.getTime() - deadline.getTime()) / 1000);
    logEvent("masuk_ditolak_terlambat", { userId, ujianId: examId, ip: ipAddress, selisihDetik });
    await writeAudit({
      userId,
      action: "masuk_ditolak_terlambat",
      entityType: "exam",
      entityId: examId,
      ipAddress,
      meta: { selisihDetik },
    });
    throw new AppError("Batas keterlambatan sudah lewat. Anda tidak dapat memulai ujian ini.", 409);
  }

  if (!existing?.attendedAt) {
    examPack = await resolveExamPackage(examId, jenjangGroup);
    existing = await prisma.examAttempt.upsert({
      where: { examId_userId: { examId, userId } },
      create: {
        examId,
        userId,
        jenjang: jenjangGroup,
        packageId: examPack.packageId,
        attendedAt: now,
        status: "IN_PROGRESS",
        gradingStatus: "NOT_GRADED",
      },
      update: {
        attendedAt: now,
        jenjang: jenjangGroup,
        packageId: examPack.packageId,
      },
    });
    await writeAudit({ userId, action: "ATTEND", entityType: "exam", entityId: examId, ipAddress, meta: { auto: true, userAgent: "auto-attend" } });
  }

  if (!existing) throw new AppError("Gagal memulai pengerjaan.", 500);
  if (!examPack) {
    examPack = await resolveExamPackage(examId, jenjangGroup);
  }
  const questionIds = examPack.questions.map((item) => item.questionId);
  const questionOrder = exam.shuffleQuestions ? shuffle(questionIds) : questionIds;
  const optionOrder: Record<string, number[]> = {};
  for (const item of examPack.questions) {
    const ids = item.question.options.map((option) => option.id);
    optionOrder[String(item.questionId)] = exam.shuffleOptions ? shuffle(ids) : ids;
  }
  const expiresAt = computeDeadline(now, exam.durationMinutes, exam.endsAt, existing.extraSeconds);

  // Idempotent: only set startedAt if still null
  const updated = await prisma.examAttempt.updateMany({
    where: { id: existing.id, startedAt: null },
    data: {
      startedAt: now,
      expiresAt,
      jenjang: jenjangGroup,
      packageId: examPack.packageId,
      questionOrder,
      optionOrder,
    },
  });

  if (updated.count === 0) {
    const again = await prisma.examAttempt.findUnique({ where: { id: existing.id } });
    if (!again?.startedAt) throw new AppError("Gagal memulai pengerjaan.", 500);
    if (again.expiresAt) await writeAttemptExpires(examId, userId, again.expiresAt);
    return again.id;
  }

  await loadPackageQuestions(examPack.id);
  await writeAttemptExpires(examId, userId, expiresAt);
  await redis.hset(metaKey(existing.id), "lastQuestionIndex", "0", "expiresAt", expiresAt.toISOString());
  await writeAudit({ userId, action: "START_ATTEMPT", entityType: "exam_attempt", entityId: existing.id, ipAddress });
  logEvent("ujian_mulai", {
    userId,
    ujianId: examId,
    sesiId: existing.id,
    ip: ipAddress,
    mulai: now.toISOString(),
    berakhir: expiresAt.toISOString(),
    jumlahSoal: questionIds.length,
  });
  return existing.id;
}

export async function getAttemptState(attemptId: number, userId: number) {
  const attempt = await prisma.examAttempt.findUnique({
    where: { id: attemptId },
    include: {
      exam: true,
      answers: true,
    },
  });
  if (!attempt || attempt.userId !== userId) throw new AppError("Pengerjaan tidak ditemukan.", 404);
  if (!attempt.startedAt || !attempt.expiresAt) throw new AppError("Pengerjaan belum dimulai.", 409);

  const now = new Date();
  if (attempt.status === "IN_PROGRESS" && attempt.expiresAt) {
    const penyebab = attempt.exam.endedAt ? "ujian_diakhiri" : null;
    if (penyebab || !isAnswerAccepted(attempt.expiresAt, now)) {
      await finalizeAttempt(attemptId, "TIME_EXPIRED", userId, undefined, penyebab ?? "lapis_1");
      attempt.status = "TIME_EXPIRED";
    }
  }

  const examPack = await prisma.examPackage.findUnique({
    where: { examId_jenjang: { examId: attempt.examId, jenjang: attempt.jenjang } },
  });
  if (!examPack) throw new AppError("Paket soal tidak ditemukan.", 404);

  const pack = await loadPackageQuestions(examPack.id);
  const order = (attempt.questionOrder as number[]) ?? [];
  const optionOrder = (attempt.optionOrder ?? {}) as Record<string, number[]>;
  const byId = new Map(pack.map((question) => [question.id, question]));
  const questions = order.map((id) => {
    const question = byId.get(id);
    if (!question) throw new AppError("Paket soal tidak lengkap.", 500);
    const optionIds = optionOrder[String(id)];
    const options = optionIds
      ? optionIds.map((optionId) => question.options.find((option) => option.id === optionId)).filter((option): option is PublicOption => Boolean(option))
      : question.options;
    return { ...question, options };
  });
  const redisAnswers = await readRedisAnswers(attemptId);
  const answers: Record<number, StoredAnswer> = {};
  for (const row of attempt.answers) {
    answers[row.questionId] = {
      selectedOptionId: row.selectedOptionId,
      essayText: row.essayText,
      shortAnswerText: row.shortAnswerText,
      isDoubtful: row.isDoubtful,
      answeredAt: row.answeredAt?.toISOString() ?? null,
    };
  }
  Object.assign(answers, redisAnswers);
  const meta = await redis.hgetall(metaKey(attemptId));
  return {
    attemptId: attempt.id,
    examName: attempt.exam.name,
    calculatorMode: attempt.exam.calculatorMode,
    status: attempt.status,
    serverNow: new Date().toISOString(),
    serverTime: new Date().toISOString(),
    expiresAt: attempt.expiresAt.toISOString(),
    deadlineAt: attempt.expiresAt.toISOString(),
    lastQuestionIndex: Number(meta.lastQuestionIndex ?? attempt.lastQuestionIndex ?? 0),
    questions,
    answers,
  };
}

export async function flushAttempt(attemptId: number, force = false): Promise<void> {
  await withAttemptLock(attemptId, async () => {
    if (!force && (await redis.get(closedKey(attemptId)))) return;
    const attempt = await prisma.examAttempt.findUnique({
      where: { id: attemptId },
      include: {
        exam: {
          include: {
            packages: { include: { questions: { include: { question: true } } } },
          },
        },
      },
    });
    if (!attempt) return;
    if (!force && attempt.status !== "IN_PROGRESS") return;
    const pack = attempt.exam.packages.find((p) => p.jenjang === attempt.jenjang);
    const types = new Map((pack?.questions ?? []).map((item) => [item.questionId, item.question.type]));
    for (let pass = 0; pass < 3; pass += 1) {
      const revision = await redis.get(revKey(attemptId));
      const stored = await readRedisAnswers(attemptId);
      const entries = Object.entries(stored);
      if (entries.length) {
        const rows = entries.map(([questionId, answer]) => {
          const id = Number(questionId);
          const type = types.get(id);
          const gradingState = type === "ESSAY" ? "PENDING" : "NOT_REQUIRED";
          return Prisma.sql`(${attemptId}, ${id}, ${answer.selectedOptionId}, ${answer.essayText}, ${answer.shortAnswerText ?? null}, ${answer.isDoubtful ? 1 : 0}, ${parseStoredInstant(answer.answeredAt)}, UTC_TIMESTAMP(3), ${gradingState})`;
        });
        await prisma.$executeRaw`
          INSERT INTO attempt_answers
            (attemptId, questionId, selectedOptionId, essayText, shortAnswerText, isDoubtful, answeredAt, updatedAt, gradingState)
          VALUES ${Prisma.join(rows)}
          ON DUPLICATE KEY UPDATE
            selectedOptionId = VALUES(selectedOptionId),
            essayText = VALUES(essayText),
            shortAnswerText = VALUES(shortAnswerText),
            isDoubtful = VALUES(isDoubtful),
            answeredAt = VALUES(answeredAt),
            updatedAt = UTC_TIMESTAMP(3)
        `;
      }
      const after = await redis.get(revKey(attemptId));
      if (revision === after) break;
    }
  });
}

export async function enqueueFlush(attemptId: number): Promise<void> {
  const { answerQueue } = await import("./queue");
  try {
    await answerQueue.add("flush", { attemptId }, { jobId: `flush-${attemptId}`, delay: 250, removeOnComplete: true, removeOnFail: 50 });
  } catch {
    // Job yang masih menunggu akan membaca revisi terbaru.
  }
}

export async function saveAnswer(
  attemptId: number,
  userId: number,
  input: {
    questionId: number;
    selectedOptionId: number | null;
    essayText: string | null;
    shortAnswerText: string | null;
    isDoubtful: boolean;
    lastQuestionIndex: number;
  },
) {
  const attempt = await prisma.examAttempt.findFirst({
    where: { id: attemptId, userId },
    include: { exam: true },
  });
  if (!attempt) throw new AppError("Pengerjaan tidak ditemukan.", 404);
  if (attempt.status !== "IN_PROGRESS" || (await redis.get(closedKey(attemptId)))) {
    throw new AppError("Waktu ujian sudah habis. Jawaban tidak dapat diubah.", 409);
  }

  // Cek waktu expired - gunakan attempt.expiresAt langsung jika cache kosong
  const now = new Date();
  const cachedExpires = await readAttemptExpires(attempt.examId, userId);
  const effectiveExpires = cachedExpires ?? attempt.expiresAt;

  if (attempt.exam.endedAt || !effectiveExpires || !isAnswerAccepted(effectiveExpires, now)) {
    await finalizeAttempt(
      attemptId,
      "TIME_EXPIRED",
      userId,
      undefined,
      attempt.exam.endedAt ? "ujian_diakhiri" : "lapis_1",
    );
    throw new AppError("Waktu ujian sudah habis. Jawaban tidak dapat diubah.", 409);
  }
  const order = (attempt.questionOrder as number[]) ?? [];
  if (!order.includes(input.questionId)) throw new AppError("Soal tidak termasuk paket ujian ini.", 400);
  const optionOrder = (attempt.optionOrder ?? {}) as Record<string, number[]>;
  const allowed = optionOrder[String(input.questionId)] ?? [];
  const question = await prisma.question.findUnique({ where: { id: input.questionId } });
  if (!question) throw new AppError("Soal tidak ditemukan.", 404);
  if (question.type === "MULTIPLE_CHOICE") {
    if (input.selectedOptionId != null && !allowed.includes(input.selectedOptionId)) {
      throw new AppError("Opsi jawaban tidak valid.", 400);
    }
    input.essayText = null;
    input.shortAnswerText = null;
  } else if (question.type === "SHORT_ANSWER") {
    input.selectedOptionId = null;
    input.essayText = null;
    input.shortAnswerText = (input.shortAnswerText ?? "").slice(0, 500);
  } else {
    input.selectedOptionId = null;
    input.essayText = (input.essayText ?? "").slice(0, 20000);
    input.shortAnswerText = null;
  }
  const payload: StoredAnswer = {
    selectedOptionId: input.selectedOptionId,
    essayText: input.essayText,
    shortAnswerText: input.shortAnswerText,
    isDoubtful: input.isDoubtful,
    answeredAt: new Date().toISOString(),
  };
  await redis.hset(answersKey(attemptId), String(input.questionId), JSON.stringify(payload));
  await redis.hset(metaKey(attemptId), "lastQuestionIndex", String(input.lastQuestionIndex));
  await redis.incr(revKey(attemptId));
  await enqueueFlush(attemptId);
}

export async function finalizeAttempt(
  attemptId: number,
  reason: "SUBMITTED" | "TIME_EXPIRED",
  userId?: number,
  ipAddress?: string,
  penyebab?: "manual" | "lapis_1" | "penyapu" | "ujian_diakhiri",
) {
  const attempt = await prisma.examAttempt.findUnique({
    where: { id: attemptId },
    include: {
      exam: {
        include: {
          packages: { include: { questions: true } },
        },
      },
    },
  });
  if (!attempt) throw new AppError("Pengerjaan tidak ditemukan.", 404);
  if (userId && attempt.userId !== userId) throw new AppError("Pengerjaan tidak ditemukan.", 404);
  if (attempt.status !== "IN_PROGRESS") return;
  const claimed = await prisma.examAttempt.updateMany({
    where: { id: attemptId, status: "IN_PROGRESS" },
    data: { status: reason === "SUBMITTED" ? "SUBMITTED" : "TIME_EXPIRED" },
  });
  console.log("[FINALIZE_ATTEMPT] First status update for attempt", attemptId, "claimed:", claimed.count, "reason:", reason);
  if (claimed.count === 0) return;
  const expiresAt = attempt.expiresAt ?? new Date(0);
  const actual = reason === "SUBMITTED" && expiresAt <= new Date() ? "TIME_EXPIRED" : reason;
  await redis.set(closedKey(attemptId), "1", "EX", 60 * 60 * 24);
  try {
    console.log("[FINALIZE_ATTEMPT] Flushing attempt", attemptId);
    await flushAttempt(attemptId, true);
    console.log("[FINALIZE_ATTEMPT] Flush completed for attempt", attemptId);
    const order = (attempt.questionOrder as number[]) ?? [];
    const pack = attempt.exam.packages.find((p) => p.jenjang === attempt.jenjang);
    const weights = new Map(
      (pack?.questions ?? []).map((item) => [
        item.questionId,
        { weight: Number(item.weight), wrongWeight: Number(item.wrongWeight) },
      ]),
    );
    const questionIds = order.length ? order : [...weights.keys()];
    const questions = questionIds.length
      ? await prisma.question.findMany({
          where: { id: { in: questionIds } },
          include: { shortAnswerKey: true },
        })
      : [];
    const questionById = new Map(questions.map((question) => [question.id, question]));
    const answers = await prisma.attemptAnswer.findMany({
      where: { attemptId },
      include: { selectedOption: true },
    });
    const answerByQuestion = new Map(answers.map((answer) => [answer.questionId, answer]));
    let mcScore = 0;
    let blankEssays = 0;
    let pendingEssays = 0;
    for (const questionId of questionIds) {
      const question = questionById.get(questionId);
      if (!question) continue;
      const answer = answerByQuestion.get(questionId);
      const scoring = weights.get(questionId) ?? {
        weight: Number(question.defaultWeight),
        wrongWeight: Number(question.defaultWrongWeight),
      };
      if (question.type === "ESSAY") {
        const text = (answer?.essayText ?? "").trim();
        if (text) {
          pendingEssays += 1;
          continue;
        }
        blankEssays += 1;
        await prisma.attemptAnswer.upsert({
          where: { attemptId_questionId: { attemptId, questionId } },
          create: {
            attemptId,
            questionId,
            essayText: "",
            score: "0.00",
            gradingState: "GRADED",
            gradedAt: new Date(),
          },
          update: {
            score: "0.00",
            gradingState: "GRADED",
            gradedAt: new Date(),
            lockedById: null,
            lockedAt: null,
          },
        });
        continue;
      }
      if (question.type !== "MULTIPLE_CHOICE" && question.type !== "SHORT_ANSWER") continue;
      const result = scoreObjectiveAnswer({
        type: question.type,
        selectedOptionId: answer?.selectedOptionId ?? null,
        optionIsCorrect: answer?.selectedOption?.isCorrect ?? null,
        shortAnswerText: answer?.shortAnswerText ?? null,
        answerKey: question.shortAnswerKey?.answerKey ?? null,
        weight: scoring.weight,
        wrongWeight: scoring.wrongWeight,
      });
      mcScore += result.score;
      const data = {
        isCorrect: result.isCorrect,
        score: result.score.toFixed(2),
        gradingState: "NOT_REQUIRED" as const,
      };
      if (answer) {
        await prisma.attemptAnswer.update({ where: { id: answer.id }, data });
      } else {
        await prisma.attemptAnswer.create({ data: { attemptId, questionId, ...data } });
      }
    }
    const essayCount = blankEssays + pendingEssays;
    const gradingStatus = essayCount === 0 || pendingEssays === 0 ? "COMPLETED" : blankEssays > 0 ? "PARTIAL" : "NOT_GRADED";
    await prisma.examAttempt.update({
      where: { id: attemptId },
      data: {
        status: actual,
        submittedAt: new Date(),
        mcScore: mcScore.toFixed(2),
        essayScore: pendingEssays > 0 && blankEssays === 0 ? null : "0.00",
        totalScore: pendingEssays === 0 ? mcScore.toFixed(2) : null,
        gradingStatus,
        lastQuestionIndex: Number((await redis.hget(metaKey(attemptId), "lastQuestionIndex")) ?? 0),
      },
    });
    const cause = penyebab ?? (actual === "TIME_EXPIRED" ? "lapis_1" : "manual");
    await writeAudit({
      userId: attempt.userId,
      action: actual === "TIME_EXPIRED" ? "auto_submit" : "SUBMIT",
      entityType: "exam_attempt",
      entityId: attemptId,
      ipAddress,
      meta: { penyebab: cause },
    });
    if (actual === "TIME_EXPIRED") {
      logEvent("auto_submit", {
        userId: attempt.userId,
        ujianId: attempt.examId,
        sesiId: attemptId,
        ip: ipAddress,
        penyebab: cause,
        msg: "Jawaban otomatis dikirim",
      });
    } else {
      logEvent("ujian_selesai", {
        userId: attempt.userId,
        ujianId: attempt.examId,
        sesiId: attemptId,
        ip: ipAddress,
        msg: "Ujian dikirim peserta",
      });
    }
  } catch (error) {
    console.error("[FINALIZE_ATTEMPT] Error finalizing attempt", attemptId, error);
    await redis.del(closedKey(attemptId));
    await prisma.examAttempt
      .updateMany({ where: { id: attemptId, submittedAt: null }, data: { status: "IN_PROGRESS" } })
      .catch(() => undefined);
    throw error;
  }
}

export async function logViolation(
  attemptId: number,
  userId: number,
  input: {
    type: "FULLSCREEN_EXIT" | "TAB_SWITCH" | "WINDOW_BLUR" | "COPY_PASTE" | "RIGHT_CLICK";
    questionNumber?: number;
  },
) {
  const attempt = await prisma.examAttempt.findFirst({
    where: { id: attemptId, userId, status: "IN_PROGRESS" },
    select: { id: true, examId: true },
  });
  if (!attempt) throw new AppError("Pengerjaan tidak ditemukan.", 404);
  await prisma.violationLog.create({
    data: { attemptId, type: input.type, questionNumber: input.questionNumber ?? null },
  });
  const eventByType = {
    TAB_SWITCH: "tab_berpindah",
    FULLSCREEN_EXIT: "fullscreen_keluar",
    WINDOW_BLUR: "window_blur",
    COPY_PASTE: "copy_paste",
    RIGHT_CLICK: "right_click",
  } as const;
  logWarn(eventByType[input.type], {
    userId,
    sesiId: attemptId,
    ujianId: attempt.examId,
    msg: `Pelanggaran ${input.type}`,
    questionNumber: input.questionNumber ?? undefined,
  });
}

export async function addExtraTime(attemptId: number, seconds: number, actorId: number, ipAddress?: string, reason?: string) {
  const alasan = (reason ?? "").trim();
  if (alasan.length < 5) throw new AppError("Alasan minimal 5 karakter.", 400);
  if (seconds < 60 || seconds > MAX_EXTRA_MINUTES * 60) {
    throw new AppError(`Tambahan waktu 1 sampai ${MAX_EXTRA_MINUTES} menit per aksi.`, 400);
  }
  const attempt = await prisma.examAttempt.findUnique({
    where: { id: attemptId },
    include: { exam: true },
  });
  if (!attempt) throw new AppError("Pengerjaan tidak ditemukan.", 404);
  if (attempt.status !== "IN_PROGRESS" || !attempt.startedAt) {
    throw new AppError("Tambah waktu hanya untuk pengerjaan yang masih berjalan.", 409);
  }
  const extraSeconds = attempt.extraSeconds + seconds;
  const expiresAt = computeDeadline(attempt.startedAt, attempt.exam.durationMinutes, attempt.exam.endsAt, extraSeconds);
  await prisma.examAttempt.update({
    where: { id: attemptId },
    data: { extraSeconds, expiresAt },
  });
  await writeAttemptExpires(attempt.examId, attempt.userId, expiresAt);
  await redis.hset(metaKey(attemptId), "expiresAt", expiresAt.toISOString());
  await writeAudit({
    userId: actorId,
    action: "waktu_ditambah",
    entityType: "exam_attempt",
    entityId: attemptId,
    meta: { cakupan: "peserta", pesertaId: attempt.userId, detik: seconds, alasan, expiresAt: expiresAt.toISOString() },
    ipAddress,
  });
}

export async function readAttemptTiming(attemptId: number, userId: number) {
  const attempt = await prisma.examAttempt.findFirst({
    where: { id: attemptId, userId },
    include: { exam: true },
  });
  if (!attempt) throw new AppError("Pengerjaan tidak ditemukan.", 404);
  if (attempt.status === "IN_PROGRESS" && attempt.expiresAt && attempt.startedAt) {
    const now = new Date();
    if (attempt.exam.endedAt || !isAnswerAccepted(attempt.expiresAt, now)) {
      await finalizeAttempt(
        attempt.id,
        "TIME_EXPIRED",
        userId,
        undefined,
        attempt.exam.endedAt ? "ujian_diakhiri" : "lapis_1",
      );
      attempt.status = "TIME_EXPIRED";
    }
  }
  return {
    serverNow: new Date().toISOString(),
    serverTime: new Date().toISOString(),
    deadlineAt: attempt.expiresAt ? attempt.expiresAt.toISOString() : null,
    expiresAt: attempt.expiresAt ? attempt.expiresAt.toISOString() : null,
    status: attempt.status,
  };
}

export async function getExamStateForParticipant(examId: number, userId: number) {
  const state = await readExamState(examId);
  if (!state) throw new AppError("Ujian tidak ditemukan.", 404);
  const now = new Date();
  const clock = clockFromCache(state);
  const scheduleStatus = getExamStatus(clock, now);
  if (scheduleStatus === "ruang_tunggu" || scheduleStatus === "berlangsung") {
    const warmed = await redis.set(`exam:prefetched:${examId}`, "1", "EX", 60 * 60, "NX");
    if (warmed === "OK") {
      await prefetchExamPackages(examId).catch((error) => {
        logWarn("pra_muat_gagal", { ujianId: examId, msg: error instanceof Error ? error.message : "gagal pra-muat soal" });
      });
    }
  }
  const attempt = await prisma.examAttempt.findUnique({
    where: { examId_userId: { examId, userId } },
    select: { id: true, expiresAt: true, startedAt: true, attendedAt: true, status: true },
  });
  if (attempt?.status === "IN_PROGRESS" && attempt.expiresAt && attempt.startedAt) {
    if (clock.endedAt || !isAnswerAccepted(attempt.expiresAt, now)) {
      await finalizeAttempt(
        attempt.id,
        "TIME_EXPIRED",
        userId,
        undefined,
        clock.endedAt ? "ujian_diakhiri" : "lapis_1",
      );
      attempt.status = "TIME_EXPIRED";
    }
  }
  return {
    phase: scheduleStatus === "berlangsung" ? "RUNNING" : scheduleStatus === "selesai" ? "ENDED" : "NOT_STARTED",
    scheduleStatus,
    scheduleMode: clock.scheduleMode,
    serverNow: now.toISOString(),
    serverTime: now.toISOString(),
    startsAt: clock.startsAt.toISOString(),
    endsAt: clock.endsAt.toISOString(),
    expiresAt: attempt?.expiresAt ? attempt.expiresAt.toISOString() : null,
    attended: Boolean(attempt?.attendedAt),
    started: Boolean(attempt?.startedAt),
    status: attempt?.status ?? null,
  };
}
