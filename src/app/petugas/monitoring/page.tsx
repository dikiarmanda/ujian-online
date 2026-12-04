import { PetugasShell } from "@/components/petugas-shell";
import { StatCard } from "@/components/stat-card";
import { DataTable } from "@/components/data-table";
import { MonitoringFilterForm } from "@/components/monitoring-filter";
import { formatJakarta } from "@/lib/format";
import { asExamClock, getExamStatus, SCHEDULE_STATUS_LABEL } from "@/lib/exam-schedule";
import { getAksesLomba } from "@/server/akses-lomba";
import { requirePageUser } from "@/server/current-user";
import { prisma } from "@/server/db";
import { getExamParticipantCounts, getOmbnPesertaCount } from "@/server/exams";

export const dynamic = "force-dynamic";

const attemptStatusMeta: Record<string, { label: string; className: string }> = {
  IN_PROGRESS: { label: "Mengerjakan", className: "bg-brand-soft text-brand" },
  SUBMITTED: { label: "Terkirim", className: "bg-green-100 text-green-700" },
  TIME_EXPIRED: { label: "Waktu habis", className: "bg-mark text-mark-ink" },
};

export default async function MonitoringPage({
  searchParams,
}: {
  searchParams: Promise<{ ujian?: string; status?: string }>;
}) {
  const user = await requirePageUser(["GRADER"]);
  const query = await searchParams;
  const aksesLomba = await getAksesLomba(user.userId);
  const aksesFilter = aksesLomba.length > 0 ? { competitionId: { in: aksesLomba } } : {};

  const now = new Date();
  const exams = await prisma.exam.findMany({
    where: { deletedAt: null, ...aksesFilter },
    orderBy: { startsAt: "desc" },
    select: {
      id: true,
      name: true,
      phase: true,
      startsAt: true,
      endsAt: true,
      attendanceOpensAt: true,
      durationMinutes: true,
      status: true,
      scheduleMode: true,
      lateEntryMinutes: true,
      startedAt: true,
      endedAt: true,
    },
  });

  // Default: ujian yang sedang berjalan, fallback ke jadwal terbaru.
  const requested = Number(query.ujian);
  const selected =
    exams.find((exam) => exam.id === requested) ??
    exams.find((exam) => getExamStatus(asExamClock(exam), now) === "berlangsung") ??
    exams[0] ??
    null;

  const attempts = selected
    ? await prisma.examAttempt.findMany({
        where: { examId: selected.id },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              identity: true,
              groupName: true,
            },
          },
        },
        orderBy: { startedAt: "desc" },
      })
    : [];

  const [counts, pesertaTerdaftar] = selected
    ? await Promise.all([getExamParticipantCounts(selected.id), getOmbnPesertaCount(selected.id)])
    : [{ attended: 0, waiting: 0, working: 0, finished: 0 }, 0];

  const rows = attempts.map((attempt) => {
    const started = attempt.startedAt ?? now;
    const expired = attempt.expiresAt ?? now;
    const submitted = attempt.submittedAt ?? now;
    const isExpired = expired.getTime() <= now.getTime();
    const timeElapsed = !isExpired ? Math.floor((now.getTime() - started.getTime()) / 1000 / 60) : Math.floor((submitted.getTime() - started.getTime()) / 1000 / 60);
    const timeRemaining = !isExpired ? Math.max(0, Math.ceil((expired.getTime() - now.getTime()) / 1000 / 60)) : null;
    const waiting = Boolean(attempt.attendedAt && !started);
    const status = waiting ? { label: "Belum mulai", className: "bg-page text-ink-muted" } : attemptStatusMeta[attempt.status] ?? attemptStatusMeta.IN_PROGRESS;

    return {
      name: attempt.user.name,
      identity: attempt.user.identity,
      groupName: attempt.user.groupName,
      status,
      statusLabel: status.label,
      waiting,
      finished: attempt.status === "SUBMITTED" || attempt.status === "TIME_EXPIRED",
      attended: Boolean(attempt.attendedAt),
      startedAt: started,
      timeElapsed,
      timeRemaining,
    };
  });

  // Filter by status
  const filteredRows = query.status
    ? rows.filter((row) => {
        switch (query.status) {
          case "selesai":
            return row.finished;
          case "mengerjakan":
            return row.statusLabel === "Mengerjakan";
          case "ruang-tunggu":
            return row.waiting;
          case "absen":
            return row.attended;
          default:
            return true;
        }
      })
    : rows;

  return (
    <PetugasShell name={user.name} current="/petugas/monitoring">
      <div className="mx-auto flex max-w-6xl flex-col gap-8">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Monitoring Peserta</h1>
          <p className="mt-1.5 text-sm text-ink-muted">
            {selected
              ? `${selected.name} · ${SCHEDULE_STATUS_LABEL[getExamStatus(asExamClock(selected), now)]} · ${formatJakarta(selected.startsAt)} WIB · ${selected.durationMinutes} menit`
              : "Belum ada jadwal ujian terbit."}
          </p>
        </header>

        {exams.length > 0 ? (
          <MonitoringFilterForm
            selectedId={selected?.id ?? 0}
            exams={exams.map((exam) => ({
              id: exam.id,
              label: `${exam.name} — ${formatJakarta(exam.startsAt)} WIB (${SCHEDULE_STATUS_LABEL[getExamStatus(asExamClock(exam), now)]})`,
            }))}
          />
        ) : null}

        {selected ? (
          <>
            <section aria-label="Ringkasan peserta" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <StatCard label="Peserta terdaftar" value={pesertaTerdaftar} hint="Total peserta mendaftar ujian ini" />
              <StatCard label="Absen" value={counts.attended} hint="Sudah konfirmasi kehadiran" />
              <StatCard label="Ruang tunggu" value={counts.waiting} hint="Absen, belum mulai soal" />
              <StatCard label="Mengerjakan" value={counts.working} hint="Timer peserta berjalan" />
              <StatCard label="Selesai" value={counts.finished} hint="Sudah kirim / waktu habis" />
            </section>

            <section className="rounded-xl border border-line/80 bg-paper shadow-sm">
              <div className="flex flex-col gap-4 border-b border-line/70 px-4 py-4 sm:px-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-base font-semibold tracking-tight text-ink">Filter status</h2>
                  <span className="text-sm text-ink-muted">
                    {filteredRows.length}
                    {filteredRows.length !== rows.length ? ` dari ${rows.length}` : ""} peserta
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={`?ujian=${selected.id}`}
                    className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
                      !query.status
                        ? "bg-brand text-white shadow-sm"
                        : "bg-page text-ink-muted hover:bg-brand-soft hover:text-brand"
                    }`}>
                    <span>Semua</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${!query.status ? "bg-white/20" : "bg-line/30"}`}>
                      {rows.length}
                    </span>
                  </a>
                  <a
                    href={`?ujian=${selected.id}&status=selesai`}
                    className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
                      query.status === "selesai"
                        ? "bg-brand text-white shadow-sm"
                        : "bg-page text-ink-muted hover:bg-brand-soft hover:text-brand"
                    }`}>
                    <span>Selesai</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${query.status === "selesai" ? "bg-white/20" : "bg-line/30"}`}>
                      {rows.filter((r) => r.finished).length}
                    </span>
                  </a>
                  <a
                    href={`?ujian=${selected.id}&status=mengerjakan`}
                    className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
                      query.status === "mengerjakan"
                        ? "bg-brand text-white shadow-sm"
                        : "bg-page text-ink-muted hover:bg-brand-soft hover:text-brand"
                    }`}>
                    <span>Mengerjakan</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${query.status === "mengerjakan" ? "bg-white/20" : "bg-line/30"}`}>
                      {rows.filter((r) => r.statusLabel === "Mengerjakan").length}
                    </span>
                  </a>
                  <a
                    href={`?ujian=${selected.id}&status=ruang-tunggu`}
                    className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
                      query.status === "ruang-tunggu"
                        ? "bg-brand text-white shadow-sm"
                        : "bg-page text-ink-muted hover:bg-brand-soft hover:text-brand"
                    }`}>
                    <span>Ruang tunggu</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${query.status === "ruang-tunggu" ? "bg-white/20" : "bg-line/30"}`}>
                      {rows.filter((r) => r.waiting).length}
                    </span>
                  </a>
                  <a
                    href={`?ujian=${selected.id}&status=absen`}
                    className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
                      query.status === "absen"
                        ? "bg-brand text-white shadow-sm"
                        : "bg-page text-ink-muted hover:bg-brand-soft hover:text-brand"
                    }`}>
                    <span>Absen</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${query.status === "absen" ? "bg-white/20" : "bg-line/30"}`}>
                      {rows.filter((r) => r.attended).length}
                    </span>
                  </a>
                </div>
              </div>
            </section>
          </>
        ) : null}

        <section className="rounded-xl border border-line/80 bg-paper shadow-sm">
          <div className="border-b border-line/70 px-4 py-4 sm:px-5">
            <h2 className="text-base font-semibold tracking-tight text-ink">Daftar peserta</h2>
            <p className="mt-0.5 text-sm text-ink-muted">
              {filteredRows.length}
              {filteredRows.length !== rows.length ? ` dari ${rows.length}` : ""} peserta
            </p>
          </div>
          <DataTable
            headers={["Nama", "Kelompok", "Status", "Mulai", "Waktu Terpakai", "Sisa Waktu"]}
            rows={filteredRows.map((row) => [
              <div key="name" className="flex flex-col">
                <span className="font-semibold text-ink">{row.name}</span>
                <span className="text-xs text-ink-muted">{row.identity}</span>
              </div>,
              <span key="group" className="text-sm text-ink-muted">{row.groupName ?? "—"}</span>,
              <span key="status" className={`inline-flex rounded-md px-2 py-0.5 text-xs font-semibold ${row.status.className}`}>{row.status.label}</span>,
              <span key="start" className="text-xs text-ink-muted">{row.startedAt ? formatJakarta(row.startedAt) : "—"}</span>,
              <span key="elapsed" className="text-sm font-digits text-ink tabular-nums">{row.timeElapsed != null ? `${row.timeElapsed} menit` : "—"}</span>,
              <span key="remaining" className={`text-sm font-digits tabular-nums ${row.timeRemaining != null && row.timeRemaining <= 5 ? "text-red-500" : "text-ink"}`}>
                {row.timeRemaining != null ? `${row.timeRemaining} menit` : "—"}
              </span>,
            ])}
            searchPlaceholder="Cari nama atau identitas"
          />
        </section>
      </div>
    </PetugasShell>
  );
}
