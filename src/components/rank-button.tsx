"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icon } from "@/lib/icons";

export function RankButton({ examId, pendingGrading, phase }: { examId: number; pendingGrading: number; phase: string }) {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);

  const handleCalculate = async () => {
    if (phase !== "ENDED") {
      const confirmed = window.confirm(
        "Ujian belum selesai. Peringkat mungkin berubah setelah ada peserta yang mengirim jawaban. Lanjutkan menghitung peringkat?"
      );
      if (!confirmed) return;
    }

    setLoading(true);
    setMessage(null);
    setProgress(0);

    // Simulate progress
    const progressInterval = setInterval(() => {
      setProgress((prev) => {
        if (prev >= 90) return prev;
        return prev + Math.random() * 15;
      });
    }, 500);

    try {
      const result = await api<{ updated: number }>(`/api/admin/laporan/${examId}/rank`, { method: "POST" });
      setProgress(100);
      setMessage(`${result.updated} peserta diberi peringkat`);
      setTimeout(() => window.location.reload(), 1000);
    } catch (error) {
      setMessage("Gagal menghitung peringkat");
    } finally {
      clearInterval(progressInterval);
      setLoading(false);
      setTimeout(() => setProgress(0), 1000);
    }
  };

  if (pendingGrading > 0) {
    return (
      <button
        disabled
        className="inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-page px-4 text-sm font-semibold text-ink-muted opacity-50 cursor-not-allowed">
        <FontAwesomeIcon icon={Icon.RankingStar} className="size-4 mr-2" />
        Hitung Peringkat
      </button>
    );
  }

  return (
    <div className="relative">
      <button
        onClick={handleCalculate}
        disabled={loading}
        className="inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-paper px-4 text-sm font-semibold text-ink transition hover:border-brand hover:text-brand disabled:opacity-50 disabled:cursor-not-allowed">
        <FontAwesomeIcon icon={Icon.RankingStar} className={`size-4 mr-2 ${loading ? "animate-spin" : ""}`} />
        {loading ? `Menghitung... ${Math.round(progress)}%` : "Hitung Peringkat"}
      </button>
      {loading && (
        <div className="absolute left-0 top-full mt-2 w-full">
          <div className="h-1.5 w-full rounded-full bg-page overflow-hidden">
            <div
              className="h-full bg-brand transition-all duration-300 ease-out"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}
      {message && !loading && (
        <span className="absolute left-0 top-full mt-2 text-sm text-ink-muted whitespace-nowrap">
          {message}
        </span>
      )}
    </div>
  );
}
