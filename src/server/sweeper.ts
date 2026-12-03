import { ANSWER_GRACE_MS, asExamClock, getExamStatus, legacyPhase } from "@/lib/exam-schedule";
import { finalizeAttempt } from "./attempts";
import { prisma } from "./db";
import { refreshExamCache } from "./exam-state";
import { logEvent, logWarn } from "./logger";
import { redis } from "./redis";

const LOCK_KEY = "lock:penyapu-ujian";

/** Satu proses menyelesaikan attempt kedaluwarsa. Kunci Redis menolak penyapu ganda. */
export async function sweepExpiredAttempts(): Promise<{ closed: number; durationMs: number }> {
  const token = `${process.pid}:${Date.now()}`;
  const locked = await redis.set(LOCK_KEY, token, "EX", 120, "NX");
  if (locked !== "OK") return { closed: 0, durationMs: 0 };
  const started = Date.now();
  let closed = 0;
  try {
    const now = new Date();
    const graceCutoff = new Date(now.getTime() - ANSWER_GRACE_MS);
    const expired = await prisma.examAttempt.findMany({
      where: { status: "IN_PROGRESS", startedAt: { not: null }, expiresAt: { lte: graceCutoff } },
      select: { id: true },
      take: 300,
    });
    for (const row of expired) {
      try {
        await finalizeAttempt(row.id, "TIME_EXPIRED", undefined, undefined, "penyapu");
        closed += 1;
      } catch (error) {
        logWarn("auto_submit_gagal", {
          sesiId: row.id,
          msg: error instanceof Error ? error.message : "penyapu gagal",
        });
      }
    }

    const forced = await prisma.examAttempt.findMany({
      where: {
        status: "IN_PROGRESS",
        startedAt: { not: null },
        exam: { endedAt: { not: null } },
      },
      select: { id: true },
      take: 300,
    });
    for (const row of forced) {
      try {
        await finalizeAttempt(row.id, "TIME_EXPIRED", undefined, undefined, "ujian_diakhiri");
        closed += 1;
      } catch (error) {
        logWarn("auto_submit_gagal", {
          sesiId: row.id,
          msg: error instanceof Error ? error.message : "penyapu gagal menutup ujian yang diakhiri",
        });
      }
    }

    const exams = await prisma.exam.findMany({
      where: { deletedAt: null, status: "PUBLISHED" },
    });
    for (const exam of exams) {
      const nextPhase = legacyPhase(getExamStatus(asExamClock(exam), now));
      if (nextPhase === exam.phase) continue;
      await prisma.exam.update({ where: { id: exam.id }, data: { phase: nextPhase } });
      await refreshExamCache(exam.id);
    }
  } finally {
    const current = await redis.get(LOCK_KEY);
    if (current === token) await redis.del(LOCK_KEY);
  }
  const durationMs = Date.now() - started;
  if (closed > 0) logEvent("penyapu_selesai", { jumlah: closed, durasiMs: durationMs });
  return { closed, durationMs };
}
