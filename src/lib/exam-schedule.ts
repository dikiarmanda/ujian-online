export const ANSWER_GRACE_MS = 5_000;
export const MAX_EXTRA_MINUTES = 60;

export type ScheduleMode = "OTOMATIS" | "MANUAL";
export type StoredExamStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";
export type StoredPhase = "NOT_STARTED" | "RUNNING" | "ENDED";
export type ExamScheduleStatus = "belum_dimulai" | "terjadwal" | "ruang_tunggu" | "berlangsung" | "selesai";

export type ExamClock = {
  status: StoredExamStatus;
  scheduleMode: ScheduleMode;
  phase: StoredPhase;
  attendanceOpensAt: Date;
  startsAt: Date;
  endsAt: Date;
  durationMinutes: number;
  lateEntryMinutes: number | null;
  startedAt: Date | null;
  endedAt: Date | null;
};

export const SCHEDULE_STATUS_LABEL: Record<ExamScheduleStatus, string> = {
  belum_dimulai: "Belum Dimulai",
  terjadwal: "Terjadwal",
  ruang_tunggu: "Ruang Tunggu",
  berlangsung: "Berlangsung",
  selesai: "Selesai",
};

export function getExamStatus(exam: ExamClock | null | undefined, now: Date): ExamScheduleStatus {
  if (exam == null) return "selesai";
  if (exam.status === "DRAFT") return "belum_dimulai";
  if (exam.status === "ARCHIVED" || exam.endedAt || now.getTime() >= exam.endsAt.getTime()) return "selesai";

  const manualStarted = exam.scheduleMode === "MANUAL" && (exam.phase === "RUNNING" || exam.startedAt != null);
  if (manualStarted) return "berlangsung";
  if (now < exam.attendanceOpensAt) return "terjadwal";
  if (exam.scheduleMode === "MANUAL") return "ruang_tunggu";
  if (now < exam.startsAt) return "ruang_tunggu";
  return "berlangsung";
}

export function legacyPhase(status: ExamScheduleStatus): StoredPhase {
  if (status === "berlangsung") return "RUNNING";
  if (status === "selesai") return "ENDED";
  return "NOT_STARTED";
}

/** Batas terakhir peserta baru boleh membuat attempt. */
export function entryDeadline(exam: Pick<ExamClock, "scheduleMode" | "startsAt" | "endsAt" | "lateEntryMinutes" | "startedAt">): Date {
  const base = exam.scheduleMode === "MANUAL" && exam.startedAt ? exam.startedAt : exam.startsAt;
  if (exam.lateEntryMinutes == null) return exam.endsAt;
  const late = new Date(base.getTime() + exam.lateEntryMinutes * 60_000);
  return late.getTime() < exam.endsAt.getTime() ? late : exam.endsAt;
}

export function scheduleError(input: {
  attendanceOpensAt: Date;
  startsAt: Date;
  endsAt: Date;
  durationMinutes: number;
  lateEntryMinutes: number | null;
}): string | null {
  if (!(input.attendanceOpensAt < input.startsAt)) {
    return "Waktu absensi harus sebelum jadwal mulai.";
  }
  if (!Number.isInteger(input.durationMinutes) || input.durationMinutes < 1) {
    return "Durasi peserta harus bilangan menit yang positif.";
  }
  const earliestEnd = input.startsAt.getTime() + input.durationMinutes * 60_000;
  if (input.endsAt.getTime() < earliestEnd) {
    return "Jam selesai harus sama atau setelah jam mulai ditambah durasi peserta.";
  }
  if (input.lateEntryMinutes != null) {
    if (!Number.isInteger(input.lateEntryMinutes) || input.lateEntryMinutes < 0) {
      return "Batas keterlambatan harus 0 menit atau lebih. Kosongkan bila peserta boleh masuk sampai jam selesai.";
    }
    const late = input.startsAt.getTime() + input.lateEntryMinutes * 60_000;
    if (late > input.endsAt.getTime()) {
      return "Batas keterlambatan tidak boleh melewati jam selesai.";
    }
  }
  return null;
}

export function isAnswerAccepted(expiresAt: Date, now: Date): boolean {
  return now.getTime() <= expiresAt.getTime() + ANSWER_GRACE_MS;
}

export function asExamClock(exam: ExamClock | null | undefined): ExamClock | null {
  if (exam == null) return null;
  return {
    status: exam.status,
    scheduleMode: exam.scheduleMode,
    phase: exam.phase,
    attendanceOpensAt: exam.attendanceOpensAt,
    startsAt: exam.startsAt,
    endsAt: exam.endsAt,
    durationMinutes: exam.durationMinutes,
    lateEntryMinutes: exam.lateEntryMinutes,
    startedAt: exam.startedAt,
    endedAt: exam.endedAt,
  };
}
