import Link from "next/link";
import { notFound } from "next/navigation";
import { PetugasShell } from "@/components/petugas-shell";
import { LaporanDetailPanelPetugas } from "@/components/laporan-detail-panel-petugas";
import { DataTable } from "@/components/data-table";
import { formatJakarta } from "@/lib/format";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icon } from "@/lib/icons";
import { requirePageUser } from "@/server/current-user";
import { AppError } from "@/server/errors";
import { sessionReport } from "@/server/reports";
import { getOmbnPesertaCount } from "@/server/exams";
import { ExamStatusBadges } from "@/components/exam-status";
import { StatCard } from "@/components/stat-card";
import { getAksesLomba } from "@/server/akses-lomba";
import { prisma } from "@/server/db";

export const dynamic = "force-dynamic";

const gradingLabel: Record<string, string> = {
  NOT_GRADED: "Belum dinilai",
  PARTIAL: "Sebagian",
  COMPLETED: "Selesai dinilai",
};

const violationLabel: Record<string, string> = {
  WINDOW_BLUR: "Jendela browser tidak aktif",
  RIGHT_CLICK: "Klik kanan pada mouse",
  COPY_PASTE: "Copy/paste konten",
  TAB_SWITCH: "Pindah tab browser",
  FULLSCREEN_EXIT: "Keluar dari mode layar penuh",
};

export default async function LaporanDetailPetugasPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const user = await requirePageUser(["GRADER"]);
  const { sessionId } = await params;
  const id = Number(sessionId);
  if (!Number.isFinite(id)) notFound();

  // Cek hak akses petugas ke competition
  const aksesLomba = await getAksesLomba(user.userId);
  const exam = await prisma.exam.findUnique({
    where: { id, deletedAt: null },
    select: { competitionId: true },
  });
  if (!exam) notFound();
  if (aksesLomba.length > 0 && !aksesLomba.includes(exam.competitionId)) {
    notFound();
  }

  let report;
  try {
    report = await sessionReport(id);
  } catch (error) {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  }

  const pesertaTerdaftar = await getOmbnPesertaCount(id);
  const attendancePct = report.attendance.assigned > 0 ? Math.round((report.attendance.attended / report.attendance.assigned) * 100) : 0;
  const finished = report.rows.filter((row) => row.status === "Selesai").length;
  const inProgress = report.rows.filter((row) => row.status === "Mengerjakan").length;

  return (
    <PetugasShell name={user.name} current="/petugas/laporan">
      <div className="mx-auto flex max-w-6xl flex-col gap-8">
        <header className="flex flex-col gap-5">
          <Link href="/petugas/laporan" className="inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-brand hover:underline">
            <FontAwesomeIcon icon={Icon.ArrowLeft} className="size-3.5" />
            Kembali ke daftar laporan
          </Link>

          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <ExamStatusBadges status={report?.status || "ARCHIVED"} scheduleStatus={report?.scheduleStatus || "TERJADWAL"} />
              <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">
                {report.examName} {report.jenjangGroups ? `(${JSON.parse(report.jenjangGroups ?? "[]").join(", ")})` : ""}
              </h1>
              <p className="mt-1.5 text-sm text-ink-muted">
                Tingkat {report.competitionLevel} · {report.durationMinutes} menit · Start {report.scheduleMode}
              </p>
              <div className="flex flex-wrap gap-2 mt-1">
                <a href={`/api/admin/laporan/${sessionId}/excel`} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-paper px-4 text-sm font-semibold text-ink transition hover:border-brand hover:text-brand">
                  <FontAwesomeIcon icon={Icon.FileExcel} className="size-4 mr-2" />
                  Unduh Excel
                </a>
              </div>
            </div>
          </div>
        </header>

        <section aria-label="Ringkasan ujian" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Peserta terdaftar" value={pesertaTerdaftar} hint="Total peserta mendaftar ujian ini" />
          <StatCard label="Kehadiran" value={`${report.attendance.attended}/${report.attendance.assigned}`} hint={`${attendancePct}% peserta hadir`} />
          <StatCard label="Selesai" value={finished} hint={inProgress ? `${inProgress} masih mengerjakan` : "Sudah mengirim jawaban"} />
          <StatCard label="Rata-rata Nilai Ujian" value={report.averageScore ? Number(report.averageScore) : "—"} hint="Rata-rata nilai ujian" />
        </section>

        <LaporanDetailPanelPetugas
          rows={report.rows.map((row) => ({
            userId: row.userId,
            name: row.name,
            identity: row.identity,
            groupName: row.groupName,
            status: row.status,
            mcScore: row.mcScore,
            essayScore: row.essayScore,
            totalScore: row.totalScore,
            gradingStatus: row.gradingStatus,
            gradingLabel: gradingLabel[row.gradingStatus] ?? "—",
            violations: row.violations,
            attemptId: row.attemptId,
            rank: row.rank,
            examId: id,
            durationMinutes: row.durationMinutes,
            remainingMinutes: row.remainingMinutes,
          }))}
          items={report.items}
        />

        {report.violations.length > 0 ? (
          <section className="rounded-xl border border-mark-edge/25 bg-paper shadow-sm">
            <div className="pb-0 p-5 sm:p-6 sm:pb-0">
              <h2 className="text-lg font-semibold tracking-tight text-ink">Catatan pelanggaran</h2>
              <p className="mt-0.5 text-sm text-ink-muted">{report.violations.length} kejadian tercatat selama sesi.</p>
            </div>
            <DataTable headers={["Nama", "Jenis", "Keterangan", "Soal", "Waktu"]} rows={report.violations.map((item) => [<span className="font-semibold text-ink">{item.name}</span>, <span className="text-sm text-ink">{item.type}</span>, <span className="text-sm text-ink">{violationLabel[item.type] || item.type}</span>, <span className="text-sm text-ink-muted">{item.questionNumber != null ? `#${item.questionNumber}` : "—"}</span>, <span className="text-xs text-ink-muted">{formatJakarta(item.occurredAt)}</span>])} searchPlaceholder="Cari nama atau jenis" />
          </section>
        ) : null}
      </div>
    </PetugasShell>
  );
}
