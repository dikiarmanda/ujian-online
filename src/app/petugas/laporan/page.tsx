import Link from "next/link";
import { PetugasShell } from "@/components/petugas-shell";
import { StatCard } from "@/components/stat-card";
import { LaporanPanelPetugas } from "@/components/laporan-panel-petugas";
import { formatJakarta } from "@/lib/format";
import { requirePageUser } from "@/server/current-user";
import { prisma } from "@/server/db";
import { getAksesLomba } from "@/server/akses-lomba";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icon } from "@/lib/icons";

export const dynamic = "force-dynamic";

function getExamStatus(phase: string, startsAt: Date, now: Date): "live" | "upcoming" | "done" {
  if (phase === "RUNNING") return "live";
  if (phase === "ENDED") return "done";
  if (now < startsAt) return "upcoming";
  return "upcoming";
}

export default async function LaporanPetugasIndexPage() {
  const user = await requirePageUser(["GRADER"]);
  const now = new Date();

  const aksesLomba = await getAksesLomba(user.userId);
  const aksesFilter = aksesLomba.length > 0 ? { competitionId: { in: aksesLomba } } : {};

  const [exams] = await Promise.all([
    prisma.exam.findMany({
      where: { deletedAt: null, ...aksesFilter },
      include: {
        _count: { select: { attempts: true } },
      },
      orderBy: { startsAt: "desc" },
    }),
  ]);

  const examIds = exams.map((e) => e.id);
  const [attendedCounts, submittedCounts] = await Promise.all([
    prisma.examAttempt.groupBy({
      by: ["examId"],
      where: { attendedAt: { not: null }, examId: { in: examIds } },
      _count: { _all: true },
    }),
    prisma.examAttempt.groupBy({
      by: ["examId"],
      where: { status: { in: ["SUBMITTED", "TIME_EXPIRED"] }, examId: { in: examIds } },
      _count: { _all: true },
    }),
  ]);
  const attendedMap = new Map(attendedCounts.map((row) => [row.examId, row._count._all]));
  const submittedMap = new Map(submittedCounts.map((row) => [row.examId, row._count._all]));

  const live = exams.filter((exam) => getExamStatus(exam.phase, exam.startsAt, now) === "live").length;
  const upcoming = exams.filter((exam) => getExamStatus(exam.phase, exam.startsAt, now) === "upcoming").length;
  const done = exams.filter((exam) => getExamStatus(exam.phase, exam.startsAt, now) === "done").length;
  const totalSubmitted = Array.from(submittedMap.values()).reduce((sum, count) => sum + count, 0);

  return (
    <PetugasShell name={user.name} current="/petugas/laporan">
      <div className="mx-auto flex max-w-6xl flex-col gap-8">
        <header className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <p className="text-sm text-ink-muted">Hasil & unduhan</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink">Laporan</h1>
            <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-ink-muted">
              Pantau kehadiran, nilai, dan unduh rekap Excel atau PDF per ujian.
            </p>
          </div>
          <Link
            href="/petugas/ujian"
            className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-line bg-paper px-5 text-sm font-semibold text-ink transition hover:border-brand hover:text-brand">
            <FontAwesomeIcon icon={Icon.List} className="size-4 mr-2" />
            Daftar ujian
          </Link>
        </header>

        <section aria-label="Ringkasan laporan" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Total ujian" value={exams.length} hint={aksesLomba.length > 0 ? `Hanya ujian dari ${aksesLomba.length} lomba yang Anda akses` : "Semua ujian terdaftar"} />
          <StatCard label="Berlangsung" value={live} hint={live ? "Pantau kehadiran sekarang" : "Tidak ada ujian aktif"} />
          <StatCard label="Mendatang" value={upcoming} hint="Belum dimulai" />
          <StatCard label="Terkirim" value={totalSubmitted} hint={`${done} ujian sudah selesai`} />
        </section>

        <LaporanPanelPetugas
          sessions={exams.map((exam) => ({
            id: exam.id,
            examName: exam.name,
            sessionName: exam.phase,
            jenjangGroups: exam.jenjangGroups || "",
            startsAt: exam.startsAt,
            startsAtLabel: formatJakarta(exam.startsAt),
            endsAtLabel: "",
            durationMinutes: exam.durationMinutes,
            participantCount: exam._count.attempts,
            attendanceCount: attendedMap.get(exam.id) ?? 0,
            attemptCount: exam._count.attempts,
            status: getExamStatus(exam.phase, exam.startsAt, now),
          }))}
        />
      </div>
    </PetugasShell>
  );
}
