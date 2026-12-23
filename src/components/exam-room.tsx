"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { SubmittedNotice } from "@/components/chrome";
import RichHtml from "@/components/rich-html";
import { ScientificCalculator } from "@/components/scientific-calculator";
import { api, ApiError } from "@/lib/api";
import { mediaUrl } from "@/lib/media";
import { countAnswerStats, type AnswerSnapshot } from "@/server/exam-rules";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icon } from "@/lib/icons";

export type ExamQuestion = {
  id: number;
  type: "MULTIPLE_CHOICE" | "ESSAY" | "SHORT_ANSWER";
  body: string;
  imagePath: string | null;
  weight: string;
  options: { id: number; label: string; body: string; imagePath: string | null }[];
};

export type ExamInitial = {
  attemptId: number;
  examName: string;
  sessionName?: string;
  calculatorMode?: "TIDAK" | "DASAR" | "SCIENTIFIC";
  serverNow: string;
  deadlineAt: string;
  lastQuestionIndex: number;
  questions: ExamQuestion[];
  answers: Record<number, AnswerSnapshot>;
};

type SaveState = "saving" | "saved" | "error";

type ExamStore = {
  index: number;
  answers: Record<number, AnswerSnapshot>;
  saveState: SaveState;
  setIndex: (index: number) => void;
  patchAnswer: (questionId: number, patch: Partial<AnswerSnapshot>) => void;
  setSaveState: (saveState: SaveState) => void;
  clearAnswer: (questionId: number) => void;
};

function emptyAnswer(): AnswerSnapshot {
  return { selectedOptionId: null, essayText: "", shortAnswerText: "", isDoubtful: false };
}

export function ExamRoom({ initial }: { initial: ExamInitial }) {
  const useExam = useMemo(
    () =>
      create<ExamStore>((set) => ({
        index: Math.min(initial.lastQuestionIndex, Math.max(initial.questions.length - 1, 0)),
        answers: initial.answers,
        saveState: "saved",
        setIndex: (index) => set({ index }),
        patchAnswer: (questionId, patch) =>
          set((state) => ({
            answers: {
              ...state.answers,
              [questionId]: { ...emptyAnswer(), ...state.answers[questionId], ...patch },
            },
          })),
        setSaveState: (saveState) => set({ saveState }),
        clearAnswer: (questionId) =>
          set((state) => ({
            answers: {
              ...state.answers,
              [questionId]: emptyAnswer(),
            },
          })),
      })),
    [initial.answers, initial.lastQuestionIndex, initial.questions.length],
  );
  const index = useExam((state) => state.index);
  const answers = useExam((state) => state.answers);
  const saveState = useExam((state) => state.saveState);
  const [offset, setOffset] = useState(() => new Date(initial.serverNow).getTime() - Date.now());
  const [deadline, setDeadline] = useState(() => new Date(initial.deadlineAt).getTime());
  const [now, setNow] = useState(() => Date.now());
  const [drawer, setDrawer] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const [announced, setAnnounced] = useState<"10" | "5" | null>(null);
  const [clearing, setClearing] = useState(false);
  const expired = useRef(false);
  const question = initial.questions[index];
  const stats = countAnswerStats(
    initial.questions.map((item) => item.id),
    answers,
  );
  const remaining = Math.max(0, deadline - (now + offset));

  async function persist(questionId: number, nextIndex = index) {
    const answer = useExam.getState().answers[questionId] ?? emptyAnswer();
    useExam.getState().setSaveState("saving");
    try {
      await api(`/api/peserta/attempt/${initial.attemptId}/jawaban`, {
        body: {
          questionId,
          selectedOptionId: answer.selectedOptionId,
          essayText: answer.essayText,
          shortAnswerText: answer.shortAnswerText,
          isDoubtful: answer.isDoubtful,
          lastQuestionIndex: nextIndex,
        },
      });
      useExam.getState().setSaveState("saved");
    } catch (error) {
      useExam.getState().setSaveState("error");
      // Auto-submit if server returns 409 (time expired during save)
      if (error instanceof ApiError && error.status === 409) {
        void api(`/api/peserta/attempt/${initial.attemptId}/selesai`, { body: {} }).finally(() => setDone(true));
      }
    }
  }

  async function goTo(nextIndex: number) {
    if (!question) return;
    await persist(question.id, nextIndex);
    useExam.getState().setIndex(nextIndex);
    setDrawer(false);
  }

  useEffect(() => {
    const timer = window.setInterval(() => {
      const tick = Date.now();
      setNow(tick);
      const left = deadline - (tick + offset);
      if (left <= 5 * 60_000) setAnnounced("5");
      else if (left <= 10 * 60_000) setAnnounced((current) => current ?? "10");
    }, 1000);
    const poll = window.setInterval(() => {
      void api<{ serverNow: string; deadlineAt: string; status: string }>(`/api/peserta/attempt/${initial.attemptId}/waktu`, { method: "GET" })
        .then((data) => {
          setOffset(new Date(data.serverNow).getTime() - Date.now());
          setDeadline(new Date(data.deadlineAt).getTime());
          if (data.status !== "IN_PROGRESS") setDone(true);
        })
        .catch(() => undefined);
    }, 15000);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(poll);
    };
  }, [deadline, initial.attemptId, offset]);

  const draftText = question?.type === "ESSAY" ? (answers[question.id]?.essayText ?? "") : question?.type === "SHORT_ANSWER" ? (answers[question.id]?.shortAnswerText ?? "") : "";
  useEffect(() => {
    if (!question || (question.type !== "ESSAY" && question.type !== "SHORT_ANSWER")) return;
    const questionId = question.id;
    const timer = window.setTimeout(() => {
      void persist(questionId);
    }, 2500);
    return () => window.clearTimeout(timer);
    // persist membaca jawaban terbaru dari Zustand, jadi tidak masuk dependensi.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question, draftText]);

  useEffect(() => {
    if (remaining !== 0 || expired.current) return;
    expired.current = true;
    void api(`/api/peserta/attempt/${initial.attemptId}/selesai`, { body: {} }).finally(() => setDone(true));
  }, [remaining, initial.attemptId]);

  useEffect(() => {
    const root = document.getElementById("lembar-ujian");
    function report(type: "FULLSCREEN_EXIT" | "TAB_SWITCH" | "WINDOW_BLUR" | "COPY_PASTE" | "RIGHT_CLICK", message: string) {
      setWarning(message);
      void api(`/api/peserta/attempt/${initial.attemptId}/pelanggaran`, {
        body: { type, questionNumber: index + 1 },
      }).catch(() => undefined);
    }
    function onFullscreen() {
      if (!document.fullscreenElement) {
        report("FULLSCREEN_EXIT", "Anda keluar dari layar penuh. Kembali ke layar penuh untuk melanjutkan. Kejadian ini dicatat.");
      }
    }
    function onVisibility() {
      if (document.visibilityState === "hidden") {
        report("TAB_SWITCH", "Anda meninggalkan halaman ujian. Kejadian ini dicatat.");
      }
    }
    function onBlur() {
      report("WINDOW_BLUR", "Anda meninggalkan halaman ujian. Kejadian ini dicatat.");
    }
    function block(event: Event, type: "COPY_PASTE" | "RIGHT_CLICK") {
      if (!root?.contains(event.target as Node)) return;
      event.preventDefault();
      report(type, "Tindakan itu tidak tersedia pada lembar soal. Kejadian ini dicatat.");
    }
    document.addEventListener("fullscreenchange", onFullscreen);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    root?.addEventListener("copy", (event) => block(event, "COPY_PASTE"));
    root?.addEventListener("paste", (event) => block(event, "COPY_PASTE"));
    root?.addEventListener("contextmenu", (event) => block(event, "RIGHT_CLICK"));
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreen);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
    };
  }, [index, initial.attemptId]);

  if (done || !question) {
    return <SubmittedNotice />;
  }

  const clock = formatClock(remaining);
  const urgent = remaining <= 5 * 60_000;
  const warn = remaining <= 10 * 60_000;
  const answer = answers[question.id] ?? emptyAnswer();
  const saveLabel = saveState === "saving" ? "Menyimpan" : saveState === "error" ? "Jawaban belum tersimpan. Menghubungkan ulang, jangan tutup halaman ini." : "Tersimpan";

  const panel = (
    <aside className="flex h-full w-full flex-col gap-4 bg-paper p-5 lg:sticky lg:top-0 lg:h-screen lg:w-[320px] lg:border-l lg:border-line">
      <div className={`rounded-md px-3 py-3 ${urgent ? "bg-mark" : "bg-brand-soft"}`}>
        <p className="text-xs font-semibold tracking-wide text-ink-muted uppercase">Sisa waktu</p>
        <p className={`font-digits text-2xl ${urgent ? "text-alert" : warn ? "text-mark-ink" : "text-brand"}`} aria-hidden="true">
          {clock}
        </p>
        <p className="sr-only" aria-live="polite">
          {announced === "5" ? "Sisa 5 menit" : announced === "10" ? "Sisa 10 menit" : ""}
        </p>
        {urgent ? <p className="text-sm text-alert">Sisa 5 menit</p> : warn ? <p className="text-sm text-mark-ink">Sisa 10 menit</p> : null}
      </div>
      <div className="grid grid-cols-5 gap-2">
        {initial.questions.map((item, itemIndex) => {
          const state = answers[item.id];
          const filled = Boolean(state && (state.selectedOptionId != null || (state.essayText ?? "").trim() || (state.shortAnswerText ?? "").trim()));
          const doubtful = Boolean(state?.isDoubtful);
          const current = itemIndex === index;
          return (
            <button key={item.id} type="button" aria-label={`Soal ${itemIndex + 1}${doubtful ? ", ragu-ragu" : filled ? ", terjawab" : ", belum dijawab"}`} onClick={() => void goTo(itemIndex)} className={`relative flex h-11 items-center justify-center rounded-md font-digits text-sm cursor-pointer ${doubtful ? "border border-mark-edge bg-mark text-mark-ink" : filled ? "bg-brand text-white" : "border border-line-strong bg-paper"} ${current ? "ring-2 ring-brand ring-offset-2" : ""}`}>
              {itemIndex + 1}
              {filled && !doubtful ? <span className="absolute right-1 bottom-0 text-xs">✓</span> : null}
              {doubtful ? <span className="absolute top-0 right-1 text-xs">⚑</span> : null}
            </button>
          );
        })}
      </div>
      <dl className="grid grid-cols-2 gap-2 text-center text-xs">
        <div className="rounded-md bg-page px-2 py-2">
          <dt className="text-ink-muted">Terjawab</dt>
          <dd className="font-digits text-base font-semibold">{stats.answered}</dd>
        </div>
        <div className="rounded-md bg-page px-2 py-2">
          <dt className="text-ink-muted">Belum</dt>
          <dd className="font-digits text-base font-semibold">{stats.unanswered}</dd>
        </div>
      </dl>
      <button type="button" className="mt-auto min-h-11 rounded-md bg-brand px-4 font-semibold text-white hover:brightness-110" onClick={() => setConfirming(true)}>
        Kirim jawaban
      </button>
    </aside>
  );

  return (
    <div id="lembar-ujian" className="min-h-screen bg-page lg:grid lg:grid-cols-[1fr_320px]">
      <section className="px-4 py-5 lg:px-10 pt-24 lg:pt-5">
        {/* Mobile Fixed Header */}
        <header className="fixed top-0 left-0 right-0 z-10 flex items-center justify-between gap-3 bg-page px-4 py-3 shadow-sm lg:hidden border-b border-line/80">
          <div>
            <p className="text-sm font-semibold">{initial.examName}</p>
            <p className="text-sm text-ink-muted">{initial.sessionName}</p>
            <p className={`text-xs ${saveState === "error" ? "text-alert" : "text-ink-muted"}`}>{saveLabel}</p>
          </div>
          <div>
            <p className={`font-digits text-lg ${urgent ? "text-alert" : "text-brand"}`}>{clock}</p>
            <button type="button" className="bg-brand text-sm font-semibold text-white px-3 py-1 rounded-md" onClick={() => setDrawer(true)}>
              Daftar soal
            </button>
          </div>
        </header>
        {/* Desktop Header */}
        <header className="mb-4 hidden lg:flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold">{initial.examName}</p>
            <p className="text-sm text-ink-muted">{initial.sessionName}</p>
            <p className={`text-xs ${saveState === "error" ? "text-alert" : "text-ink-muted"}`}>{saveLabel}</p>
          </div>
        </header>
        <article
          className="w-full rounded-md border border-line bg-paper p-4 lg:p-6 shadow-paper"
          onKeyDown={(event) => {
            if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return;
            if (event.key === "ArrowRight" && index < initial.questions.length - 1) void goTo(index + 1);
            if (event.key === "ArrowLeft" && index > 0) void goTo(index - 1);
          }}>
          <h1 className="text-xs font-semibold tracking-wide text-brand uppercase">
            Soal {index + 1} dari {initial.questions.length}
          </h1>
          <RichHtml html={question.body} className="mt-3 text-question text-sm lg:text-base" />
          {question.imagePath ? <img src={mediaUrl(question.imagePath) ?? ""} alt="" className="mt-4 max-h-80 rounded-sm" /> : null}
          {question.type === "MULTIPLE_CHOICE" ? (
            <div className="mt-4 lg:mt-6 flex flex-col gap-2" role="radiogroup" aria-label="Pilihan jawaban">
              {question.options.map((option) => {
                const selected = answer.selectedOptionId === option.id;
                return (
                  <label key={option.id} className={`flex min-h-10 lg:min-h-12 cursor-pointer items-start gap-2 lg:gap-3 rounded-md border px-2 lg:px-3 py-2 ${selected ? "border-brand bg-brand-soft" : "border-line hover:border-line-strong"}`}>
                    <span className={`mt-0.5 flex size-6 lg:size-7 shrink-0 items-center justify-center rounded-full font-digits text-xs lg:text-sm ${selected ? "bg-brand text-white" : "bg-page text-ink-muted"}`}>{String.fromCharCode(65 + question.options.findIndex((o) => o.id === option.id))}</span>
                    <input
                      type="radio"
                      name={`soal-${question.id}`}
                      className="sr-only"
                      checked={selected}
                      onChange={() => {
                        useExam.getState().patchAnswer(question.id, { selectedOptionId: option.id });
                        void persist(question.id);
                      }}
                    />
                    <RichHtml as="span" html={option.body} className="text-sm lg:text-base" />
                  </label>
                );
              })}
            </div>
          ) : question.type === "SHORT_ANSWER" ? (
            <label className="mt-4 lg:mt-6 block">
              <span className="mb-2 block text-xs lg:text-sm font-semibold">Jawaban singkat</span>
              <input type="text" maxLength={500} autoComplete="off" spellCheck={false} className="w-full rounded-md border border-line px-2 lg:px-3 py-2 lg:py-3 text-sm lg:text-base" value={answer.shortAnswerText ?? ""} onChange={(event) => useExam.getState().patchAnswer(question.id, { shortAnswerText: event.target.value })} />
              <span className="mt-1 block text-xs text-ink-muted">Huruf besar dan kecil dianggap sama.</span>
            </label>
          ) : (
            <textarea className="mt-4 lg:mt-6 min-h-40 lg:min-h-48 w-full text-sm lg:text-base" value={answer.essayText ?? ""} onChange={(event) => useExam.getState().patchAnswer(question.id, { essayText: event.target.value })} />
          )}
          <div className="mt-4 lg:mt-6 flex flex-wrap gap-2">
            <button type="button" className="min-h-10 lg:min-h-11 rounded-md border border-line-strong px-3 lg:px-4 flex items-center gap-2 disabled:opacity-40 cursor-pointer text-sm lg:text-base" disabled={index === 0} onClick={() => void goTo(index - 1)}>
              <FontAwesomeIcon icon={Icon.ArrowLeft} className="w-4 h-4 lg:w-5 lg:h-5" />
              Sebelumnya
            </button>
            <button type="button" className="min-h-10 lg:min-h-11 rounded-md bg-brand px-3 lg:px-4 font-semibold text-white hover:brightness-110 flex items-center gap-2 disabled:opacity-40 cursor-pointer text-sm lg:text-base" disabled={index === initial.questions.length - 1} onClick={() => void goTo(index + 1)}>
              Berikutnya
              <FontAwesomeIcon icon={Icon.ArrowRight} className="w-4 h-4 lg:w-5 lg:h-5" />
            </button>
            <button
              type="button"
              className="min-h-10 lg:min-h-11 rounded-md border border-alert ml-md-auto px-3 lg:px-4 flex items-center gap-2 text-alert hover:bg-alert/10 cursor-pointer text-sm lg:text-base"
              onClick={() => {
                setClearing(true);
              }}>
              <FontAwesomeIcon icon={Icon.Xmark} className="w-4 h-4 lg:w-5 lg:h-5" />
              Kosongkan jawaban
            </button>
          </div>
        </article>
        
        {/* Mobile Submit Button - Only on last question */}
        {index === initial.questions.length - 1 && (
          <button
            type="button"
            className="lg:hidden mt-4 w-full min-h-11 rounded-md bg-brand px-4 font-semibold text-white hover:brightness-110"
            onClick={() => setConfirming(true)}>
            Kirim jawaban
          </button>
        )}
      </section>
      <div className="hidden lg:block">{panel}</div>
      {drawer ? (
        <div className="fixed inset-0 z-20 bg-ink/30 lg:hidden" onClick={() => setDrawer(false)}>
          <div className="absolute top-0 right-0 h-full w-[320px] shadow-overlay" onClick={(event) => event.stopPropagation()}>
            {panel}
          </div>
        </div>
      ) : null}
      {confirming ? (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-ink/40 p-4">
          <div className="max-w-md rounded-md bg-paper p-6 shadow-overlay" role="dialog" aria-modal="true">
            <p>
              Anda masih memiliki {stats.unanswered} soal belum dijawab dan {stats.doubtful} soal ditandai ragu-ragu. Kirim jawaban sekarang?
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                className="min-h-11 rounded-md bg-brand px-4 font-semibold text-white hover:brightness-110"
                onClick={() => {
                  void persist(question.id).then(() => api(`/api/peserta/attempt/${initial.attemptId}/selesai`, { body: {} }).then(() => setDone(true)));
                }}>
                Kirim jawaban
              </button>
              <button type="button" className="min-h-11 rounded-md border border-line-strong px-4" onClick={() => setConfirming(false)}>
                Kembali
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {warning ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-ink/40 p-4">
          <div className="max-w-md rounded-md bg-paper p-6 shadow-overlay" role="dialog" aria-modal="true">
            <p>{warning}</p>
            <button
              type="button"
              className="mt-4 min-h-11 rounded-md bg-brand px-4 font-semibold text-white hover:brightness-110"
              onClick={() => {
                setWarning(null);
                void document.documentElement.requestFullscreen?.().catch(() => undefined);
              }}>
              Kembali ke ujian
            </button>
          </div>
        </div>
      ) : null}
      {clearing ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-ink/40 p-4">
          <div className="max-w-md rounded-md bg-paper p-6 shadow-overlay" role="dialog" aria-modal="true">
            <p>Apakah Anda yakin ingin mengosongkan jawaban soal ini?</p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                className="min-h-11 rounded-md border border-alert px-4 font-semibold text-alert hover:bg-alert/10"
                onClick={() => {
                  useExam.getState().clearAnswer(question.id);
                  void persist(question.id);
                  setClearing(false);
                }}>
                Ya, kosongkan
              </button>
              <button type="button" className="min-h-11 rounded-md border border-line-strong px-4" onClick={() => setClearing(false)}>
                Batal
              </button>
            </div>
          </div>
        </div>
      ) : null}
      <ScientificCalculator
        mode={initial.calculatorMode ?? "TIDAK"}
        attemptId={initial.attemptId}
        onOpen={() => {
          void api(`/api/peserta/attempt/${initial.attemptId}/kalkulator`, {
            body: { action: "buka" },
          }).catch(() => undefined);
        }}
        onUse={() => {
          void api(`/api/peserta/attempt/${initial.attemptId}/kalkulator`, {
            body: { action: "gunakan" },
          }).catch(() => undefined);
        }}
      />
    </div>
  );
}

function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}
