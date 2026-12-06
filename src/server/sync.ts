import { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "./audit";
import { prisma } from "./db";
import { AppError } from "./errors";
import { ombn } from "./ombn-db";

export async function syncParticipants(triggeredById: number | null, ipAddress?: string) {
  const log = await prisma.syncLog.create({ data: { triggeredById } });
  let successCount = 0;
  let failedCount = 0;
  const failures: { externalId: string | null; identity: string | null; reason: string }[] = [];
  const seenNisn = new Set<string>();
  try {
    const rows = await ombn.lomba_peserta.findMany({
      where: {
        lomba_tagihan: { is: { status: "LUNAS" } },
      },
      select: {
        id: true,
        nomor_peserta: true,
        nama: true,
        nisn: true,
        nama_kelompok: true,
        schools: { select: { nama_sekolah: true } },
      },
    });
    for (const row of rows) {
      const identity = row.nomor_peserta?.trim() || "";
      const nisn = row.nisn?.trim() || "";
      const externalId = `ombn-peserta:${row.id.toString()}`;
      if (!identity || !row.nama?.trim() || !nisn) {
        failedCount += 1;
        failures.push({
          externalId,
          identity: identity || null,
          reason: "Nomor peserta, nama, atau NISN tidak lengkap.",
        });
        continue;
      }
      if (seenNisn.has(nisn)) {
        failedCount += 1;
        failures.push({ externalId, identity, reason: "NISN sudah dipakai peserta lain pada sinkron ini." });
        continue;
      }
      seenNisn.add(nisn);
      try {
        const owner = await prisma.user.findUnique({ where: { nisn } });
        if (owner && owner.externalId !== externalId) {
          throw new Error("NISN sudah dipakai pengguna lain.");
        }
        await prisma.user.upsert({
          where: { externalId },
          create: {
            externalId,
            identity,
            nisn,
            name: row.nama,
            role: "PARTICIPANT",
            groupName: row.nama_kelompok || row.schools.nama_sekolah || null,
            lastSyncedAt: new Date(),
          },
          update: {
            identity,
            nisn,
            name: row.nama,
            role: "PARTICIPANT",
            groupName: row.nama_kelompok || row.schools.nama_sekolah || null,
            isActive: true,
            lastSyncedAt: new Date(),
          },
        });
        successCount += 1;
      } catch (error) {
        failedCount += 1;
        failures.push({
          externalId,
          identity,
          reason: error instanceof Error ? error.message : "Gagal menyimpan peserta.",
        });
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sinkronisasi terhenti.";
    await prisma.syncLog.update({
      where: { id: log.id },
      data: { finishedAt: new Date(), successCount, failedCount: failedCount + 1, message },
    });
    throw new AppError("Data peserta OMBN sedang tidak dapat dihubungi. Coba lagi dalam beberapa saat.", 503);
  }

  if (failures.length) {
    await prisma.syncFailure.createMany({
      data: failures.map((failure) => ({ ...failure, syncLogId: log.id })),
    });
  }
  const updated = await prisma.syncLog.update({
    where: { id: log.id },
    data: {
      finishedAt: new Date(),
      successCount,
      failedCount,
      message: failedCount ? "Sebagian data gagal disimpan." : "Sinkronisasi selesai.",
    },
    include: { failures: true },
  });
  await writeAudit({
    userId: triggeredById,
    action: "SYNC",
    entityType: "sync_log",
    entityId: updated.id,
    meta: { successCount, failedCount },
    ipAddress,
  });
  return updated;
}

export async function listSyncLogs() {
  return prisma.syncLog.findMany({
    orderBy: { startedAt: "desc" },
    take: 20,
    include: { failures: true, triggeredBy: { select: { name: true } } },
  });
}

export function isUniqueConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && (error as Prisma.PrismaClientKnownRequestError).code === "P2002";
}

export async function syncExamResultsToOmbn(examId: number, triggeredById: number | null, ipAddress?: string, onProgress?: (current: number, total: number) => void) {
  const log = await prisma.syncLog.create({ data: { triggeredById } });
  let successCount = 0;
  let failedCount = 0;
  const failures: { externalId: string | null; identity: string | null; reason: string }[] = [];

  try {
    const examAttempts = await prisma.examAttempt.findMany({
      where: {
        examId,
        totalScore: { not: null },
        rank: { not: null },
      },
      include: {
        user: {
          select: {
            identity: true,
          },
        },
        exam: {
          select: {
            competitionLevel: true,
          },
        },
      },
    });

    const total = examAttempts.length;

    for (let i = 0; i < examAttempts.length; i++) {
      const attempt = examAttempts[i];
      const identity = attempt.user.identity?.trim();
      if (!identity) {
        failedCount += 1;
        failures.push({
          externalId: null,
          identity: null,
          reason: "Identity tidak ditemukan pada user.",
        });
        if (onProgress) onProgress(i + 1, total);
        continue;
      }

      try {
        const peserta = await ombn.lomba_peserta.findUnique({
          where: { nomor_peserta: identity },
          select: {
            id: true,
            nomor_peserta: true,
          },
        });

        if (!peserta) {
          failedCount += 1;
          failures.push({
            externalId: null,
            identity,
            reason: "Peserta tidak ditemukan di database OMBN.",
          });
          if (onProgress) onProgress(i + 1, total);
          continue;
        }

        const externalId = `ombn-peserta:${peserta.id.toString()}`;
        const updateData: any = {
          updated_at: new Date(),
        };

        if (attempt.exam.competitionLevel === "KABUPATEN") {
          updateData.nilai_akhir = attempt.totalScore;
          updateData.urut_kabupaten = attempt.rank;
          updateData.waktu_akhir_ujian_kabupaten = attempt.submittedAt || new Date();
        } else if (attempt.exam.competitionLevel === "PROVINSI") {
          updateData.nilai_provinsi = attempt.totalScore;
          updateData.urut_provinsi = attempt.rank;
          updateData.waktu_akhir_ujian_provinsi = attempt.submittedAt || new Date();
        } else if (attempt.exam.competitionLevel === "NASIONAL") {
          updateData.peringkat = attempt.rank;
          updateData.nilai_nasional = attempt.totalScore;
          updateData.waktu_akhir_ujian = attempt.submittedAt || new Date();
        }

        await ombn.lomba_peserta.update({
          where: { id: peserta.id },
          data: updateData,
        });

        successCount += 1;
      } catch (error) {
        failedCount += 1;
        failures.push({
          externalId: null,
          identity,
          reason: error instanceof Error ? error.message : "Gagal menyimpan hasil ujian.",
        });
      }

      if (onProgress) onProgress(i + 1, total);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sinkronisasi hasil ujian terhenti.";
    await prisma.syncLog.update({
      where: { id: log.id },
      data: { finishedAt: new Date(), successCount, failedCount: failedCount + 1, message },
    });
    throw new AppError("Database OMBN sedang tidak dapat dihubungi. Coba lagi dalam beberapa saat.", 503);
  }

  if (failures.length) {
    await prisma.syncFailure.createMany({
      data: failures.map((failure) => ({ ...failure, syncLogId: log.id })),
    });
  }

  const updated = await prisma.syncLog.update({
    where: { id: log.id },
    data: {
      finishedAt: new Date(),
      successCount,
      failedCount,
      message: failedCount ? "Sebagian data gagal disimpan." : "Sinkronisasi hasil ujian selesai.",
    },
    include: { failures: true },
  });

  await writeAudit({
    userId: triggeredById,
    action: "SYNC_EXAM_RESULTS",
    entityType: "sync_log",
    entityId: updated.id,
    meta: { successCount, failedCount },
    ipAddress,
  });

  return updated;
}
