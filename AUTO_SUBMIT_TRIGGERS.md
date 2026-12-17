# Auto Submit Triggers

Auto submit (TIME_EXPIRED) di-trigger di beberapa lokasi dalam aplikasi ujian ini. Berikut adalah daftar lengkapnya:

## 1. Background Sweeper (sweeper.ts)

### File: `/var/www/ujian/src/server/sweeper.ts`

#### Trigger 1: Waktu Habis (Line 20-35)
- **Fungsi**: `sweepExpiredAttempts()`
- **Trigger**: Background job (cron/scheduled task)
- **Kondisi**: Attempt dengan status IN_PROGRESS dan `expiresAt <= graceCutoff` (5 detik grace period)
- **Penyebab**: `"penyapu"`
- **Batch**: Max 300 attempt per run
- **Audit action**: `"auto_submit"` (di finalizeAttempt)
- **Meta penyebab**: `"penyapu"`

```typescript
const expired = await prisma.examAttempt.findMany({
  where: { status: "IN_PROGRESS", startedAt: { not: null }, expiresAt: { lte: graceCutoff } },
  select: { id: true },
  take: 300,
});
for (const row of expired) {
  await finalizeAttempt(row.id, "TIME_EXPIRED", undefined, undefined, "penyapu");
}
```

#### Trigger 2: Ujian Diakhiri Admin (Line 37-56)
- **Fungsi**: `sweepExpiredAttempts()`
- **Trigger**: Background job (cron/scheduled task)
- **Kondisi**: Attempt dengan status IN_PROGRESS dan `exam.endedAt` not null
- **Penyebab**: `"ujian_diakhiri"`
- **Batch**: Max 300 attempt per run
- **Audit action**: `"auto_submit"` (di finalizeAttempt)
- **Meta penyebab**: `"ujian_diakhiri"`

```typescript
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
  await finalizeAttempt(row.id, "TIME_EXPIRED", undefined, undefined, "ujian_diakhiri");
}
```

---

## 2. Admin Ends Exam (exams.ts)

### File: `/var/www/ujian/src/server/exams.ts`

#### Trigger 3: Admin Mengakhiri Ujian (Line 376-396)
- **Fungsi**: `closeOpenAttempts()` → dipanggil dari `endExam()`
- **Trigger**: Admin menekan tombol "Akhiri lebih awal"
- **API Endpoint**: `/api/admin/exams/[id]/end` (POST)
- **Kondisi**: Attempt dengan status IN_PROGRESS untuk exam yang diakhiri
- **Penyebab**: `"ujian_diakhiri"`
- **Audit action**: Tidak ada audit langsung di sini, tapi audit ada di `endExam()` (line 417-424)
- **Meta penyebab**: `"ujian_diakhiri"`

```typescript
async function closeOpenAttempts(examId: number) {
  const openAttempts = await prisma.examAttempt.findMany({
    where: { examId, status: "IN_PROGRESS" },
    select: { id: true },
  });
  for (const attempt of openAttempts) {
    await finalizeAttempt(attempt.id, "TIME_EXPIRED", undefined, undefined, "ujian_diakhiri");
  }
}
```

---

## 3. Attempt Finalization (attempts.ts)

### File: `/var/www/ujian/src/server/attempts.ts`

#### Trigger 4: finalizeAttempt dengan TIME_EXPIRED (Line 463-599)
- **Fungsi**: `finalizeAttempt()`
- **Trigger**: Dipanggil dari berbagai lokasi (sweeper, admin, dll)
- **Kondisi**: `reason === "TIME_EXPIRED"` atau `reason === "SUBMITTED"` tapi `expiresAt <= now`
- **Penyebab options**:
  - `"manual"` - submit manual tapi waktu habis
  - `"waktu_habis"` - default untuk TIME_EXPIRED (waktu habis)
  - `"penyapu"` - dari sweeper
  - `"ujian_diakhiri"` - ketika admin mengakhiri ujian
- **Audit action**: `"auto_submit"` jika `actual === "TIME_EXPIRED"` (line 594)
- **Audit meta**: `{ penyebab: cause }` (line 598)
- **Log event**: `"auto_submit"` jika `actual === "TIME_EXPIRED"` (line 601-608)

```typescript
export async function finalizeAttempt(
  attemptId: number,
  reason: "SUBMITTED" | "TIME_EXPIRED",
  userId?: number,
  ipAddress?: string,
  penyebab?: "manual" | "lapis_1" | "penyapu" | "ujian_diakhiri",
) {
  // ...
  const actual = reason === "SUBMITTED" && expiresAt <= new Date() ? "TIME_EXPIRED" : reason;
  // ...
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
  }
}
```

---

## Summary Table

| # | Trigger | Lokasi | Penyebab | Status Audit |
|---|---------|--------|----------|-------------|
| 1 | Background sweeper - waktu habis | `sweeper.ts:27` | `penyapu` | `auto_submit` |
| 2 | Background sweeper - ujian diakhiri | `sweeper.ts:48` | `ujian_diakhiri` | `auto_submit` |
| 3 | Admin mengakhiri ujian | `exams.ts:385` | `ujian_diakhiri` | `auto_submit` (via finalizeAttempt) |
| 4 | finalizeAttempt | `attempts.ts:594` | `waktu_habis` / `manual` / `penyapu` / `ujian_diakhiri` | `auto_submit` |

---

## Note

- **Grace period**: 5 detik (`ANSWER_GRACE_MS = 5000`) diberikan sebelum auto submit dari sweeper
- **Lock**: Redis lock digunakan di sweeper untuk mencegah duplicate run
- **Batch processing**: Sweeper memproses max 300 attempt per run untuk mencegah overload
- **Audit**: Semua auto submit tercatat di audit log dengan action `"auto_submit"`
- **Penyebab meta**: Penyebab disimpan di audit log untuk tracking (misal: `penyapu`, `ujian_diakhiri`, dll)
