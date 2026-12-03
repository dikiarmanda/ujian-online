import { z } from "zod";
import { assertJenjangPackagesComplete, parseCompetitionJenjang, type JenjangGroup } from "@/lib/jenjang";
import { asExamClock, getExamStatus, MAX_EXTRA_MINUTES, scheduleError } from "@/lib/exam-schedule";
import { formatJakartaInput } from "@/lib/time";
import { writeAudit } from "./audit";
import { getCompetitionById, invalidateCompetitionCache } from "./competitions";
import { prisma } from "./db";
import { ombn } from "./ombn-db";
import { AppError } from "./errors";
import { computeDeadline, parseJakartaDateTime } from "./exam-rules";
import { refreshExamCache } from "./exam-state";
import { logWarn } from "./logger";
import { applyPackageSnapshot, prefetchExamPackages } from "./packages";

const packageByJenjangSchema = z.record(z.string(), z.number().int().positive());

const lateEntrySchema = z.number().int().min(0).max(24 * 60).nullable();
const reasonSchema = z.string().trim().min(5, "Alasan minimal 5 karakter.").max(500);

const createExamSchema = z.object({
  name: z.string().min(1).max(255),
  competitionId: z.number().int().positive(),
  competitionLevel: z.enum(["KABUPATEN", "PROVINSI", "NASIONAL"]).default("KABUPATEN"),
  attendanceOpensAt: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  durationMinutes: z.number().int().positive().max(600),
  lateEntryMinutes: lateEntrySchema.default(10),
  scheduleMode: z.enum(["OTOMATIS", "MANUAL"]).default("OTOMATIS"),
  shuffleQuestions: z.boolean().default(true),
  shuffleOptions: z.boolean().default(true),
  calculatorMode: z.enum(["TIDAK", "DASAR", "SCIENTIFIC"]).default("TIDAK"),
  requireSeb: z.boolean().default(true),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).default("DRAFT"),
  packages: packageByJenjangSchema,
});

const updateExamSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  competitionLevel: z.enum(["KABUPATEN", "PROVINSI", "NASIONAL"]).optional(),
  attendanceOpensAt: z.string().optional(),
  startsAt: z.string().optional(),
  endsAt: z.string().optional(),
  durationMinutes: z.number().int().positive().max(600).optional(),
  lateEntryMinutes: lateEntrySchema.optional(),
  scheduleMode: z.enum(["OTOMATIS", "MANUAL"]).optional(),
  shuffleQuestions: z.boolean().optional(),
  shuffleOptions: z.boolean().optional(),
  calculatorMode: z.enum(["TIDAK", "DASAR", "SCIENTIFIC"]).optional(),
  requireSeb: z.boolean().optional(),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
  packages: packageByJenjangSchema.optional(),
});

function parseSchedule(input: {
  attendanceOpensAt: string;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  lateEntryMinutes: number | null;
}) {
  let attendanceOpensAt: Date;
  let startsAt: Date;
  let endsAt: Date;
  try {
    attendanceOpensAt = parseJakartaDateTime(input.attendanceOpensAt);
    startsAt = parseJakartaDateTime(input.startsAt);
    endsAt = parseJakartaDateTime(input.endsAt);
  } catch {
    throw new AppError("Waktu tidak valid. Isi tanggal dan jam dalam WIB.", 400);
  }
  const message = scheduleError({
    attendanceOpensAt,
    startsAt,
    endsAt,
    durationMinutes: input.durationMinutes,
    lateEntryMinutes: input.lateEntryMinutes,
  });
  if (message) throw new AppError(message, 400);
  return { attendanceOpensAt, startsAt, endsAt };
}

const GROUPS: JenjangGroup[] = ["SD", "SMP", "SMA", "SMK"];

function normalizePackages(
  packages: Record<string, number>,
  requiredGroups: JenjangGroup[],
): { jenjang: JenjangGroup; packageId: number }[] {
  const rows: { jenjang: JenjangGroup; packageId: number }[] = [];
  const seen = new Set<JenjangGroup>();
  for (const [raw, packageId] of Object.entries(packages)) {
    if (!GROUPS.includes(raw as JenjangGroup)) {
      throw new AppError(`Kelompok paket harus SD, SMP, SMA, atau SMK (diterima: "${raw}").`, 400);
    }
    const group = raw as JenjangGroup;
    if (seen.has(group)) throw new AppError(`Kelompok ${group} diduplikasi.`, 400);
    seen.add(group);
    rows.push({ jenjang: group, packageId });
  }
  for (const group of requiredGroups) {
    if (!seen.has(group)) {
      throw new AppError(`Paket soal untuk jenjang ${group} wajib diisi.`, 400);
    }
  }
  return rows;
}

async function assertPackagesExist(packageIds: number[]) {
  const unique = [...new Set(packageIds)];
  const found = await prisma.questionPackage.findMany({
    where: { id: { in: unique }, isActive: true, deletedAt: null },
    select: { id: true },
  });
  if (found.length !== unique.length) {
    throw new AppError("Ada paket soal yang tidak ditemukan atau tidak aktif.", 404);
  }
}

async function assertCanPublish(examId: number, requiredGroups: JenjangGroup[]) {
  const packs = await prisma.examPackage.findMany({ where: { examId }, select: { jenjang: true } });
  if (packs.length === 0) {
    throw new AppError("Tidak dapat menerbitkan: belum ada paket soal per jenjang.", 400);
  }
  try {
    assertJenjangPackagesComplete(
      requiredGroups,
      packs.map((p) => p.jenjang),
    );
  } catch (error) {
    throw new AppError(error instanceof Error ? error.message : "Paket jenjang belum lengkap.", 400);
  }
}

export async function createExam(input: unknown, actorId: number, ipAddress?: string) {
  const parsed = createExamSchema.safeParse(input);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]?.message ?? "Ujian tidak valid.", 400);

  const competition = await getCompetitionById(parsed.data.competitionId);
  const schedule = parseSchedule({
    attendanceOpensAt: parsed.data.attendanceOpensAt,
    startsAt: parsed.data.startsAt,
    endsAt: parsed.data.endsAt,
    durationMinutes: parsed.data.durationMinutes,
    lateEntryMinutes: parsed.data.lateEntryMinutes,
  });
  const requiredGroups = competition.jenjangGroups.length > 0
    ? competition.jenjangGroups
    : (Object.keys(parsed.data.packages) as JenjangGroup[]);
  const packageRows = normalizePackages(parsed.data.packages, requiredGroups);
  await assertPackagesExist(packageRows.map((row) => row.packageId));

  if (parsed.data.status === "PUBLISHED") {
    for (const group of requiredGroups.length ? requiredGroups : packageRows.map((r) => r.jenjang)) {
      if (!packageRows.some((row) => row.jenjang === group)) {
        throw new AppError(`Tidak dapat menerbitkan: paket jenjang ${group} belum diatur.`, 400);
      }
    }
  }

  try {
    const exam = await prisma.$transaction(async (tx) => {
      const created = await tx.exam.create({
        data: {
          name: parsed.data.name,
          competitionId: competition.id,
          competitionLevel: parsed.data.competitionLevel,
          jenjangGroups: JSON.stringify(requiredGroups),
          attendanceOpensAt: schedule.attendanceOpensAt,
          startsAt: schedule.startsAt,
          endsAt: schedule.endsAt,
          durationMinutes: parsed.data.durationMinutes,
          lateEntryMinutes: parsed.data.lateEntryMinutes,
          scheduleMode: parsed.data.scheduleMode,
          shuffleQuestions: parsed.data.shuffleQuestions,
          shuffleOptions: parsed.data.shuffleOptions,
          calculatorMode: parsed.data.calculatorMode,
          requireSeb: parsed.data.requireSeb,
          status: parsed.data.status,
          createdById: actorId,
        },
      });
      for (const row of packageRows) {
        const pack = await tx.examPackage.create({
          data: { examId: created.id, jenjang: row.jenjang, packageId: row.packageId },
        });
        await applyPackageSnapshot(tx, pack.id, row.packageId, row.jenjang);
      }
      return created;
    });
    await invalidateCompetitionCache();
    await refreshExamCache(exam.id);
    await writeAudit({
      userId: actorId,
      action: "ujian_dijadwalkan",
      entityType: "exam",
      entityId: exam.id,
      ipAddress,
      meta: {
        scheduleMode: exam.scheduleMode,
        attendanceOpensAt: exam.attendanceOpensAt.toISOString(),
        startsAt: exam.startsAt.toISOString(),
        endsAt: exam.endsAt.toISOString(),
        durationMinutes: exam.durationMinutes,
        lateEntryMinutes: exam.lateEntryMinutes,
      },
    });
    return exam;
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error(error);
    throw new AppError("Gagal membuat ujian. Tidak ada data setengah jadi yang tersimpan.", 500);
  }
}

export async function updateExam(id: number, input: unknown, actorId: number, ipAddress?: string) {
  const parsed = updateExamSchema.safeParse(input);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]?.message ?? "Ujian tidak valid.", 400);
  const existing = await prisma.exam.findUnique({
    where: { id, deletedAt: null },
    include: { packages: true },
  });
  if (!existing) throw new AppError("Ujian tidak ditemukan.", 404);
  const scheduleStatus = getExamStatus(asExamClock(existing), new Date());
  if (scheduleStatus === "berlangsung") {
    throw new AppError("Jadwal tidak dapat diubah saat ujian berlangsung. Gunakan tunda mulai, tambah waktu, atau akhiri.", 409);
  }

  const durationMinutes = parsed.data.durationMinutes ?? existing.durationMinutes;
  const lateEntryMinutes = parsed.data.lateEntryMinutes === undefined ? existing.lateEntryMinutes : parsed.data.lateEntryMinutes;
  const schedule = parseSchedule({
    attendanceOpensAt: parsed.data.attendanceOpensAt ?? formatJakartaInput(existing.attendanceOpensAt),
    startsAt: parsed.data.startsAt ?? formatJakartaInput(existing.startsAt),
    endsAt: parsed.data.endsAt ?? formatJakartaInput(existing.endsAt),
    durationMinutes,
    lateEntryMinutes,
  });

  let requiredGroups: JenjangGroup[] = [];
  // Coba ambil dari OMBN dulu (sumber kebenaran)
  try {
    const competition = await getCompetitionById(existing.competitionId);
    if (competition.jenjangGroups.length) requiredGroups = competition.jenjangGroups;
  } catch {
    // OMBN down: fallback ke jenjangGroups yang sudah tersimpan di exam, lalu ke packages
    try {
      requiredGroups = existing.jenjangGroups ? parseCompetitionJenjang(existing.jenjangGroups) : [];
    } catch {
      requiredGroups = existing.packages.map((p) => p.jenjang as JenjangGroup);
    }
  }
  // Jika masih kosong, fallback ke packages
  if (requiredGroups.length === 0) {
    requiredGroups = existing.packages.map((p) => p.jenjang as JenjangGroup);
  }

  await prisma.$transaction(async (tx) => {
    if (parsed.data.packages) {
      const packageRows = normalizePackages(parsed.data.packages, requiredGroups);
      await assertPackagesExist(packageRows.map((row) => row.packageId));
      await tx.examPackageQuestion.deleteMany({
        where: { examPackage: { examId: id } },
      });
      await tx.examPackage.deleteMany({ where: { examId: id } });
      for (const row of packageRows) {
        const pack = await tx.examPackage.create({
          data: { examId: id, jenjang: row.jenjang, packageId: row.packageId },
        });
        await applyPackageSnapshot(tx, pack.id, row.packageId, row.jenjang);
      }
    }

    const nextStatus = parsed.data.status ?? existing.status;
    if (nextStatus === "PUBLISHED") {
      await assertCanPublish(id, requiredGroups);
    }

    await tx.exam.update({
      where: { id },
      data: {
        name: parsed.data.name ?? existing.name,
        competitionLevel: parsed.data.competitionLevel ?? existing.competitionLevel,
        jenjangGroups: JSON.stringify(requiredGroups),
        attendanceOpensAt: schedule.attendanceOpensAt,
        startsAt: schedule.startsAt,
        endsAt: schedule.endsAt,
        durationMinutes,
        lateEntryMinutes,
        scheduleMode: parsed.data.scheduleMode ?? existing.scheduleMode,
        shuffleQuestions: parsed.data.shuffleQuestions ?? existing.shuffleQuestions,
        shuffleOptions: parsed.data.shuffleOptions ?? existing.shuffleOptions,
        calculatorMode: parsed.data.calculatorMode ?? existing.calculatorMode,
        requireSeb: parsed.data.requireSeb ?? existing.requireSeb,
        status: nextStatus,
      },
    });
  });

  await refreshExamCache(id);

  // Log calculator mode change separately if changed
  if (parsed.data.calculatorMode && parsed.data.calculatorMode !== existing.calculatorMode) {
    await writeAudit({
      userId: actorId,
      action: "KALKULATOR_MODE_DIUBAH",
      entityType: "exam",
      entityId: id,
      ipAddress,
      meta: {
        before: existing.calculatorMode,
        after: parsed.data.calculatorMode,
      },
    });
  }

  await writeAudit({
    userId: actorId,
    action: "jadwal_diubah",
    entityType: "exam",
    entityId: id,
    ipAddress,
    meta: {
      before: {
        attendanceOpensAt: existing.attendanceOpensAt.toISOString(),
        startsAt: existing.startsAt.toISOString(),
        endsAt: existing.endsAt.toISOString(),
        durationMinutes: existing.durationMinutes,
        lateEntryMinutes: existing.lateEntryMinutes,
        scheduleMode: existing.scheduleMode,
        status: existing.status,
      },
      after: {
        attendanceOpensAt: schedule.attendanceOpensAt.toISOString(),
        startsAt: schedule.startsAt.toISOString(),
        endsAt: schedule.endsAt.toISOString(),
        durationMinutes,
        lateEntryMinutes,
        scheduleMode: parsed.data.scheduleMode ?? existing.scheduleMode,
        status: parsed.data.status ?? existing.status,
      },
    },
  });
}

export async function startExam(examId: number, actorId: number, ipAddress?: string) {
  const exam = await prisma.exam.findUnique({
    where: { id: examId, deletedAt: null },
    include: { packages: true },
  });
  if (!exam) throw new AppError("Ujian tidak ditemukan.", 404);
  if (exam.scheduleMode !== "MANUAL") {
    throw new AppError("Ujian otomatis terbuka sesuai jadwal. Tombol mulai hanya untuk mode manual.", 409);
  }
  if (exam.status !== "PUBLISHED") throw new AppError("Hanya ujian terbit yang dapat dimulai.", 409);
  const now = new Date();
  const status = getExamStatus(asExamClock(exam), now);
  if (status === "selesai") throw new AppError("Ujian sudah selesai.", 409);
  if (exam.phase === "RUNNING" || exam.startedAt) return exam;

  const updated = await prisma.exam.update({
    where: { id: examId },
    data: { phase: "RUNNING", startedAt: now, startedById: actorId },
  });
  await refreshExamCache(examId);
  await prefetchExamPackages(examId);
  await writeAudit({
    userId: actorId,
    action: "ujian_dimulai_manual",
    entityType: "exam",
    entityId: examId,
    ipAddress,
    meta: { startsAt: exam.startsAt.toISOString(), startedAt: now.toISOString() },
  });
  return updated;
}

async function closeOpenAttempts(examId: number) {
  const { finalizeAttempt } = await import("./attempts");
  const openAttempts = await prisma.examAttempt.findMany({
    where: { examId, status: "IN_PROGRESS" },
    select: { id: true },
  });
  let closed = 0;
  for (const attempt of openAttempts) {
    try {
      await finalizeAttempt(attempt.id, "TIME_EXPIRED", undefined, undefined, "ujian_diakhiri");
      closed += 1;
    } catch (error) {
      logWarn("auto_submit_gagal", {
        ujianId: examId,
        sesiId: attempt.id,
        msg: error instanceof Error ? error.message : "gagal menutup attempt",
      });
    }
  }
  return closed;
}

export async function endExam(examId: number, actorId: number, ipAddress?: string, reason?: string) {
  const parsedReason = reasonSchema.safeParse(reason ?? "");
  if (!parsedReason.success) throw new AppError(parsedReason.error.issues[0]?.message ?? "Alasan wajib diisi.", 400);
  const exam = await prisma.exam.findUnique({ where: { id: examId, deletedAt: null } });
  if (!exam) throw new AppError("Ujian tidak ditemukan.", 404);
  if (exam.status !== "PUBLISHED") throw new AppError("Hanya ujian terbit yang dapat diakhiri.", 409);
  if (exam.endedAt) return exam;
  const status = getExamStatus(asExamClock(exam), new Date());
  if (status !== "berlangsung" && status !== "ruang_tunggu") {
    throw new AppError("Ujian tidak sedang berjalan.", 409);
  }

  const now = new Date();
  const updated = await prisma.exam.update({
    where: { id: examId },
    data: { phase: "ENDED", endedAt: now, endedById: actorId },
  });
  await refreshExamCache(examId);
  const closed = await closeOpenAttempts(examId);
  await writeAudit({
    userId: actorId,
    action: "ujian_diakhiri_lebih_awal",
    entityType: "exam",
    entityId: examId,
    ipAddress,
    meta: { alasan: parsedReason.data, jumlahAttempt: closed, endedAt: now.toISOString() },
  });
  return updated;
}

export async function delayExamStart(examId: number, startsAtInput: string, reason: string, actorId: number, ipAddress?: string) {
  const parsedReason = reasonSchema.safeParse(reason);
  if (!parsedReason.success) throw new AppError(parsedReason.error.issues[0]?.message ?? "Alasan wajib diisi.", 400);
  const exam = await prisma.exam.findUnique({ where: { id: examId, deletedAt: null } });
  if (!exam) throw new AppError("Ujian tidak ditemukan.", 404);
  const status = getExamStatus(asExamClock(exam), new Date());
  if (status !== "terjadwal" && status !== "ruang_tunggu") {
    throw new AppError("Mulai hanya dapat ditunda saat ujian masih terjadwal atau di ruang tunggu.", 409);
  }
  let startsAt: Date;
  try {
    startsAt = parseJakartaDateTime(startsAtInput);
  } catch {
    throw new AppError("Jam mulai baru tidak valid.", 400);
  }
  if (startsAt.getTime() <= Date.now()) throw new AppError("Jam mulai baru harus di depan jam server.", 400);
  const delta = startsAt.getTime() - exam.startsAt.getTime();
  const attendanceOpensAt = new Date(exam.attendanceOpensAt.getTime() + delta);
  const endsAt = new Date(exam.endsAt.getTime() + delta);
  const message = scheduleError({
    attendanceOpensAt,
    startsAt,
    endsAt,
    durationMinutes: exam.durationMinutes,
    lateEntryMinutes: exam.lateEntryMinutes,
  });
  if (message) throw new AppError(message, 400);
  const updated = await prisma.exam.update({
    where: { id: examId },
    data: { attendanceOpensAt, startsAt, endsAt },
  });
  await refreshExamCache(examId);
  await writeAudit({
    userId: actorId,
    action: "ujian_ditunda",
    entityType: "exam",
    entityId: examId,
    ipAddress,
    meta: {
      alasan: parsedReason.data,
      before: {
        attendanceOpensAt: exam.attendanceOpensAt.toISOString(),
        startsAt: exam.startsAt.toISOString(),
        endsAt: exam.endsAt.toISOString(),
      },
      after: {
        attendanceOpensAt: attendanceOpensAt.toISOString(),
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
      },
    },
  });
  return updated;
}

export async function addTimeForAll(examId: number, minutes: number, reason: string, actorId: number, ipAddress?: string) {
  const parsedReason = reasonSchema.safeParse(reason);
  if (!parsedReason.success) throw new AppError(parsedReason.error.issues[0]?.message ?? "Alasan wajib diisi.", 400);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_EXTRA_MINUTES) {
    throw new AppError(`Tambahan waktu 1 sampai ${MAX_EXTRA_MINUTES} menit per aksi.`, 400);
  }
  const exam = await prisma.exam.findUnique({ where: { id: examId, deletedAt: null } });
  if (!exam) throw new AppError("Ujian tidak ditemukan.", 404);
  const running = await prisma.examAttempt.count({
    where: { examId, status: "IN_PROGRESS", startedAt: { not: null } },
  });
  const status = getExamStatus(asExamClock(exam), new Date());
  if (status !== "berlangsung" && running === 0) {
    throw new AppError("Tambah waktu hanya untuk ujian yang sedang berlangsung.", 409);
  }
  const seconds = minutes * 60;
  const endsAt = new Date(exam.endsAt.getTime() + seconds * 1000);
  const attempts = await prisma.examAttempt.findMany({
    where: { examId, status: "IN_PROGRESS", startedAt: { not: null } },
    select: { id: true, userId: true, startedAt: true, extraSeconds: true },
  });
  await prisma.exam.update({ where: { id: examId }, data: { endsAt } });
  const { writeAttemptExpires } = await import("./exam-state");
  const { redis } = await import("./redis");
  for (const attempt of attempts) {
    if (!attempt.startedAt) continue;
    const extraSeconds = attempt.extraSeconds + seconds;
    const expiresAt = computeDeadline(attempt.startedAt, exam.durationMinutes, endsAt, extraSeconds);
    await prisma.examAttempt.update({
      where: { id: attempt.id },
      data: { extraSeconds, expiresAt },
    });
    await writeAttemptExpires(examId, attempt.userId, expiresAt);
    await redis.hset(`attempt:${attempt.id}:meta`, "expiresAt", expiresAt.toISOString());
  }
  await refreshExamCache(examId);
  await writeAudit({
    userId: actorId,
    action: "waktu_ditambah",
    entityType: "exam",
    entityId: examId,
    ipAddress,
    meta: {
      alasan: parsedReason.data,
      cakupan: "semua",
      menit: minutes,
      detik: seconds,
      jumlahAttempt: attempts.length,
      endsAtSebelum: exam.endsAt.toISOString(),
      endsAtSesudah: endsAt.toISOString(),
    },
  });
  return { endsAt, updatedAttempts: attempts.length };
}

/**
 * Jumlah total peserta terdaftar di ombn.lomba_peserta untuk competition
 * milik exam, difilter jenjang lomba:
 * - KABUPATEN: semua peserta competition
 * - PROVINSI: hanya yang sudah punya urut_kabupaten (lolos kabupaten)
 * - NASIONAL: hanya yang sudah punya urut_provinsi (lolos provinsi)
 */
export async function getOmbnPesertaCount(examId: number): Promise<number> {
  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    select: { competitionId: true, competitionLevel: true },
  });
  if (!exam?.competitionId) return 0;

  const where: {
    competition_id: bigint;
    urut_kabupaten?: { not: null };
    urut_provinsi?: { not: null };
    lomba_tagihan?: { status?: "LUNAS" };
  } = {
    competition_id: BigInt(exam.competitionId),
    lomba_tagihan: { status: "LUNAS" },
  };
  if (exam.competitionLevel === "PROVINSI") {
    where.urut_kabupaten = { not: null };
  } else if (exam.competitionLevel === "NASIONAL") {
    where.urut_provinsi = { not: null };
  }

  return ombn.lomba_peserta.count({ where });
}

export async function getExamParticipantCounts(examId: number) {
  const exam = await prisma.exam.findUnique({ where: { id: examId, deletedAt: null }, select: { jenjangGroups: true } });
  const attempts = await prisma.examAttempt.findMany({
    where: { examId },
    select: { attendedAt: true, startedAt: true, submittedAt: true, status: true },
  });
  let attended = 0;
  let waiting = 0;
  let working = 0;
  let finished = 0;
  for (const row of attempts) {
    if (row.attendedAt) attended += 1;
    if (row.attendedAt && !row.startedAt) waiting += 1;
    if (row.startedAt && row.status === "IN_PROGRESS" && !row.submittedAt) working += 1;
    if (row.status !== "IN_PROGRESS" || row.submittedAt) finished += 1;
  }
  return { attended, waiting, working, finished };
}

export async function deleteExam(id: number, actorId: number, ipAddress?: string) {
  const exam = await prisma.exam.findUnique({ where: { id, deletedAt: null } });
  if (!exam) throw new AppError("Ujian tidak ditemukan.", 404);
  const scheduleStatus = getExamStatus(asExamClock(exam), new Date());
  if (scheduleStatus === "berlangsung") {
    throw new AppError("Ujian yang sedang berjalan tidak dapat dihapus.", 409);
  }
  await prisma.exam.update({ where: { id }, data: { deletedAt: new Date() } });
  await writeAudit({ userId: actorId, action: "DELETE_EXAM", entityType: "exam", entityId: id, ipAddress });
}

export async function calculateExamAverage(examId: number, actorId: number, ipAddress?: string) {
  const exam = await prisma.exam.findUnique({ where: { id: examId, deletedAt: null } });
  if (!exam) throw new AppError("Ujian tidak ditemukan.", 404);

  // Get all attempts with totalScore
  const attempts = await prisma.examAttempt.findMany({
    where: { examId, totalScore: { not: null } },
    select: { totalScore: true },
  });

  if (attempts.length === 0) {
    // No scores yet, set average to null
    await prisma.exam.update({
      where: { id: examId },
      data: { averageScore: null },
    });
    await writeAudit({
      userId: actorId,
      action: "CALCULATE_AVERAGE_SCORE",
      entityType: "exam",
      entityId: examId,
      ipAddress,
      meta: { participantCount: 0, averageScore: null },
    });
    return { averageScore: null, participantCount: 0 };
  }

  // Calculate average
  const sum = attempts.reduce((acc, attempt) => acc + Number(attempt.totalScore), 0);
  const average = sum / attempts.length;

  // Update exam with average score
  await prisma.exam.update({
    where: { id: examId },
    data: { averageScore: average },
  });

  await writeAudit({
    userId: actorId,
    action: "CALCULATE_AVERAGE_SCORE",
    entityType: "exam",
    entityId: examId,
    ipAddress,
    meta: { participantCount: attempts.length, averageScore: average },
  });

  return { averageScore: average, participantCount: attempts.length };
}

export { assertJenjangPackagesComplete as validatePublishPackages, parseCompetitionJenjang };
