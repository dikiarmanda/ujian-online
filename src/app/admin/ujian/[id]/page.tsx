import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/admin-shell";
import { ExamControlButtons, DeleteExamButton, DeletePackageButton } from "@/components/admin-forms";
import { ExamScheduleBadge, ExamStatusBadges } from "@/components/exam-status";
import { StatCard } from "@/components/stat-card";
import { formatJakarta, formatJakartaDateTimeLocal } from "@/lib/format";
import { asExamClock, getExamStatus } from "@/lib/exam-schedule";
import { getExamParticipantCounts } from "@/server/exams";
import { requirePageUser } from "@/server/current-user";
import { prisma } from "@/server/db";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icon } from "@/lib/icons";

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength) + "...";
}

export const dynamic = "force-dynamic";

export default async function UjianDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageUser(["ADMIN", "GRADER"]);
  const { id } = await params;
  const examId = Number(id);
  if (!Number.isFinite(examId)) notFound();

  const exam = await prisma.exam.findUnique({
    where: { id: examId, deletedAt: null },
    include: {
      packages: {
        include: {
          questionPackage: { select: { id: true, name: true } },
          questions: { include: { question: { select: { code: true, type: true, body: true } } }, orderBy: { sortOrder: "asc" } },
        },
        orderBy: { jenjang: "asc" },
      },
    },
  });
  if (!exam) notFound();

  // Get usage count for each package
  const packageUsage = await Promise.all(
    exam.packages.map(async (pack) => {
      const usedInExams = await prisma.examPackage.count({
        where: { packageId: pack.packageId },
      });
      return { packageId: pack.packageId, usedInExams };
    })
  );
  const packageUsageMap = new Map(packageUsage.map((p) => [p.packageId, p.usedInExams]));
  const counts = await getExamParticipantCounts(exam.id);
  const scheduleStatus = getExamStatus(asExamClock(exam), new Date());

  return (
    <AdminShell name={user.name} current="/admin/ujian">
      <div className="mx-auto flex max-w-6xl flex-col gap-8">
        <header className="flex flex-col gap-5">
          {user.role === "ADMIN" ? (
            <Link href="/admin/ujian" className="inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-brand hover:underline">
              <FontAwesomeIcon icon={Icon.ArrowLeft} className="size-3.5" />
              Kembali ke daftar ujian
            </Link>
          ) : null}

          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <ExamStatusBadges status={exam.status} scheduleStatus={scheduleStatus} />
              <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">{exam.name} {exam.jenjangGroups && exam.jenjangGroups.length > 0 ? `(${JSON.parse(exam.jenjangGroups).join(", ")})` : ""}</h1>
              <p className="mt-1.5 text-sm text-ink-muted">
                Tingkat {exam.competitionLevel} · {exam.durationMinutes} menit · Start {exam.scheduleMode}
              </p>
            </div>
            {user.role === "ADMIN" ? (
              <div className="flex gap-2">
                <Link href={`/admin/ujian/${exam.id}/edit`} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-line bg-paper px-4 text-sm font-semibold text-ink transition hover:border-brand hover:text-brand">
                  <FontAwesomeIcon icon={Icon.PenToSquare} className="size-4 mr-2" />
                  Edit ujian
                </Link>
                <DeleteExamButton examId={exam.id} />
              </div>
            ) : null}
          </div>
        </header>

        <section aria-label="Ringkasan peserta" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Absen" value={counts.attended} hint="Sudah konfirmasi kehadiran" />
          <StatCard label="Ruang tunggu" value={counts.waiting} hint="Absen, belum mulai soal" />
          <StatCard label="Mengerjakan" value={counts.working} hint="Timer peserta berjalan" />
          <StatCard label="Selesai" value={counts.finished} hint="Sudah kirim / waktu habis" />
        </section>

        <section aria-label="Jadwal ujian" className="rounded-xl border border-line/80 bg-paper p-5 shadow-sm sm:p-6">
          <h2 className="text-lg font-semibold tracking-tight text-ink">Jadwal</h2>
          <p className="mt-0.5 text-sm text-ink-muted">Waktu dalam WIB. Jam mulai adalah jadwal rencana.</p>
          <dl className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl bg-page/80 px-4 py-3">
              <dt className="text-[11px] font-semibold tracking-[0.08em] text-ink-muted uppercase">Absensi dibuka</dt>
              <dd className="mt-1.5 text-sm font-semibold text-ink">{formatJakarta(exam.attendanceOpensAt)}</dd>
            </div>
            <div className="rounded-xl bg-page/80 px-4 py-3">
              <dt className="text-[11px] font-semibold tracking-[0.08em] text-ink-muted uppercase">Mulai</dt>
              <dd className="mt-1.5 text-sm font-semibold text-ink">{formatJakarta(exam.startsAt)}</dd>
            </div>
            <div className="rounded-xl bg-page/80 px-4 py-3">
              <dt className="text-[11px] font-semibold tracking-[0.08em] text-ink-muted uppercase">Selesai</dt>
              <dd className="mt-1.5 text-sm font-semibold text-ink">{formatJakarta(exam.endsAt)}</dd>
            </div>
            <div className="rounded-xl bg-page/80 px-4 py-3">
              <dt className="text-[11px] font-semibold tracking-[0.08em] text-ink-muted uppercase">Batas masuk</dt>
              <dd className="mt-1.5 text-sm font-semibold text-ink">{exam.lateEntryMinutes == null ? "Sampai jam selesai" : `${exam.lateEntryMinutes} menit`}</dd>
              <dd className="mt-1 text-xs text-ink-muted">{exam.lateEntryMinutes == null ? "Peserta boleh masuk sampai ujian tutup" : exam.scheduleMode === "MANUAL" ? "Dihitung setelah tombol Mulai" : "Setelah jadwal mulai"}</dd>
            </div>
          </dl>
        </section>

        <section className="rounded-xl border border-line/80 bg-paper p-5 shadow-sm sm:p-6">
          <h2 className="text-lg font-semibold tracking-tight text-ink">Jadwal dan override</h2>
          <p className="mt-0.5 text-sm text-ink-muted">Ujian otomatis mengikuti jam server. Override wajib beralasan dan tercatat.</p>
          <div className="mt-1">
            {user.role === "ADMIN" ? (
              <ExamControlButtons
                examId={exam.id}
                publishStatus={exam.status}
                scheduleStatus={scheduleStatus}
                scheduleMode={exam.scheduleMode}
                startsAtLocal={formatJakartaDateTimeLocal(exam.startsAt)}
              />
            ) : (
              <p className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                Status saat ini <ExamScheduleBadge status={scheduleStatus} />
              </p>
            )}
          </div>
        </section>

        <section className="rounded-xl border border-line/80 bg-paper p-5 shadow-sm sm:p-6">
          <h2 className="text-lg font-semibold tracking-tight text-ink">Paket per jenjang</h2>
          <ul className="mt-4 flex flex-col gap-3">
            {exam.packages.map((pack) => (
              <li key={pack.id} className="rounded-xl border border-line/80 p-4">
                <div className="flex items-center gap-3">
                  <span className="font-semibold text-ink">
                    {pack.jenjang} · {pack.questionPackage.name}
                  </span>
                  <Link href={`/admin/paket/${pack.questionPackage.id}`} className="inline-flex items-center rounded-lg border border-line bg-paper px-3 py-1.5 text-xs font-semibold text-brand hover:border-brand hover:text-brand transition">
                    <span className="inline-flex items-center gap-1">
                      <FontAwesomeIcon icon={Icon.PenToSquare} className="text-[15px]" />
                      Edit
                    </span>
                  </Link>
                  <Link href={`/admin/paket/${pack.questionPackage.id}/preview`} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-line-strong bg-paper px-5 text-sm font-semibold text-ink shadow-sm transition hover:border-brand hover:text-brand">
                    <span className="inline-flex items-center gap-1">
                      <FontAwesomeIcon icon={Icon.Eye} className="text-[15px]" />
                      Preview
                    </span>
                  </Link>
                  <DeletePackageButton packageId={pack.questionPackage.id} usedInExams={packageUsageMap.get(pack.questionPackage.id) ?? 0} />
                </div>
                <p className="mt-1 text-xs text-ink-muted">{pack.questions.length} soal (snapshot)</p>
                <ol className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {pack.questions.slice(0, 3).map((item, index) => (
                    <li key={item.id} className="flex items-center gap-3 rounded-lg bg-page/80 px-3 py-2.5 text-sm">
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand text-[11px] font-semibold text-white">{index + 1}</span>
                      <span className="min-w-0">
                        <span className="font-semibold text-ink">{truncateText(item.question.body.replace(/<[^>]*>/g, ""), 20)}</span>
                        <span className="mt-0.5 block text-xs text-ink-muted">
                          {item.question.type === "ESSAY" ? "Uraian" : item.question.type === "SHORT_ANSWER" ? "Jawaban singkat" : "PG"} · benar {Number(item.weight)}
                          {item.question.type === "ESSAY" ? "" : ` · salah −${Number(item.wrongWeight)}`} · kosong 0
                        </span>
                      </span>
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </AdminShell>
  );
}
