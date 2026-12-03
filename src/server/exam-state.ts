import type { ExamPhase, ScheduleMode, ExamStatus } from "@/generated/prisma/client";
import type { ExamClock } from "@/lib/exam-schedule";
import { prisma } from "./db";
import { parseStoredInstant } from "./exam-rules";
import { redis } from "./redis";

export type ExamStateCache = {
  phase: ExamPhase;
  startedAt: string | null;
  status: ExamStatus;
  scheduleMode: ScheduleMode;
  attendanceOpensAt: string;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  lateEntryMinutes: number | null;
  endedAt: string | null;
};

function stateKey(examId: number): string {
  return `exam:state:${examId}`;
}

export function attemptExpiresKey(examId: number, userId: number): string {
  return `attempt:${examId}:${userId}`;
}

export async function writeExamState(examId: number, state: ExamStateCache): Promise<void> {
  await redis.set(stateKey(examId), JSON.stringify(state), "EX", 60 * 60 * 24);
}

function cacheFromExam(exam: ExamClock & { phase: ExamPhase }): ExamStateCache {
  return {
    phase: exam.phase,
    startedAt: exam.startedAt?.toISOString() ?? null,
    status: exam.status,
    scheduleMode: exam.scheduleMode,
    attendanceOpensAt: exam.attendanceOpensAt.toISOString(),
    startsAt: exam.startsAt.toISOString(),
    endsAt: exam.endsAt.toISOString(),
    durationMinutes: exam.durationMinutes,
    lateEntryMinutes: exam.lateEntryMinutes,
    endedAt: exam.endedAt?.toISOString() ?? null,
  };
}

export function clockFromCache(cache: ExamStateCache): ExamClock {
  return {
    status: cache.status,
    scheduleMode: cache.scheduleMode,
    phase: cache.phase,
    attendanceOpensAt: new Date(cache.attendanceOpensAt),
    startsAt: new Date(cache.startsAt),
    endsAt: new Date(cache.endsAt),
    durationMinutes: cache.durationMinutes,
    lateEntryMinutes: cache.lateEntryMinutes,
    startedAt: cache.startedAt ? new Date(cache.startedAt) : null,
    endedAt: cache.endedAt ? new Date(cache.endedAt) : null,
  };
}

export async function refreshExamCache(examId: number): Promise<ExamStateCache | null> {
  const exam = await prisma.exam.findUnique({
    where: { id: examId, deletedAt: null },
  });
  if (!exam) return null;
  const state = cacheFromExam(exam);
  await writeExamState(examId, state);
  return state;
}

export async function readExamState(examId: number): Promise<ExamStateCache | null> {
  const cached = await redis.get(stateKey(examId));
  if (cached) {
    const parsed = JSON.parse(cached) as Partial<ExamStateCache>;
    if (parsed.endsAt && parsed.scheduleMode && parsed.status) return parsed as ExamStateCache;
  }
  return refreshExamCache(examId);
}

export async function writeAttemptExpires(examId: number, userId: number, expiresAt: Date): Promise<void> {
  const ttl = Math.max(60, Math.ceil((expiresAt.getTime() - new Date().getTime()) / 1000) + 3600);
  await redis.set(attemptExpiresKey(examId, userId), expiresAt.toISOString(), "EX", ttl);
}

export async function readAttemptExpires(examId: number, userId: number): Promise<Date | null> {
  const raw = await redis.get(attemptExpiresKey(examId, userId));
  if (!raw) return null;
  return parseStoredInstant(raw);
}
