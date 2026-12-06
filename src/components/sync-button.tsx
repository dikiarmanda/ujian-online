"use client";

import { useState, useEffect } from "react";
import { api } from "@/lib/api";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icon } from "@/lib/icons";

export function SyncButton({ examId, hasRank }: { examId: number; hasRank: boolean }) {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);

  const handleSync = async () => {
    setLoading(true);
    setMessage(null);
    setProgress(0);

    // Simulate progress
    const progressInterval = setInterval(() => {
      setProgress((prev) => {
        if (prev >= 90) return prev;
        return prev + Math.random() * 10;
      });
    }, 500);

    try {
      const result = await api<{ successCount: number; failedCount: number }>(`/api/admin/sinkron-hasil-ujian`, {
        method: "POST",
        body: { examId },
      });
      setProgress(100);
      setMessage(`${result.successCount} data berhasil disinkronkan${result.failedCount > 0 ? `, ${result.failedCount} gagal` : ""}`);
    } catch (error) {
      setMessage("Gagal sinkronisasi ke OMBN");
    } finally {
      clearInterval(progressInterval);
      setLoading(false);
      setTimeout(() => setProgress(0), 1000);
    }
  };

  if (!hasRank) {
    return null;
  }

  return (
    <div className="relative">
      <button
        onClick={handleSync}
        disabled={loading}
        className="inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-paper px-4 text-sm font-semibold text-ink transition hover:border-brand hover:text-brand disabled:opacity-50 disabled:cursor-not-allowed">
        <FontAwesomeIcon icon={Icon.ArrowsRotate} className={`size-4 mr-2 ${loading ? "animate-spin" : ""}`} />
        {loading ? `Menyinkronkan... ${Math.round(progress)}%` : "Sinkron ke OMBN"}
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
