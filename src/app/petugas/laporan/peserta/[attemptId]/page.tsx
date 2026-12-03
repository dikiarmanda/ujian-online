import Link from "next/link";
import { notFound } from "next/navigation";
import { PetugasShell } from "@/components/petugas-shell";
import { StatCard } from "@/components/stat-card";
import { DataTable } from "@/components/data-table";
import RichHtml from "@/components/rich-html";
import { formatJakarta } from "@/lib/format";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icon } from "@/lib/icons";
import { requirePageUser } from "@/server/current-user";
import { attemptReport } from "@/server/reports";
import { prisma } from "@/server/db";
import { getAksesLomba } from "@/server/akses-lomba";

type LoginLog = {
  id: number;
  userId: number;
  ipAddress: string | null;
  userAgent: string | null;
  success: boolean;
  createdAt: Date;
};

export const dynamic = "force-dynamic";

const typeLabel: Record<string, string> = {
  MULTIPLE_CHOICE: "Pilihan ganda",
  SHORT_ANSWER: "Jawaban singkat",
  ESSAY: "Uraian",
};

const statusClass: Record<string, string> = {
  "Belum absen": "bg-page text-ink-muted",
  "Sudah absen": "bg-mark text-mark-ink",
  Mengerjakan: "bg-brand-soft text-brand",
  Selesai: "bg-brand text-white",
};

const gradingClass: Record<string, string> = {
  NOT_GRADED: "bg-page text-ink-muted",
  PARTIAL: "bg-mark text-mark-ink",
  COMPLETED: "bg-brand-soft text-brand",
};

const violationLabel: Record<string, string> = {
  WINDOW_BLUR: "Jendela browser tidak aktif",
  RIGHT_CLICK: "Klik kanan pada mouse",
  COPY_PASTE: "Copy/paste konten",
  TAB_SWITCH: "Pindah tab browser",
};

export default async function PesertaDetailPetugasPage({ params }: { params: Promise<{ attemptId: string }> }) {
  const user = await requirePageUser(["GRADER"]);
  const { attemptId } = await params;
  const id = Number(attemptId);
  if (!Number.isFinite(id)) notFound();

  let report;
  try {
    report = await attemptReport(id);
  } catch {
    notFound();
  }

  // Cek hak akses petugas ke competition
  const aksesLomba = await getAksesLomba(user.userId);
  const exam = await prisma.exam.findUnique({
    where: { id: report.examId, deletedAt: null },
    select: { competitionId: true },
  });
  if (!exam) notFound();
  if (aksesLomba.length > 0 && !aksesLomba.includes(exam.competitionId)) {
    notFound();
  }

  // Fetch login logs for this user
  const loginLogs = (await prisma.loginLog.findMany({
    where: { userId: report.user.id },
    orderBy: { createdAt: "desc" },
    take: 20,
  })) ?? [];

  // Combine answers with violations
  const answersWithViolations = report.answers.map((answer, index) => {
    const questionNumber = index + 1;
    const violations = report.violations.filter((v) => v.questionNumber === questionNumber);

    // Group violations by type and count
    const violationGroups = violations.reduce((acc, v) => {
      if (!acc[v.type]) {
        acc[v.type] = { count: 0, type: v.type };
      }
      acc[v.type].count += 1;
      return acc;
    }, {} as Record<string, { count: number; type: string }>);

    return {
      ...answer,
      questionNumber,
      violationGroups: Object.values(violationGroups),
    };
  });

  // Count correct and incorrect answers
  const correctCount = report.answers.filter((a) => a.isCorrect === true).length;
  const incorrectCount = report.answers.filter((a) => a.isCorrect === false).length;
  const unansweredCount = report.answers.filter((a) => a.isCorrect === null).length;

  return (
    <PetugasShell name={user.name} current="/petugas/laporan">
      <div className="mx-auto flex max-w-6xl flex-col gap-8">
        <header className="flex flex-col gap-5">
          <Link href={`/petugas/laporan/${report.examId}`} className="inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-brand hover:underline">
            <FontAwesomeIcon icon={Icon.ArrowLeft} className="size-3.5" />
            Kembali ke laporan ujian
          </Link>

          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <p className="text-sm text-ink-muted">{report.examName}</p>
              <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink">{report.user.name}</h1>
              <p className="mt-1.5 text-sm text-ink-muted">
                <span className="font-digits">{report.user.identity}</span>
                {report.user.groupName ? ` · ${report.user.groupName}` : ""} · {report.jenjang}
              </p>
            </div>
            <span className={`inline-flex rounded-md px-2 py-1 text-xs font-semibold ${statusClass[report.status] ?? "bg-page text-ink-muted"}`}>
              {report.status}
            </span>
          </div>
        </header>

        <section aria-label="Ringkasan peserta" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Peringkat" value={report.rank ? `#${report.rank}` : "—"} hint="Berdasarkan skor dan durasi" />
          <StatCard label="Skor otomatis" value={report.mcScore?.toString() ?? "—"} hint="Pilihan ganda & jawaban singkat" />
          <StatCard label="Skor uraian" value={report.essayScore?.toString() ?? "—"} hint="Nilai manual petugas" />
          <StatCard label="Total Nilai" value={report.totalScore?.toString() ?? "—"} hint="Skor akhir peserta" />
        </section>

        <section aria-label="Ringkasan jawaban" className="grid grid-cols-3 gap-3">
          <StatCard label="Benar" value={correctCount.toString()} hint="Jawaban benar" />
          <StatCard label="Salah" value={incorrectCount.toString()} hint="Jawaban salah" />
          <StatCard label="Tidak dijawab" value={unansweredCount.toString()} hint="Soal tidak dijawab" />
        </section>

        <section className="rounded-xl border border-line/80 bg-paper shadow-sm">
          <div className="border-b border-line/70 px-4 py-4 sm:px-5">
            <h2 className="text-base font-semibold tracking-tight text-ink">Informasi lomba</h2>
          </div>
          <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 sm:p-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Nama ujian</p>
              <p className="mt-1 text-sm font-medium text-ink">{report.examName}</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Fase</p>
              <p className="mt-1 text-sm font-medium text-ink">{report.phase || "—"}</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Jenjang</p>
              <p className="mt-1 text-sm font-medium text-ink">{report.jenjang}</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Durasi</p>
              <p className="mt-1 text-sm font-medium text-ink">{report.durationMinutes} menit</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Waktu mulai ujian</p>
              <p className="mt-1 text-sm font-medium text-ink">{formatJakarta(report.startsAt)}</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">ID sesi</p>
              <p className="mt-1 text-sm font-medium text-ink font-digits">{report.examId}</p>
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-line/80 bg-paper shadow-sm">
          <div className="border-b border-line/70 px-4 py-4 sm:px-5">
            <h2 className="text-base font-semibold tracking-tight text-ink">Timeline pengerjaan</h2>
          </div>
          <div className="p-4 sm:p-5">
            <div className="flex flex-row gap-5">
              <div className="flex items-start gap-4">
                <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
                  <FontAwesomeIcon icon={Icon.Clock} className="size-4" />
                </div>
                <div className="flex-1">
                  <p className="text-sm font-medium text-ink">Absen</p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    {report.attendedAt ? formatJakarta(report.attendedAt) : <span className="text-alert">Belum absen</span>}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-4">
                <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
                  <FontAwesomeIcon icon={Icon.Play} className="size-4" />
                </div>
                <div className="flex-1">
                  <p className="text-sm font-medium text-ink">Mulai mengerjakan</p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    {report.startedAt ? formatJakarta(report.startedAt) : <span className="text-alert">Belum mulai</span>}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-4">
                <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
                  <FontAwesomeIcon icon={Icon.Check} className="size-4" />
                </div>
                <div className="flex-1">
                  <p className="text-sm font-medium text-ink">Submit jawaban</p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    {report.submittedAt ? formatJakarta(report.submittedAt) : <span className="text-alert">Belum submit</span>}
                  </p>
                </div>
              </div>
              {report.startedAt && report.submittedAt && (
                <div className="flex items-start gap-4">
                  <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-mark text-mark-ink">
                    <FontAwesomeIcon icon={Icon.Clock} className="size-4" />
                  </div>
                  <div className="flex-1">
                    <p className="text-sm font-medium text-ink">Durasi pengerjaan</p>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      {Math.round((new Date(report.submittedAt).getTime() - new Date(report.startedAt).getTime()) / 60000)} menit
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-line/80 bg-paper shadow-sm">
          <div className="border-b border-line/70 px-4 py-4 sm:px-5">
            <h2 className="text-base font-semibold tracking-tight text-ink">Riwayat Login</h2>
            <p className="mt-0.5 text-sm text-ink-muted">{loginLogs.length} aktivitas login tercatat</p>
          </div>

          {loginLogs.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-base font-semibold text-ink">Belum ada riwayat login</p>
              <p className="mx-auto mt-1.5 max-w-sm text-sm text-ink-muted">
                Log login akan muncul setelah peserta melakukan login.
              </p>
            </div>
          ) : (
            <DataTable
              headers={["Waktu", "IP Address", "User Agent", "Status"]}
              rows={loginLogs.map((log: LoginLog) => [
                <span className="text-xs text-ink-muted">{formatJakarta(log.createdAt)}</span>,
                <span className="text-sm font-digits text-ink">{log.ipAddress || "—"}</span>,
                <span className="text-xs text-ink-muted line-clamp-1 max-w-xs">{log.userAgent || "—"}</span>,
                <span
                  className={`inline-flex rounded-md px-2 py-1 text-xs font-semibold ${
                    log.success ? "bg-brand-soft text-brand" : "bg-mark text-mark-ink"
                  }`}>
                  {log.success ? "Berhasil" : "Gagal"}
                </span>,
              ])}
              searchPlaceholder="Cari IP atau user agent"
            />
          )}
        </section>

        <section className="rounded-xl border border-line/80 bg-paper shadow-sm">
          <div className="border-b border-line/70 px-4 py-4 sm:px-5">
            <h2 className="text-base font-semibold tracking-tight text-ink">Detail jawaban</h2>
            <p className="mt-0.5 text-sm text-ink-muted">{report.answers.length} soal</p>
          </div>

          <DataTable
            headers={["No", "ID Soal", "Soal", "Bobot", "Jawaban peserta", "Kunci", "Skor", "Pelanggaran", "Aksi"]}
            rows={answersWithViolations.map((answer) => [
              <span className="font-digits tabular-nums text-ink">{answer.questionNumber}</span>,
              <span className="font-digits tabular-nums text-ink">{answer.code}</span>,
              <div>
                <RichHtml html={answer.body} className="mt-1 text-sm text-ink-muted line-clamp-2 max-w-xs" />
              </div>,
              <span className="font-digits tabular-nums text-ink">{answer.weight}</span>,
              <span className="text-sm text-ink-muted line-clamp-2 max-w-xs">{answer.answerText || "—"}</span>,
              <span className="text-sm text-ink-muted line-clamp-2 max-w-xs">{answer.correctAnswer || "—"}</span>,
              <div className="text-right">
                {answer.score != null ? (
                  <span className="font-digits font-semibold tabular-nums text-ink">{answer.score.toString()}</span>
                ) : (
                  <span className="text-ink-muted">—</span>
                )}
                {answer.gradingNote ? (
                  <p className="mt-1 text-xs text-ink-muted truncate">{answer.gradingNote}</p>
                ) : null}
              </div>,
              <div>
                {answer.violationGroups.length > 0 ? (
                  <div className="space-y-1">
                    {answer.violationGroups.map((v, idx) => (
                      <div key={idx} className="flex items-center gap-2 text-xs">
                        <span className="font-medium text-alert">{v.type}</span>
                        <span className="text-ink-muted">{violationLabel[v.type] || v.type}</span>
                        {v.count > 1 && <span className="rounded-full bg-alert/10 px-1.5 py-0.5 text-xs font-semibold text-alert">{v.count}x</span>}
                      </div>
                    ))}
                  </div>
                ) : (
                  <span className="text-ink-muted">—</span>
                )}
              </div>,
              <div>
                {answer.type === "ESSAY" && answer.answerId ? (
                  <Link
                    href={`/petugas/jawaban/${answer.answerId}`}
                    className="rounded-lg bg-brand-soft px-2.5 py-1.5 text-xs font-semibold text-brand transition hover:bg-brand hover:text-white">
                    Nilai
                  </Link>
                ) : (
                  <span className="text-ink-muted">—</span>
                )}
              </div>,
            ])}
            searchPlaceholder="Cari kode soal"
          />
        </section>
      </div>
    </PetugasShell>
  );
}
