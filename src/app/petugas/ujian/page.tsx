import Link from "next/link";
import { ExamStatusBadges } from "@/components/exam-status";
import { PetugasShell } from "@/components/petugas-shell";
import { asExamClock, getExamStatus } from "@/lib/exam-schedule";
import { formatJakarta } from "@/lib/format";
import { getAksesLomba } from "@/server/akses-lomba";
import { requirePageUser } from "@/server/current-user";
import { prisma } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function PetugasUjianPage() {
  const user = await requirePageUser(["GRADER"]);
  const aksesLomba = await getAksesLomba(user.userId);

  const exams = await prisma.exam.findMany({
    where: {
      deletedAt: null,
      ...(aksesLomba.length > 0 ? { competitionId: { in: aksesLomba } } : {}),
    },
    orderBy: { startsAt: "desc" },
    select: {
      id: true,
      name: true,
      status: true,
      scheduleMode: true,
      phase: true,
      attendanceOpensAt: true,
      startsAt: true,
      endsAt: true,
      durationMinutes: true,
      lateEntryMinutes: true,
      startedAt: true,
      endedAt: true,
      jenjangGroups: true,
    },
  });

  const now = new Date();

  return (
    <PetugasShell name={user.name} current="/petugas/ujian">
      <div className="mx-auto flex max-w-6xl flex-col gap-8">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Kontrol Ujian</h1>
          <p className="mt-1.5 text-sm text-ink-muted">
            {aksesLomba.length > 0
              ? `Menampilkan ujian dari ${aksesLomba.length} lomba yang Anda akses. Buka detail untuk memberi aba-aba MULAI atau SELESAI.`
              : "Buka detail untuk memberi aba-aba MULAI atau SELESAI."}
          </p>
        </header>

        <section className="rounded-xl border border-line/80 bg-paper shadow-sm">
          {exams.length === 0 ? (
            <div className="px-4 py-8 text-sm text-ink-muted">
              {aksesLomba.length > 0
                ? "Tidak ada ujian untuk lomba yang Anda akses."
                : "Belum ada ujian terbit."}
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {exams.map((exam) => (
                <li key={exam.id} className="flex min-h-14 items-center justify-between gap-4 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold text-ink">{exam.name} {exam.jenjangGroups && exam.jenjangGroups.length > 0 ? `(${JSON.parse(exam.jenjangGroups).join(", ")})` : ""}</span>
                    <span className="mt-1.5 block">
                      <ExamStatusBadges status={exam.status} scheduleStatus={getExamStatus(asExamClock(exam), now)} />
                    </span>
                    <span className="mt-1 block text-sm text-ink-muted">
                      {formatJakarta(exam.startsAt)} · {exam.durationMinutes} menit
                    </span>
                  </div>
                  <Link
                    href={`/petugas/ujian/${exam.id}`}
                    className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:brightness-110">
                    Buka
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </PetugasShell>
  );
}
