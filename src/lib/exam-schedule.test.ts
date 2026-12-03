import assert from "node:assert/strict";
import test from "node:test";
import { asExamClock, entryDeadline, getExamStatus, isAnswerAccepted, scheduleError, type ExamClock } from "./exam-schedule";

function clock(patch: Partial<ExamClock> = {}): ExamClock {
  return {
    status: "PUBLISHED",
    scheduleMode: "OTOMATIS",
    phase: "NOT_STARTED",
    attendanceOpensAt: new Date("2026-11-26T00:45:00.000Z"),
    startsAt: new Date("2026-11-26T01:00:00.000Z"),
    endsAt: new Date("2026-11-26T02:30:00.000Z"),
    durationMinutes: 60,
    lateEntryMinutes: 10,
    startedAt: null,
    endedAt: null,
    ...patch,
  };
}

test("status otomatis tepat di batas waktu", () => {
  const exam = clock();
  assert.equal(getExamStatus(exam, new Date("2026-11-26T00:44:59.000Z")), "terjadwal");
  assert.equal(getExamStatus(exam, new Date("2026-11-26T00:45:00.000Z")), "ruang_tunggu");
  assert.equal(getExamStatus(exam, new Date("2026-11-26T00:59:59.000Z")), "ruang_tunggu");
  assert.equal(getExamStatus(exam, new Date("2026-11-26T01:00:00.000Z")), "berlangsung");
  assert.equal(getExamStatus(exam, new Date("2026-11-26T02:29:59.000Z")), "berlangsung");
  assert.equal(getExamStatus(exam, new Date("2026-11-26T02:30:00.000Z")), "selesai");
});

test("draf dan akhiri lebih awal mengalahkan jam", () => {
  const now = new Date("2026-11-26T01:10:00.000Z");
  assert.equal(getExamStatus(clock({ status: "DRAFT" }), now), "draft");
  assert.equal(getExamStatus(clock({ endedAt: now }), now), "selesai");
});

test("mode manual menunggu tombol dan tidak menimpa arti startsAt", () => {
  const exam = clock({ scheduleMode: "MANUAL" });
  const afterPlan = new Date("2026-11-26T01:20:00.000Z");
  assert.equal(getExamStatus(exam, afterPlan), "ruang_tunggu");
  assert.equal(getExamStatus(clock({ scheduleMode: "MANUAL", phase: "RUNNING", startedAt: afterPlan }), afterPlan), "berlangsung");
});

test("batas masuk null sampai endsAt, dan terlambat dipotong endsAt", () => {
  const open = entryDeadline(clock({ lateEntryMinutes: null }));
  assert.equal(open.toISOString(), "2026-11-26T02:30:00.000Z");
  const late = entryDeadline(clock({ lateEntryMinutes: 10 }));
  assert.equal(late.toISOString(), "2026-11-26T01:10:00.000Z");
  const capped = entryDeadline(clock({ lateEntryMinutes: 200 }));
  assert.equal(capped.toISOString(), "2026-11-26T02:30:00.000Z");
  const manual = entryDeadline(
    clock({
      scheduleMode: "MANUAL",
      lateEntryMinutes: 10,
      startedAt: new Date("2026-11-26T01:20:00.000Z"),
    }),
  );
  assert.equal(manual.toISOString(), "2026-11-26T01:30:00.000Z");
});

test("validasi jadwal menolak endsAt yang lebih pendek dari durasi", () => {
  const base = {
    attendanceOpensAt: new Date("2026-11-26T00:45:00.000Z"),
    startsAt: new Date("2026-11-26T01:00:00.000Z"),
    endsAt: new Date("2026-11-26T01:30:00.000Z"),
    durationMinutes: 60,
    lateEntryMinutes: 10,
  };
  assert.match(scheduleError(base) ?? "", /durasi/);
  assert.equal(
    scheduleError({ ...base, endsAt: new Date("2026-11-26T02:00:00.000Z"), lateEntryMinutes: 90 }),
    "Batas keterlambatan tidak boleh melewati jam selesai.",
  );
  assert.equal(scheduleError({ ...base, endsAt: new Date("2026-11-26T02:00:00.000Z"), lateEntryMinutes: null }), null);
});

test("ujian kosong dianggap selesai", () => {
  assert.equal(asExamClock(null), null);
  assert.equal(asExamClock(undefined), null);
  assert.equal(getExamStatus(null, new Date("2026-11-26T01:00:00.000Z")), "selesai");
  assert.equal(getExamStatus(asExamClock(null), new Date("2026-11-26T01:00:00.000Z")), "selesai");
});

test("grace jawaban terakhir 5 detik", () => {
  const expires = new Date("2026-11-26T02:00:00.000Z");
  assert.equal(isAnswerAccepted(expires, new Date("2026-11-26T02:00:05.000Z")), true);
  assert.equal(isAnswerAccepted(expires, new Date("2026-11-26T02:00:05.001Z")), false);
});
