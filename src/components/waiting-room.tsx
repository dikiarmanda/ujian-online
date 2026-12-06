"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { LogoutButton } from "@/components/chrome";
import type { ExamScheduleStatus, ScheduleMode } from "@/lib/exam-schedule";

type StateResponse = {
  scheduleStatus: ExamScheduleStatus;
  serverNow: string;
  startsAt: string;
};

export function WaitingRoom({
  examId,
  examName,
  startsAt,
  serverNow,
  attended,
  canAttend,
  initialStatus,
  scheduleMode,
}: {
  examId: number;
  examName: string;
  startsAt: string;
  serverNow: string;
  attended: boolean;
  canAttend: boolean;
  initialStatus: ExamScheduleStatus;
  scheduleMode: ScheduleMode;
}) {
  const [offset, setOffset] = useState(() => new Date(serverNow).getTime() - Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [attending, setAttending] = useState(false);
  const [entering, setEntering] = useState(false);
  const [present, setPresent] = useState(attended);
  const [status, setStatus] = useState<ExamScheduleStatus>(initialStatus);
  const [startMs, setStartMs] = useState(() => new Date(startsAt).getTime());
  const [clock, setClock] = useState("");
  const open = status === "berlangsung";
  const closed = status === "selesai";
  const remain = Math.max(0, startMs - (now + offset));

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  // Auto-refresh halaman setiap 1 menit
  useEffect(() => {
    const timer = window.setInterval(() => {
      window.location.reload();
    }, 60000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const formatter = new Intl.DateTimeFormat("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Jakarta",
    });
    setClock(formatter.format(new Date(startMs)));
  }, [startMs]);

  useEffect(() => {
    if (closed) return;
    let cancelled = false;
    let timer: number | undefined;
    const poll = () => {
      const jitter = 3000 + Math.floor(Math.random() * 2000) - 1000;
      timer = window.setTimeout(() => {
        if (cancelled) return;
        void api<StateResponse>(`/api/exam/${examId}/state`, { method: "GET" })
          .then((data) => {
            if (cancelled) return;
            setStatus(data.scheduleStatus);
            setStartMs(new Date(data.startsAt).getTime());
            setOffset(new Date(data.serverNow).getTime() - Date.now());
            if (data.scheduleStatus !== "selesai") poll();
          })
          .catch(() => {
            if (!cancelled) poll();
          });
      }, Math.max(2000, jitter));
    };
    poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [closed, examId]);

  const step = !present ? 1 : !open ? 2 : 3;
  const message = status === "selesai"
    ? "Ujian sudah selesai."
    : open
        ? "Ujian sudah dibuka. Silakan mulai mengerjakan."
        : scheduleMode === "MANUAL"
          ? "Menunggu juri menekan Mulai. Soal belum dikirim ke perangkat Anda."
          : "Menunggu jam mulai. Soal belum dikirim ke perangkat Anda.";

  return (
    <main className="flex min-h-screen items-center justify-center bg-page px-4 py-10">
      <section className="w-full max-w-lg rounded-md border border-line bg-paper p-8 shadow-paper">
        <div className="flex items-start justify-between">
          <img src="/brand/logo-dikdas.png" alt="Logo Majelis Dikdasmen dan PNF PP Muhammadiyah" className="h-12 w-auto" />
          <LogoutButton />
        </div>
        <p className="mt-6 text-xs font-semibold tracking-wide text-brand uppercase">Ruang tunggu</p>
        <h1 className="mt-1 text-xl font-semibold">{examName}</h1>
        <p className="mt-6 text-sm">{message}</p>
        <p className="mt-2 text-sm text-ink-muted">Jadwal mulai pukul {clock} WIB.</p>
        {!open && !closed ? <p className="mt-3 font-digits text-3xl text-brand">{formatRemain(remain)}</p> : null}
        <ol className="mt-6 grid grid-cols-3 gap-2 text-xs">
          {["Absen", "Menunggu", "Mulai"].map((label, index) => {
            const active = step === index + 1;
            const done = step > index + 1;
            return (
              <li
                key={label}
                className={`rounded-md px-2 py-2 text-center ${active ? "bg-brand-soft font-semibold text-brand" : done ? "bg-brand text-white" : "bg-page text-ink-muted"}`}>
                {index + 1}. {label}
              </li>
            );
          })}
        </ol>
        {error ? <p className="mt-4 rounded-sm bg-mark px-3 py-2 text-sm text-alert">{error}</p> : null}
        <div className="mt-6 flex flex-wrap gap-2">
          {!present && canAttend && !closed ? (
            <button
              type="button"
              disabled={attending}
              className="min-h-11 rounded-md border border-line-strong px-4 font-semibold disabled:opacity-50"
              onClick={() => {
                setAttending(true);
                void api("/api/peserta/absen", { body: { examId } })
                  .then(() => setPresent(true))
                  .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Absensi gagal."))
                  .finally(() => setAttending(false));
              }}>
              {attending ? "Mencatat kehadiran" : "Konfirmasi kehadiran"}
            </button>
          ) : null}
          <button
            type="button"
            disabled={entering || !open}
            className="min-h-11 rounded-md bg-brand px-4 font-semibold text-white hover:brightness-110 disabled:opacity-50"
            onClick={() => {
              setEntering(true);
              const wait = Math.floor(Math.random() * 1500);
              window.setTimeout(() => {
                void document.documentElement.requestFullscreen?.().catch(() => undefined);
                void api<{ attemptId: number }>("/api/peserta/mulai", { body: { examId } })
                  .then(() => {
                    window.location.reload();
                  })
                  .catch((cause: unknown) => {
                    setError(cause instanceof Error ? cause.message : "Ujian belum dapat dimulai.");
                    setEntering(false);
                  });
              }, wait);
            }}>
            {entering ? "Memasuki ujian" : "Mulai mengerjakan"}
          </button>
        </div>
      </section>
    </main>
  );
}

function formatRemain(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}
