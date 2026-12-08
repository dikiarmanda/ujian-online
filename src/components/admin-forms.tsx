"use client";

import { useState, useMemo, useRef, useEffect } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { api } from "@/lib/api";
import { patchJqueryCompat } from "@/lib/jquery-compat";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icon } from "@/lib/icons";
import { DataTable } from "@/components/data-table";
import { ExamScheduleBadge } from "@/components/exam-status";
import "select2/dist/css/select2.min.css";
import { formatJakarta } from "@/lib/format";
import { entryDeadline, getExamStatus, SCHEDULE_STATUS_LABEL, scheduleError, type ExamScheduleStatus, type ScheduleMode } from "@/lib/exam-schedule";
import { parseJakartaDateTime } from "@/lib/time";

const SummernoteEditor = dynamic(() => import("./summernote-editor"), {
  ssr: false,
  loading: () => <p className="text-sm text-ink-muted">Memuat editor…</p>,
});

function stripHtml(input: string): string {
  return input
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function previewQuestionText(html: string, max = 50): string {
  const plain = stripHtml(html);
  if (plain.length <= max) return plain || "—";
  return `${plain.slice(0, max)}…`;
}

function ErrorText({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div className="rounded-lg border border-alert-edge bg-alert/10 px-4 py-3">
      <p className="text-sm font-semibold text-alert">{error}</p>
    </div>
  );
}

export function SyncButton() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <div className="flex flex-col items-stretch gap-2 sm:items-end">
      <button
        type="button"
        disabled={pending}
        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand px-5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-60"
        onClick={() => {
          setError(null);
          setPending(true);
          void api<{ successCount: number; failedCount: number }>("/api/admin/sinkron", { body: {} })
            .then(() => window.location.reload())
            .catch((cause: unknown) => {
              setError(cause instanceof Error ? cause.message : "Sinkronisasi gagal.");
              setPending(false);
            });
        }}>
        <FontAwesomeIcon icon={Icon.Refresh} className="size-4" spin={pending} />
        {pending ? "Menyinkronkan…" : "Sinkron peserta"}
      </button>
      <ErrorText error={error} />
    </div>
  );
}

export function ResetSessionButton({ userId }: { userId: number }) {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={pending}
        className="rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold text-ink transition hover:border-brand hover:text-brand disabled:opacity-60"
        onClick={() => {
          setPending(true);
          setDone(false);
          void api(`/api/admin/users/${userId}/revoke-session`, { body: {} })
            .then(() => {
              setError(null);
              setDone(true);
            })
            .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Gagal mereset sesi."))
            .finally(() => setPending(false));
        }}>
        {pending ? "Mereset…" : done ? "Sesi direset" : "Reset sesi"}
      </button>
      <ErrorText error={error} />
    </div>
  );
}

export function ToggleQuestionStatusButton({ questionId, isActive, onToggle }: { questionId: number; isActive: boolean; onToggle: (newStatus: boolean) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={pending}
        className="rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold text-ink transition hover:border-brand hover:text-brand disabled:opacity-60"
        onClick={() => {
          setPending(true);
          setError(null);
          void api<{ isActive: boolean }>("/api/admin/toggle-soal", { body: { id: questionId } })
            .then((result) => {
              onToggle(result.isActive);
            })
            .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Gagal mengubah status."))
            .finally(() => setPending(false));
        }}>
        {pending ? "Memproses…" : isActive ? "Nonaktifkan" : "Aktifkan"}
      </button>
      <ErrorText error={error} />
    </div>
  );
}

type Category = {
  id: number;
  name: string;
  description?: string | null;
};

export function CategoryForm({ categories }: { categories?: Category[] }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [cleanupPending, setCleanupPending] = useState(false);
  const [cleanupMessage, setCleanupMessage] = useState<string | null>(null);

  const handleCleanup = async () => {
    setCleanupPending(true);
    setCleanupMessage(null);
    try {
      const res = await fetch("/api/admin/cleanup-kategori", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-ujian-request": "1" },
      });
      const result = await res.json();
      if (!res.ok) {
        throw new Error(result.error || "Gagal membersihkan kategori");
      }
      if (result.deleted === 0) {
        setCleanupMessage("Tidak ada kategori yang perlu dibersihkan.");
      } else {
        setCleanupMessage(`Berhasil menghapus ${result.deleted} kategori: ${result.names.join(", ")}`);
        setTimeout(() => window.location.reload(), 1500);
      }
    } catch (err) {
      setCleanupMessage(err instanceof Error ? err.message : "Gagal membersihkan kategori");
    } finally {
      setCleanupPending(false);
    }
  };

  return (
    <div className="grid gap-4">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          setPending(true);
          setError(null);
          void api("/api/admin/kategori", { body: { name: form.get("name"), description: form.get("description") || undefined } })
            .then(() => window.location.reload())
            .catch((cause: unknown) => {
              setError(cause instanceof Error ? cause.message : "Gagal menyimpan kategori.");
              setPending(false);
            });
        }}>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
          Nama kategori
          <input name="name" required placeholder="Mis. Matematika · Aljabar" className="rounded-xl border border-line px-3 py-2.5 font-normal" />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
          Deskripsi <span className="font-normal text-ink-muted">(opsional)</span>
          <input name="description" placeholder="Catatan singkat kategori" className="rounded-xl border border-line px-3 py-2.5 font-normal" />
        </label>
        <ErrorText error={error} />
        <button className="inline-flex min-h-11 w-fit items-center justify-center rounded-xl bg-brand px-5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-60" type="submit" disabled={pending}>
          <FontAwesomeIcon icon={Icon.FloppyDisk} className="size-4 mr-2" />
          {pending ? "Menyimpan…" : "Simpan kategori"}
        </button>
      </form>
      <div className="flex items-center justify-between border-t border-line/70 pt-4">
        <button onClick={handleCleanup} disabled={cleanupPending} className="inline-flex min-h-11 w-fit items-center justify-center rounded-xl border border-line bg-page px-5 text-sm font-semibold text-ink transition hover:border-brand hover:text-brand disabled:opacity-60">
          <FontAwesomeIcon icon={Icon.Broom} className="size-4 mr-2" />
          {cleanupPending ? "Membersihkan…" : "Bersihkan kategori kosong"}
        </button>
        {cleanupMessage && <p className={`mt-2 text-sm ${cleanupMessage.includes("Berhasil") ? "text-brand" : "text-alert"}`}>{cleanupMessage}</p>}
        {categories && categories.length > 0 && <div className="text-sm text-ink-muted">{categories.length} kategori</div>}
      </div>
    </div>
  );
}

type OptionDraft = { label: string; body: string; isCorrect: boolean };

export function DeleteQuestionButton({ questionId }: { questionId: number }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <div className="flex flex-col items-stretch gap-1 sm:items-end">
      <button
        type="button"
        disabled={pending}
        className="inline-flex min-h-11 items-center justify-center rounded-xl border border-alert/30 px-4 text-sm font-semibold text-alert transition hover:bg-alert/5 disabled:opacity-60"
        onClick={() => {
          if (!window.confirm("Hapus soal ini? Tindakan tidak dapat dibatalkan. Soal yang sudah dipakai ujian harus dinonaktifkan saja.")) return;
          setPending(true);
          setError(null);
          void api("/api/admin/hapus-soal", { body: { id: questionId } })
            .then(() => {
              window.location.href = "/admin/soal";
            })
            .catch((cause: unknown) => {
              setError(cause instanceof Error ? cause.message : "Gagal menghapus soal.");
              setPending(false);
            });
        }}>
        {pending ? "Menghapus…" : "Hapus soal"}
      </button>
      <ErrorText error={error} />
    </div>
  );
}

export function QuestionForm({
  categories,
  initial,
}: {
  categories: { id: number; name: string }[];
  initial?: {
    id: number;
    code: string;
    categoryId: number;
    type: "MULTIPLE_CHOICE" | "ESSAY" | "SHORT_ANSWER";
    body: string;
    defaultWeight: number;
    defaultWrongWeight: number;
    isActive: boolean;
    options: OptionDraft[];
    answerKey: string;
    rubric: string;
    shortAnswerKey: string;
  };
}) {
  const [type, setType] = useState<"MULTIPLE_CHOICE" | "ESSAY" | "SHORT_ANSWER">(initial?.type ?? "MULTIPLE_CHOICE");
  const [options, setOptions] = useState<OptionDraft[]>(
    initial?.options?.length
      ? initial.options
      : [
        { label: "A", body: "", isCorrect: true },
        { label: "B", body: "", isCorrect: false },
        { label: "C", body: "", isCorrect: false },
        { label: "D", body: "", isCorrect: false },
        { label: "E", body: "", isCorrect: false },
      ],
  );
  const [bodyHtml, setBodyHtml] = useState(initial?.body ?? "");
  const [answerKeyHtml, setAnswerKeyHtml] = useState(initial?.answerKey ?? "");
  const [rubricHtml, setRubricHtml] = useState(initial?.rubric ?? "");
  const [shortAnswerKey, setShortAnswerKey] = useState(initial?.shortAnswerKey ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const editing = Boolean(initial?.id);

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!stripHtml(bodyHtml)) {
          setError("Teks soal tidak boleh kosong.");
          return;
        }
        let filledOptions = options;
        if (type === "MULTIPLE_CHOICE") {
          filledOptions = options.filter((option) => stripHtml(option.body));
          if (filledOptions.length < 4) {
            setError("Pilihan ganda wajib mengisi minimal 4 opsi.");
            return;
          }
          if (!filledOptions.some((option) => option.isCorrect)) {
            setError("Pilih satu opsi terisi sebagai kunci jawaban.");
            return;
          }
        } else if (type === "SHORT_ANSWER") {
          if (!shortAnswerKey.trim()) {
            setError("Jawaban singkat membutuhkan satu kunci jawaban.");
            return;
          }
        } else if (type === "ESSAY") {
          if (!stripHtml(answerKeyHtml)) {
            setError("Uraian membutuhkan pedoman jawaban.");
            return;
          }
        }
        const form = new FormData(event.currentTarget);
        const rawWrong = form.get("defaultWrongWeight");
        const parsedWrong = rawWrong === "" || rawWrong == null ? -1 : Number(rawWrong);
        const payload = {
          id: initial?.id,
          categoryId: Number(form.get("categoryId")),
          type,
          body: bodyHtml,
          defaultWeight: Number(form.get("defaultWeight") || 1),
          defaultWrongWeight: Math.abs(Number.isFinite(parsedWrong) ? parsedWrong : 1),
          isActive: form.get("isActive") === "on",
          options: filledOptions,
          answerKey: answerKeyHtml,
          rubric: rubricHtml,
          shortAnswerKey,
        };
        setPending(true);
        setError(null);
        void api<{ id: number }>("/api/admin/soal", { body: payload })
          .then(() => {
            window.location.href = "/admin/soal";
          })
          .catch((cause: unknown) => {
            setError(cause instanceof Error ? cause.message : "Gagal menyimpan soal.");
            setPending(false);
          });
      }}>
      <section className="rounded-xl border border-line/80 bg-paper p-5 shadow-sm sm:p-6">
        <div className="mb-4">
          <h2 className="text-base font-semibold tracking-tight text-ink">Identitas soal</h2>
          <p className="mt-0.5 text-sm text-ink-muted">Kategori, jenis, dan status pemakaian. Kode dibuat otomatis oleh sistem.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {editing && initial?.code ? (
            <div className="sm:col-span-2">
              <p className="text-sm font-semibold text-ink">Kode</p>
              <p className="mt-1 rounded-xl border border-line bg-page/60 px-3 py-2.5 font-digits text-sm text-ink">{initial.code}</p>
              <p className="mt-1 text-xs font-normal text-ink-muted">Dibuat otomatis dan tidak dapat diubah.</p>
            </div>
          ) : null}
          <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink sm:col-span-2">
            Kategori
            <select name="categoryId" required defaultValue={initial?.categoryId} disabled={categories.length === 0} className="rounded-xl border border-line px-3 py-2.5 font-normal disabled:opacity-60">
              {categories.length === 0 ? <option value="">Belum ada kategori</option> : null}
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
            Bobot benar
            <input name="defaultWeight" type="number" min="0.01" step="0.01" defaultValue={initial?.defaultWeight ?? 1} className="rounded-xl border border-line px-3 py-2.5 font-normal" />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
            Bobot salah
            <input name="defaultWrongWeight" type="number" step="0.01" defaultValue={initial ? -Number(initial.defaultWrongWeight) : -1} className="rounded-xl border border-line px-3 py-2.5 font-normal" />
          </label>
          <p className="text-xs font-normal text-ink-muted sm:col-span-2">Bobot salah memakai nilai negatif (default −1). Soal kosong tidak dikurangi.</p>
        </div>

        <div className="mt-4">
          <p className="mb-2 text-sm font-semibold text-ink">Jenis soal</p>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: "MULTIPLE_CHOICE" as const, label: "Pilihan ganda", hint: "Dinilai otomatis" },
                { id: "ESSAY" as const, label: "Uraian", hint: "Dinilai petugas" },
                { id: "SHORT_ANSWER" as const, label: "Jawaban singkat", hint: "Satu kunci, huruf kecil" },
              ] as const
            ).map((item) => {
              const active = type === item.id;
              return (
                <button key={item.id} type="button" onClick={() => setType(item.id)} className={`rounded-xl border px-4 py-2.5 text-left transition ${active ? "border-brand bg-brand-soft text-brand" : "border-line bg-page/50 text-ink-muted hover:border-brand/40 hover:text-ink"}`}>
                  <span className="block text-sm font-semibold">{item.label}</span>
                  <span className={`block text-xs ${active ? "text-brand/80" : "text-ink-muted"}`}>{item.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        <label className="mt-4 flex items-center gap-2.5 rounded-xl bg-page/80 px-3 py-3 text-sm text-ink">
          <input name="isActive" type="checkbox" defaultChecked={initial?.isActive ?? true} className="size-4 accent-[var(--color-brand)]" />
          Soal aktif dan bisa dipakai di paket ujian
        </label>
      </section>

      <section className="rounded-xl border border-line/80 bg-paper p-5 shadow-sm sm:p-6">
        <div className="mb-4">
          <h2 className="text-base font-semibold tracking-tight text-ink">Isi soal</h2>
          <p className="mt-0.5 text-sm text-ink-muted">Mendukung format teks, tabel, dan gambar.</p>
        </div>
        <SummernoteEditor value={bodyHtml} onChange={setBodyHtml} placeholder="Tulis soal di sini…" height={220} />
      </section>

      {type === "MULTIPLE_CHOICE" ? (
        <section className="rounded-xl border border-line/80 bg-paper p-5 shadow-sm sm:p-6">
          <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-base font-semibold tracking-tight text-ink">Opsi jawaban</h2>
              <p className="mt-0.5 text-sm text-ink-muted">Tandai satu opsi sebagai kunci. Wajib isi minimal 4 dari 5 opsi (A–E).</p>
            </div>
            {options.length < 5 ? (
              <button type="button" className="inline-flex items-center justify-center rounded-xl border border-line px-3 py-2 text-sm font-semibold text-brand transition hover:border-brand hover:bg-brand-soft" onClick={() => setOptions([...options, { label: String.fromCharCode(65 + options.length), body: "", isCorrect: false }])}>
                + Tambah opsi
              </button>
            ) : null}
          </div>
          <div className="flex flex-col gap-3">
            {options.map((option, index) => (
              <div key={`${option.label}-${index}`} className={`rounded-xl border p-4 transition ${option.isCorrect ? "border-brand/35 bg-brand-soft/30" : "border-line/80 bg-paper"}`}>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <input
                    aria-label={`Label opsi ${index + 1}`}
                    value={option.label}
                    onChange={(event) => {
                      const next = [...options];
                      next[index] = { ...option, label: event.target.value };
                      setOptions(next);
                    }}
                    className="w-16 rounded-lg border border-line px-2 py-2 text-center text-sm font-semibold"
                  />
                  <label className="inline-flex items-center gap-2 rounded-lg bg-paper px-2.5 py-1.5 text-sm font-semibold text-ink">
                    <input type="radio" name="kunci" checked={option.isCorrect} className="accent-[var(--color-brand)]" onChange={() => setOptions(options.map((item, itemIndex) => ({ ...item, isCorrect: itemIndex === index })))} />
                    Kunci
                  </label>
                  {index >= 4 ? <span className="ml-auto text-xs font-normal text-ink-muted">Opsional</span> : <span className="ml-auto text-xs font-normal text-ink-muted">Wajib</span>}
                  {options.length > 4 ? (
                    <button type="button" className="text-sm font-semibold text-alert hover:underline" onClick={() => setOptions(options.filter((_, itemIndex) => itemIndex !== index))}>
                      Hapus
                    </button>
                  ) : null}
                </div>
                <SummernoteEditor
                  value={option.body}
                  placeholder={index >= 4 ? `Jawaban ${option.label} (opsional)…` : `Tulis jawaban ${option.label}…`}
                  height={110}
                  onChange={(html) => {
                    const next = [...options];
                    next[index] = { ...option, body: html };
                    setOptions(next);
                  }}
                />
              </div>
            ))}
          </div>
        </section>
      ) : type === "SHORT_ANSWER" ? (
        <section className="rounded-xl border border-line/80 bg-paper p-5 shadow-sm sm:p-6">
          <div className="mb-4">
            <h2 className="text-base font-semibold tracking-tight text-ink">Kunci jawaban singkat</h2>
            <p className="mt-0.5 text-sm text-ink-muted">Hanya satu kunci. Jawaban peserta dicocokkan setelah keduanya diubah ke huruf kecil.</p>
          </div>
          <div>
            <label className="mb-2 block text-sm font-semibold text-ink">Kunci jawaban</label>
            <input type="text" maxLength={500} value={shortAnswerKey} onChange={(e) => setShortAnswerKey(e.target.value)} placeholder="Contoh: jakarta" className="w-full rounded-xl border border-line px-3 py-2.5 font-normal" />
            <p className="mt-1 text-xs text-ink-muted">Jakarta, JAKARTA, dan jakarta dianggap sama. Spasi di awal dan akhir diabaikan.</p>
          </div>
        </section>
      ) : (
        <section className="rounded-xl border border-line/80 bg-paper p-5 shadow-sm sm:p-6">
          <div className="mb-4">
            <h2 className="text-base font-semibold tracking-tight text-ink">Pedoman penilaian</h2>
            <p className="mt-0.5 text-sm text-ink-muted">Dipakai petugas saat menilai jawaban uraian.</p>
          </div>
          <div className="grid gap-5">
            <div>
              <span className="mb-2 block text-sm font-semibold text-ink">Pedoman jawaban</span>
              <SummernoteEditor value={answerKeyHtml} onChange={setAnswerKeyHtml} placeholder="Tulis pedoman jawaban…" height={150} />
            </div>
            <div>
              <span className="mb-2 block text-sm font-semibold text-ink">Rubrik skor</span>
              <SummernoteEditor value={rubricHtml} onChange={setRubricHtml} placeholder="Tulis rubrik penilaian…" height={150} />
            </div>
          </div>
        </section>
      )}

      <div className="sticky bottom-3 z-10 rounded-xl border border-line/80 bg-paper/95 p-4 shadow-sm backdrop-blur supports-[backdrop-filter]:bg-paper/85">
        <ErrorText error={error} />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Link href="/admin/soal" className="text-sm font-semibold text-ink-muted transition hover:text-brand">
            Batal ke daftar soal
          </Link>
          <button type="submit" disabled={pending || categories.length === 0} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-brand px-5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-60">
            <FontAwesomeIcon icon={Icon.FloppyDisk} className="size-4 mr-2" />
            {pending ? "Menyimpan…" : editing ? "Simpan perubahan" : "Simpan soal"}
          </button>
        </div>
      </div>
    </form>
  );
}

export function ImportForm() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const file = (event.currentTarget.elements.namedItem("file") as HTMLInputElement).files?.[0];
        if (!file) return;
        setPending(true);
        setError(null);

        const reader = new FileReader();
        reader.onload = (e) => {
          const data = e.target?.result as string;
          api<{ token: string }>("/api/admin/impor", { body: { data } })
            .then((result) => {
              window.location.href = `/admin/soal/impor/${result.token}`;
            })
            .catch((cause: unknown) => {
              setError(cause instanceof Error ? cause.message : "Impor gagal.");
              setPending(false);
            });
        };
        reader.onerror = () => {
          setError("Gagal membaca berkas.");
          setPending(false);
        };

        if (file.name.endsWith(".xlsx") || file.name.endsWith(".xls")) {
          reader.readAsBinaryString(file);
        } else {
          reader.readAsText(file);
        }
      }}>
      <p className="rounded-xl bg-page/80 px-3 py-2.5 text-xs leading-relaxed text-ink-muted">
        Kolom Excel/CSV: <span className="font-digits text-ink">paket, kategori, jenis, teks, bobot, bobot_salah, opsi_a–e, kunci, kunci_jawaban_singkat, pedoman, rubrik, ada_gambar</span>. Kolom <span className="font-digits text-ink">paket</span> menambahkan soal ke paket (dibuat otomatis bila belum ada). Jenis diisi <span className="font-semibold text-ink">pg</span>, <span className="font-semibold text-ink">uraian</span>, atau <span className="font-semibold text-ink">jawaban singkat</span>. PG wajib isi minimal 4 opsi. Jawaban singkat wajib satu kunci di kolom <span className="font-digits text-ink">kunci_jawaban_singkat</span>. Kolom <span className="font-digits text-ink">ada_gambar</span> diisi 1/true jika soal memiliki gambar. Berkas dicek dulu di halaman pratinjau. Hanya soal valid yang dicentang yang disimpan.
      </p>
      <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
        Berkas Excel atau CSV
        <input name="file" type="file" accept=".xlsx,.xls,.csv,text/csv" required className="rounded-xl border border-dashed border-line-strong/70 bg-page/40 px-3 py-3 font-normal file:mr-3 file:rounded-lg file:border-0 file:bg-brand-soft file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-brand" />
      </label>
      <ErrorText error={error} />
      <button type="submit" disabled={pending} className="inline-flex min-h-11 w-fit items-center justify-center rounded-xl border border-line bg-paper px-5 text-sm font-semibold text-ink transition hover:border-brand hover:text-brand disabled:opacity-60">
        <FontAwesomeIcon icon={Icon.FileExcel} className="size-4 mr-2" />
        {pending ? "Memeriksa berkas…" : "Periksa berkas"}
      </button>
    </form>
  );
}

type PackageOption = { id: number; name: string; itemCount: number };
type CompetitionOption = { id: number; name: string; tingkat: string; jenjangGroups: ("SD" | "SMP" | "SMA" | "SMK")[] };

type JQuerySelect2 = JQuery & {
  select2: (opts?: object | string) => JQuery;
};

function bindSelect2(jq: JQueryStatic, factory: unknown): void {
  if (typeof (jq.fn as { select2?: unknown }).select2 === "function") return;
  if (typeof factory === "function") {
    (factory as (root: Window, jQuery: JQueryStatic) => void)(window, jq);
  }
}

export function ExamForm({
  packages,
  competitions,
  competitionsError,
  examId,
  initialData,
}: {
  packages: PackageOption[];
  competitions: CompetitionOption[];
  competitionsError?: string | null;
  examId?: number;
  initialData?: {
    competitionId: number;
    name?: string;
    competitionLevel: string;
    attendanceOpensAt: string;
    startsAt: string;
    endsAt: string;
    durationMinutes: number;
    lateEntryMinutes: number | null;
    scheduleMode: ScheduleMode;
    shuffleQuestions: boolean;
    shuffleOptions: boolean;
    calculatorMode: "TIDAK" | "DASAR" | "SCIENTIFIC";
    requireSeb: boolean;
    status: string;
    packages: Record<string, number>;
  };
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [competitionId, setCompetitionId] = useState<number | "">(initialData?.competitionId ?? "");
  const [competitionLevel] = useState<string>(initialData?.competitionLevel ?? "KABUPATEN");
  const [openAt, setOpenAt] = useState(initialData?.attendanceOpensAt ?? "");
  const [startAt, setStartAt] = useState(initialData?.startsAt ?? "");
  const [endAt, setEndAt] = useState(initialData?.endsAt ?? "");
  const [duration, setDuration] = useState(String(initialData?.durationMinutes ?? 60));
  const [lateEntry, setLateEntry] = useState(initialData ? (initialData.lateEntryMinutes == null ? "" : String(initialData.lateEntryMinutes)) : "");
  const [lateEntryEnabled, setLateEntryEnabled] = useState(initialData?.lateEntryMinutes != null);
  const [scheduleMode, setScheduleMode] = useState<ScheduleMode>(initialData?.scheduleMode ?? "OTOMATIS");
  const [isSimulation, setIsSimulation] = useState(initialData?.name?.startsWith("[SIMULASI]") ?? false);
  const formRef = useRef<HTMLFormElement>(null);
  const selected = competitions.find((row) => row.id === competitionId);
  const groups = useMemo(() => (selected?.jenjangGroups?.length ? selected.jenjangGroups : []), [selected]);
  const isEdit = Boolean(examId);

  // Auto-calculate endAt based on startAt + duration
  useEffect(() => {
    if (startAt && duration) {
      const startDate = new Date(startAt);
      const durationMinutes = parseInt(duration, 10);
      if (!isNaN(startDate.getTime()) && !isNaN(durationMinutes)) {
        const endDate = new Date(startDate.getTime() + durationMinutes * 60 * 1000);
        // Format to datetime-local (YYYY-MM-DDTHH:mm)
        const formatted = new Date(endDate.getTime() - (endDate.getTimezoneOffset() * 60 * 1000))
          .toISOString()
          .slice(0, 16);
        setEndAt(formatted);
      }
    }
  }, [startAt, duration]);

  useEffect(() => {
    let cancelled = false;
    const cleanups: Array<() => void> = [];

    void (async () => {
      const jqueryMod = await import("jquery");
      const $ = patchJqueryCompat((jqueryMod.default ?? jqueryMod) as unknown as JQueryStatic);
      const win = window as Window & { jQuery?: JQueryStatic; $?: JQueryStatic };
      win.jQuery = $;
      win.$ = $;

      // @ts-expect-error select2 full build belum punya deklarasi modul
      const select2Mod = await import("select2/dist/js/select2.full.min.js");
      bindSelect2($, (select2Mod as { default?: unknown }).default ?? select2Mod);

      if (typeof ($.fn as { select2?: unknown }).select2 !== "function") {
        const fallback = await import("select2");
        bindSelect2($, (fallback as { default?: unknown }).default ?? fallback);
      }

      if (cancelled || !formRef.current) return;
      if (typeof ($.fn as { select2?: unknown }).select2 !== "function") {
        console.error("Select2 gagal terpasang ke jQuery.");
        return;
      }

      const selects = formRef.current.querySelectorAll<HTMLSelectElement>("select.js-select2");
      selects.forEach((el) => {
        const $el = $(el) as unknown as JQuerySelect2;
        if ($el.data("select2")) return;
        // Hide original select to prevent duplicate dropdowns
        el.style.display = "none";
        $el.select2({
          width: "100%",
          allowClear: true,
          placeholder: el.dataset.placeholder || "Pilih…",
          language: {
            noResults: () => "Tidak ada hasil",
            searching: () => "Mencari…",
          },
          dropdownParent: $(el).parent(),
        });

        // Handle select2 change event
        $el.on("change", function () {
          if (el.name === "competitionId") {
            const value = (this as HTMLSelectElement).value;
            setCompetitionId(value ? Number(value) : "");
          }
        });

        cleanups.push(() => {
          try {
            if ($el.data("select2")) {
              $el.off("change");
              $el.select2("destroy");
            }
          } catch {
            /* sudah di-unmount */
          }
        });
      });
    })();

    return () => {
      cancelled = true;
      for (const cleanup of cleanups) cleanup();
    };
    // Select paket per jenjang baru muncul setelah lomba dipilih (groups berubah),
    // jadi init select2 harus diulang setiap groups berubah.
  }, [groups]);

  // Update select2 value when competitionId changes
  useEffect(() => {
    if (!formRef.current) return;
    const select = formRef.current.querySelector<HTMLSelectElement>('select[name="competitionId"]');
    if (!select) return;

    // Need to wait for select2 to be initialized
    const interval = setInterval(() => {
      const $ = (window as any).$;
      if (!$ || !$(select).data("select2")) return;

      const $select = $(select) as JQuerySelect2;
      const currentValue = $select.val();
      const newValue = competitionId === "" ? "" : String(competitionId);

      if (currentValue !== newValue) {
        $select.val(newValue).trigger("change");
      }

      clearInterval(interval);
    }, 100);

    return () => clearInterval(interval);
  }, [competitionId]);

  // Extra: ensure select2 value is set after initialization in edit mode
  useEffect(() => {
    if (!isEdit || !initialData?.competitionId || !formRef.current) return;

    const timeout = setTimeout(() => {
      if (!formRef.current) return;
      const select = formRef.current.querySelector<HTMLSelectElement>('select[name="competitionId"]');
      if (!select) return;

      const $ = (window as any).$;
      if (!$ || !$(select).data("select2")) return;

      const $select = $(select) as JQuerySelect2;
      const currentValue = $select.val();
      const newValue = String(initialData.competitionId);

      if (currentValue !== newValue) {
        $select.val(newValue).trigger("change");
      }
    }, 500);

    return () => clearTimeout(timeout);
  }, [isEdit, initialData?.competitionId]);

  // Pre-select packages when editing
  useEffect(() => {
    if (!isEdit || !formRef.current || !initialData?.packages) return;

    const interval = setInterval(() => {
      const $ = (window as any).$;
      if (!$ || !formRef.current) return;

      let allSet = true;
      for (const [group, packageId] of Object.entries(initialData.packages)) {
        const select = formRef.current.querySelector<HTMLSelectElement>(`select[name="package_${group}"]`);
        if (!select || !$(select).data("select2")) {
          allSet = false;
          continue;
        }

        const $select = $(select) as JQuerySelect2;
        const currentValue = $select.val();
        const newValue = String(packageId);

        if (currentValue !== newValue) {
          $select.val(newValue).trigger("change");
        }
      }

      if (allSet) {
        clearInterval(interval);
      }
    }, 100);

    return () => clearInterval(interval);
  }, [isEdit, initialData?.packages]);

  return (
    <form
      ref={formRef}
      className="grid gap-5 rounded-xl border border-line/80 bg-paper p-5 shadow-sm sm:p-6"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const compId = Number(form.get("competitionId"));
        if (!compId && !isEdit) {
          setError("Pilih lomba dari daftar.");
          return;
        }
        if (groups.length === 0 && !isEdit) {
          setError("Lomba yang dipilih tidak memiliki jenjang.");
          return;
        }
        const packageMap: Record<string, number> = {};
        for (const group of groups) {
          const packageId = Number(form.get(`package_${group}`));
          if (!packageId) {
            setError(`Pilih paket soal untuk jenjang ${group}.`);
            return;
          }
          packageMap[group] = packageId;
        }
        setPending(true);
        setError(null);
        const selectedCompetition = competitions.find((c) => c.id === compId);
        const competitionName = selectedCompetition?.name ?? "";
        const wasSimulation = initialData?.name?.startsWith("[SIMULASI]") ?? false;
        let finalName: string;

        if (isEdit) {
          // Edit mode: nama diambil dari lomba yang dipilih saat ini
          finalName = isSimulation ? `[SIMULASI] ${competitionName}` : competitionName;
        } else {
          // Create mode
          finalName = isSimulation ? `[SIMULASI] ${competitionName}` : competitionName;
        }

        const payload = {
          id: examId,
          competitionId: compId,
          name: finalName,
          competitionLevel: form.get("competitionLevel"),
          attendanceOpensAt: form.get("attendanceOpensAt"),
          startsAt: form.get("startsAt"),
          endsAt: form.get("endsAt"),
          durationMinutes: Number(form.get("durationMinutes")),
          lateEntryMinutes: String(form.get("lateEntryMinutes") ?? "").trim() === "" ? null : Number(form.get("lateEntryMinutes")),
          scheduleMode: form.get("scheduleMode"),
          shuffleQuestions: form.get("shuffleQuestions") === "on",
          shuffleOptions: form.get("shuffleOptions") === "on",
          calculatorMode: form.get("calculatorMode"),
          requireSeb: form.get("requireSeb") === "true",
          status: form.get("status"),
          packages: packageMap,
        };
        void api<{ id: number }>("/api/admin/ujian", {
          body: payload,
        })
          .then((result) => {
            window.location.href = `/admin/ujian/${result.id}`;
          })
          .catch((cause: unknown) => {
            setError(cause instanceof Error ? cause.message : "Gagal menyimpan ujian.");
            setPending(false);
          });
      }}>
      {competitionsError ? <p className="rounded-xl border border-dashed border-alert/40 bg-mark px-4 py-3 text-sm text-alert">{competitionsError}</p> : null}

      <div className="flex flex-col gap-1.5">
        <label htmlFor="exam-competition" className="text-sm font-semibold text-ink">
          Lomba (OMBN)
        </label>
        <p className="text-xs text-ink-muted">Nama ujian diambil dari nama lomba. Satu lomba boleh punya beberapa ujian.</p>
        <select id="exam-competition" name="competitionId" required defaultValue={competitionId === "" ? "" : String(competitionId)} className="js-select2 rounded-xl border border-line px-3 py-2.5 text-sm font-normal" data-placeholder="Pilih lomba…">
          <option value="" disabled>
            Pilih lomba…
          </option>
          {competitions.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name} ({row.tingkat})
            </option>
          ))}
        </select>
      </div>

      <label className="flex items-center gap-2.5 rounded-xl bg-page/80 px-3 py-3 text-sm text-ink">
        <input type="checkbox" checked={isSimulation} onChange={(e) => setIsSimulation(e.target.checked)} className="size-4 accent-[var(--color-brand)]" />
        Simulasi (tambahkan "[SIMULASI]" di depan nama lomba)
      </label>

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-ink">Tingkat Lomba</span>
          <p className="text-xs text-ink-muted">Tingkat lomba untuk pengelompokan dan pelaporan.</p>
          <div className="flex flex-row gap-2">
            {(
              [
                ["KABUPATEN", "Kabupaten"],
                ["PROVINSI", "Provinsi"],
                ["NASIONAL", "Nasional"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex items-center gap-2.5 text-sm text-ink">
                <input type="radio" name="competitionLevel" value={value} defaultChecked={competitionLevel === value} required className="size-4 accent-[var(--color-brand)]" />
                <span className="font-semibold">{label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5 text-sm font-semibold text-ink sm:col-span-2">
            <span>Mode jadwal</span>
            <div className="flex flex-col flex-wrap gap-x-5 gap-y-2">
              <label className="flex items-center gap-2.5 font-normal">
                <input type="radio" name="scheduleMode" value="OTOMATIS" checked={scheduleMode === "OTOMATIS"} onChange={() => setScheduleMode("OTOMATIS")} required className="size-4 accent-[var(--color-brand)]" />
                <span>
                  <span className="font-semibold">Otomatis</span>
                  <span className="ml-2 text-xs font-normal text-ink-muted">buka dan tutup sesuai jam</span>
                </span>
              </label>
              <label className="flex items-center gap-2.5 font-normal">
                <input type="radio" name="scheduleMode" value="MANUAL" checked={scheduleMode === "MANUAL"} onChange={() => setScheduleMode("MANUAL")} className="size-4 accent-[var(--color-brand)]" />
                <span>
                  <span className="font-semibold">Manual</span>
                  <span className="ml-2 text-xs font-normal text-ink-muted">admin menekan Mulai, jam rencana tidak berubah</span>
                </span>
              </label>
            </div>
          </div>
        </div>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
          Absensi dibuka (WIB)
          <input name="attendanceOpensAt" type="datetime-local" required value={openAt} onChange={(event) => setOpenAt(event.target.value)} className="w-full rounded-xl border border-line px-3 py-2.5 font-normal" />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
          Durasi per peserta (menit)
          <input name="durationMinutes" type="number" min={1} required value={duration} onChange={(event) => setDuration(event.target.value)} className="rounded-xl border border-line px-3 py-2.5 font-normal" />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
          Jadwal mulai (WIB)
          <input name="startsAt" type="datetime-local" required value={startAt} onChange={(event) => setStartAt(event.target.value)} className="w-full rounded-xl border border-line px-3 py-2.5 font-normal" />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
          Jam selesai ujian (WIB)
          <input name="endsAt" type="datetime-local" required value={endAt} onChange={(event) => setEndAt(event.target.value)} className="w-full rounded-xl border border-line px-3 py-2.5 font-normal" />
          <span className="text-xs font-normal text-ink-muted">Otomatis dihitung dari jam mulai + durasi. Dapat diedit manual.</span>
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
          Batas terlambat (menit)
          <label className="flex items-center gap-2.5 rounded-xl bg-page/80 px-3 py-3 text-sm text-ink">
            <input type="checkbox" checked={lateEntryEnabled} onChange={(e) => {
              setLateEntryEnabled(e.target.checked);
              if (!e.target.checked) {
                setLateEntry("");
              } else if (lateEntry === "" || lateEntry === "0") {
                setLateEntry("15");
              }
            }} className="size-4 accent-[var(--color-brand)]" />
            Aktifkan batas terlambat
          </label>
          <input name="lateEntryMinutes" type="number" min={1} disabled={!lateEntryEnabled} value={lateEntry} onChange={(event) => setLateEntry(event.target.value)} placeholder={lateEntryEnabled ? "Minimal 1 menit" : "Centang di atas untuk mengisi"} className="rounded-xl border border-line px-3 py-2.5 font-normal disabled:opacity-60 disabled:bg-page/50" />
          <span className="text-xs font-normal text-ink-muted">{lateEntryEnabled ? "Minimal 1 menit. Peserta boleh masuk sampai jam selesai jika tidak dicentang." : "Centang di atas untuk mengatur batas terlambat."}</span>
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
          Status penerbitan
          <select name="status" defaultValue={initialData?.status ?? "DRAFT"} className="rounded-xl border border-line px-3 py-2.5 font-normal">
            <option value="DRAFT">Draf</option>
            <option value="PUBLISHED">Terbit</option>
            <option value="ARCHIVED">Arsip</option>
          </select>
        </label>
      </div>
      <SchedulePreview openAt={openAt} startAt={startAt} endAt={endAt} duration={duration} lateEntry={lateEntry} scheduleMode={scheduleMode} />

      {groups.length > 0 ? (
        <div className="grid gap-4 rounded-xl border border-line/80 bg-page/60 p-4">
          <p className="text-sm font-semibold text-ink">Paket soal per jenjang</p>
          {groups.map((group) => (
            <label key={group} className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
              {group}
              <select name={`package_${group}`} required defaultValue={initialData?.packages[group] ?? ""} className="js-select2" data-placeholder="Pilih paket…">
                <option value="" disabled>
                  Pilih paket…
                </option>
                {packages.map((pack) => (
                  <option key={pack.id} value={pack.id}>
                    {pack.name} ({pack.itemCount} soal)
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-line-strong/60 bg-page/40 px-4 py-6 text-center">
          <p className="text-sm font-semibold text-ink">Pilih lomba dulu</p>
          <p className="mt-1 text-xs text-ink-muted">Daftar jenjang dan paket soal akan muncul setelah lomba dipilih.</p>
        </div>
      )}

      <fieldset className="rounded-xl border border-line/80 bg-page/60 p-4">
        <legend className="px-1 text-sm font-semibold text-ink">Pengacakan</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-start gap-2.5 text-sm text-ink">
            <input type="checkbox" name="shuffleQuestions" defaultChecked={isEdit ? initialData?.shuffleQuestions : true} className="mt-0.5 size-4 accent-[var(--color-brand)]" />
            <span className="font-semibold">Acak urutan soal</span>
          </label>
          <label className="flex items-start gap-2.5 text-sm text-ink">
            <input type="checkbox" name="shuffleOptions" defaultChecked={isEdit ? initialData?.shuffleOptions : true} className="mt-0.5 size-4 accent-[var(--color-brand)]" />
            <span className="font-semibold">Acak urutan opsi</span>
          </label>
        </div>
      </fieldset>

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-semibold text-ink">Mode Kalkulator</label>
          <p className="text-xs text-ink-muted">Kalkulator yang tersedia untuk peserta saat mengerjakan ujian.</p>
          <div className="flex flex-col gap-2">
            <label className="flex items-start gap-2.5 text-sm text-ink">
              <input type="radio" name="calculatorMode" value="TIDAK" defaultChecked={isEdit ? initialData?.calculatorMode === "TIDAK" : true} className="mt-0.5 size-4 accent-[var(--color-brand)]" />
              <div>
                <span className="font-semibold">Tidak ada</span>
                <span className="ml-2 text-xs text-ink-muted">(default)</span>
              </div>
            </label>
            <label className="flex items-start gap-2.5 text-sm text-ink">
              <input type="radio" name="calculatorMode" value="DASAR" defaultChecked={isEdit ? initialData?.calculatorMode === "DASAR" : false} className="mt-0.5 size-4 accent-[var(--color-brand)]" />
              <div>
                <span className="font-semibold">Dasar</span>
                <span className="ml-2 text-xs text-ink-muted">angka, +, -, ×, ÷, %, √, x², 1/x</span>
              </div>
            </label>
            <label className="flex items-start gap-2.5 text-sm text-ink">
              <input type="radio" name="calculatorMode" value="SCIENTIFIC" defaultChecked={isEdit ? initialData?.calculatorMode === "SCIENTIFIC" : false} className="mt-0.5 size-4 accent-[var(--color-brand)]" />
              <div>
                <span className="font-semibold">Scientific</span>
                <span className="ml-2 text-xs text-ink-muted">semua dasar + trigonometri, logaritma, pangkat, faktorial, konstanta</span>
              </div>
            </label>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-semibold text-ink">Safe Exam Browser</label>
          <p className="text-xs text-ink-muted">Persyaratan penggunaan Safe Exam Browser untuk mengikuti ujian.</p>
          <div className="flex flex-col gap-2">
            <label className="flex items-start gap-2.5 text-sm text-ink">
              <input type="radio" name="requireSeb" value="true" defaultChecked={isEdit ? initialData?.requireSeb === true : true} className="mt-0.5 size-4 accent-[var(--color-brand)]" />
              <div>
                <span className="font-semibold">Wajib</span>
                <span className="ml-2 text-xs text-ink-muted">(default)</span>
              </div>
            </label>
            <label className="flex items-start gap-2.5 text-sm text-ink">
              <input type="radio" name="requireSeb" value="false" defaultChecked={isEdit ? initialData?.requireSeb === false : false} className="mt-0.5 size-4 accent-[var(--color-brand)]" />
              <div>
                <span className="font-semibold">Opsional</span>
                <span className="ml-2 text-xs text-ink-muted">peserta bisa menggunakan browser biasa</span>
              </div>
            </label>
          </div>
        </div>
      </div>

      <ErrorText error={error} />
      <button type="submit" disabled={pending || packages.length === 0 || (!competitionId && !isEdit) || (groups.length === 0 && !isEdit) || Boolean(competitionsError)} className="inline-flex min-h-11 w-fit items-center justify-center rounded-xl bg-brand px-5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-60">
        <FontAwesomeIcon icon={Icon.FloppyDisk} className="size-4 mr-2" />
        {pending ? "Menyimpan…" : isEdit ? "Simpan perubahan" : "Buat ujian"}
      </button>
    </form>
  );
}

type QuestionPick = {
  id: number;
  code: string;
  body: string;
  defaultWeight: string;
  defaultWrongWeight: string;
  type?: string;
  categoryName?: string;
  updatedAt: Date;
};

function SchedulePreview({ openAt, startAt, endAt, duration, lateEntry, scheduleMode }: { openAt: string; startAt: string; endAt: string; duration: string; lateEntry: string; scheduleMode: ScheduleMode }) {
  const view = useMemo(() => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(openAt) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startAt) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(endAt)) {
      return { error: "Lengkapi absensi, mulai, dan selesai untuk melihat pratinjau.", line: "" };
    }
    const attendanceOpensAt = parseJakartaDateTime(openAt);
    const startsAt = parseJakartaDateTime(startAt);
    const endsAt = parseJakartaDateTime(endAt);
    const durationMinutes = Number(duration);
    const lateEntryMinutes = lateEntry.trim() === "" ? null : Number(lateEntry);
    const error = scheduleError({ attendanceOpensAt, startsAt, endsAt, durationMinutes, lateEntryMinutes });
    if (error) return { error, line: "" };
    const masuk = entryDeadline({ scheduleMode, startsAt, endsAt, lateEntryMinutes, startedAt: null });
    const batasMasuk = scheduleMode === "MANUAL" ? (lateEntryMinutes == null ? "sampai jam selesai, dihitung setelah tombol Mulai" : `${lateEntryMinutes} menit setelah tombol Mulai, tidak melewati jam selesai`) : lateEntryMinutes == null ? "sampai jam selesai" : `${formatJakarta(masuk)} WIB`;
    const status = getExamStatus(
      {
        status: "PUBLISHED",
        scheduleMode,
        phase: "NOT_STARTED",
        attendanceOpensAt,
        startsAt,
        endsAt,
        durationMinutes,
        lateEntryMinutes,
        startedAt: null,
        endedAt: null,
      },
      new Date(),
    );
    return {
      error: "",
      line: `Jam tutup ${formatJakarta(endsAt)} WIB. Batas masuk ${batasMasuk}. Paling lambat selesai ${formatJakarta(endsAt)} WIB. Jika diterbitkan sekarang: ${SCHEDULE_STATUS_LABEL[status]}.`,
    };
  }, [duration, endAt, lateEntry, openAt, scheduleMode, startAt]);
  return <p className={`rounded-xl px-3 py-3 text-sm ${view.error ? "bg-mark text-alert" : "bg-page text-ink-muted"}`}>{view.error || view.line}</p>;
}

function pesanGalatJadwal(cause: unknown): string {
  const raw = cause instanceof Error ? cause.message.trim() : "";
  if (!raw) return "Gagal menyimpan.";
  const dikenal: Record<string, string> = {
    "Failed to fetch": "Server tidak dapat dihubungi. Periksa koneksi lalu coba lagi.",
    "NetworkError when attempting to fetch resource.": "Server tidak dapat dihubungi. Periksa koneksi lalu coba lagi.",
    "Load failed": "Server tidak dapat dihubungi. Periksa koneksi lalu coba lagi.",
    "Too small: expected string to have >=1 characters": "Isi jam mulai yang baru.",
    "Too small: expected string to have >=5 characters": "Alasan minimal 5 karakter.",
    "Too big: expected string to have <=500 characters": "Alasan maksimal 500 karakter.",
    "Too small: expected number to be >=1": "Tambahan waktu minimal 1 menit.",
    "Too big: expected number to be <=60": "Tambahan waktu maksimal 60 menit.",
    "Invalid input: expected int, received number": "Menit harus bilangan bulat.",
    "Invalid input: expected number, received string": "Menit harus berupa angka.",
    "Invalid discriminator value. Expected 'tunda' | 'tambah' | 'akhiri'": "Tindakan tidak dikenali.",
  };
  return dikenal[raw] ?? raw;
}

export function ExamControlButtons({ examId, publishStatus, scheduleStatus, scheduleMode, startsAtLocal }: { examId: number; publishStatus: string; scheduleStatus: ExamScheduleStatus; scheduleMode: ScheduleMode; startsAtLocal: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [nextStart, setNextStart] = useState(startsAtLocal);
  const [minutes, setMinutes] = useState(10);
  const published = publishStatus === "PUBLISHED";
  const canDelay = published && (scheduleStatus === "terjadwal" || scheduleStatus === "ruang_tunggu");
  const canStart = published && scheduleMode === "MANUAL" && canDelay;
  const canAdd = published && scheduleStatus === "berlangsung";
  const canEnd = published && (scheduleStatus === "berlangsung" || scheduleStatus === "ruang_tunggu");

  function run(name: string, work: () => Promise<unknown>) {
    setPending(name);
    setError(null);
    void work()
      .then(() => window.location.reload())
      .catch((cause: unknown) => {
        setError(pesanGalatJadwal(cause));
        setPending(null);
      });
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
        <span>Status jadwal</span>
        <ExamScheduleBadge status={scheduleStatus} />
        <span>{scheduleMode === "MANUAL" ? "Mode manual, tombol Mulai tidak mengubah jam rencana." : "Mode otomatis, buka dan tutup mengikuti jam server."}</span>
      </p>
      <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
        Alasan override
        <input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Wajib untuk tunda, tambah waktu, dan akhiri" className="rounded-xl border border-line px-3 py-2.5 font-normal" />
      </label>
      <div className="flex flex-wrap gap-2">
        {scheduleMode === "MANUAL" ? (
          <button
            type="button"
            disabled={!canStart || pending !== null}
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-brand px-5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-50"
            onClick={() => {
              if (!window.confirm("Mulai ujian manual sekarang? Jam rencana tidak diubah.")) return;
              run("start", () => api(`/api/admin/exams/${examId}/start`, { body: {} }));
            }}>
            <FontAwesomeIcon icon={Icon.Play} className="size-4 mr-2" />
            {pending === "start" ? "Memulai…" : "Mulai manual"}
          </button>
        ) : null}
        <button type="button" disabled={pending !== null} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-paper px-5 text-sm font-semibold text-ink transition hover:border-brand disabled:opacity-50" onClick={() => run("sync", () => api(`/api/admin/exams/${examId}/sync-name`, { body: {} }))}>
          <FontAwesomeIcon icon={Icon.ArrowsRotate} className="size-4 mr-2" />
          {pending === "sync" ? "Menyinkron…" : "Sinkron ulang nama ujian"}
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-line/80 p-3">
          <p className="text-sm font-semibold text-ink">Tunda mulai</p>
          <input type="datetime-local" value={nextStart} onChange={(event) => setNextStart(event.target.value)} disabled={!canDelay} className="mt-2 w-full rounded-xl border border-line px-3 py-2 font-normal disabled:opacity-50" />
          <button type="button" disabled={!canDelay || pending !== null} className="mt-2 text-sm font-semibold text-brand disabled:opacity-50" onClick={() => run("tunda", () => api(`/api/admin/exams/${examId}/override`, { body: { action: "tunda", startsAt: nextStart, reason } }))}>
            {pending === "tunda" ? "Menunda…" : "Geser jadwal"}
          </button>
        </div>

        <div className="rounded-xl border border-line/80 p-3">
          <p className="text-sm font-semibold text-ink">Tambah waktu semua peserta</p>
          <input type="number" min={1} max={60} value={minutes} onChange={(event) => setMinutes(Number(event.target.value))} disabled={!canAdd} className="mt-2 w-28 rounded-xl border border-line px-3 py-2 font-normal disabled:opacity-50" />
          <button
            type="button"
            disabled={!canAdd || pending !== null}
            className="mt-2 block text-sm font-semibold text-brand disabled:opacity-50"
            onClick={() => {
              if (!window.confirm(`Tambah ${minutes} menit untuk semua peserta yang masih mengerjakan?`)) return;
              run("tambah", () => api(`/api/admin/exams/${examId}/override`, { body: { action: "tambah", minutes, reason } }));
            }}>
            {pending === "tambah" ? "Menambah…" : "Tambah waktu"}
          </button>
        </div>

        <button
          type="button"
          disabled={!canEnd || pending !== null}
          className="inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-red-500 px-5  text-sm font-semibold text-white disabled:opacity-50"
          onClick={() => {
            if (!window.confirm("Akhiri ujian lebih awal? Semua pengerjaan yang masih berjalan akan ditutup.")) return;
            run("akhiri", () => api(`/api/admin/exams/${examId}/override`, { body: { action: "akhiri", reason } }));
          }}>
          <FontAwesomeIcon icon={Icon.Stop} className="size-4 mr-2" />
          {pending === "akhiri" ? "Menutup…" : "Akhiri lebih awal"}
        </button>
      </div>
      <ErrorText error={error} />
    </div>
  );
}

export function QuestionPackageForm({
  questions,
  initial,
}: {
  questions: QuestionPick[];
  initial?: {
    id: number;
    name: string;
    description: string;
    isActive: boolean;
    questionIds: number[];
  };
}) {
  const [picked, setPicked] = useState<number[]>(initial?.questionIds ?? []);
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [typeFilter, setTypeFilter] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [showPlotting, setShowPlotting] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const deferred = query.trim().toLowerCase();

  // Get unique categories
  const categories = Array.from(new Set(questions.map((q) => q.categoryName).filter(Boolean))).sort();

  const editing = Boolean(initial?.id);

  // Get questions in the package
  const packageQuestions = useMemo(() => {
    if (!editing) return [];
    return questions.filter((q) => picked.includes(q.id));
  }, [editing, picked, questions]);

  const filtered = questions
    .filter((question) => {
      const matchesQuery = !deferred || [question.code, stripHtml(question.body), question.categoryName ?? "", question.type ?? ""].join(" ").toLowerCase().includes(deferred);

      const matchesCategory = !categoryFilter || question.categoryName === categoryFilter;

      const matchesType = !typeFilter || question.type === typeFilter;

      return matchesQuery && matchesCategory && matchesType;
    })
    .sort((a, b) => {
      // Sort by updatedAt descending (most recent first)
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });

  const allSelected = filtered.length > 0 && filtered.every((q) => picked.includes(q.id));
  const someSelected = filtered.some((q) => picked.includes(q.id));

  // Initialize Select2 (only for non-editing mode)
  useEffect(() => {
    if (editing) return;
    let cancelled = false;
    const cleanups: Array<() => void> = [];

    void (async () => {
      const jqueryMod = await import("jquery");
      const $ = patchJqueryCompat((jqueryMod.default ?? jqueryMod) as unknown as JQueryStatic);
      const win = window as Window & { jQuery?: JQueryStatic; $?: JQueryStatic };
      win.jQuery = $;
      win.$ = $;

      // @ts-expect-error select2 full build belum punya deklarasi modul
      const select2Mod = await import("select2/dist/js/select2.full.min.js");
      bindSelect2($, (select2Mod as { default?: unknown }).default ?? select2Mod);

      if (typeof ($.fn as { select2?: unknown }).select2 !== "function") {
        const fallback = await import("select2");
        bindSelect2($, (fallback as { default?: unknown }).default ?? fallback);
      }

      if (cancelled || !formRef.current) return;
      if (typeof ($.fn as { select2?: unknown }).select2 !== "function") {
        console.error("Select2 gagal terpasang ke jQuery.");
        return;
      }

      const selects = formRef.current.querySelectorAll<HTMLSelectElement>("select.js-select2");
      selects.forEach((el) => {
        const $el = $(el) as unknown as JQuerySelect2;
        $el.select2({
          width: "100%",
          allowClear: true,
          placeholder: el.dataset.placeholder || "Pilih…",
          language: {
            noResults: () => "Tidak ada hasil",
            searching: () => "Mencari…",
          },
        });

        // Sync Select2 changes with React state
        $el.on("change", function () {
          const value = $(this).val() as string;
          if (el.name === "categoryFilter") {
            setCategoryFilter(value);
          } else if (el.name === "typeFilter") {
            setTypeFilter(value);
          }
        });

        cleanups.push(() => {
          try {
            if ($el.data("select2")) $el.select2("destroy");
          } catch {
            /* sudah di-unmount */
          }
        });
      });
    })();

    return () => {
      cancelled = true;
      for (const cleanup of cleanups) cleanup();
    };
  }, [editing]);

  // Update Select2 when filter values change from React state (only for non-editing mode)
  useEffect(() => {
    if (editing || !formRef.current) return;
    void (async () => {
      const jqueryMod = await import("jquery");
      const $ = patchJqueryCompat((jqueryMod.default ?? jqueryMod) as unknown as JQueryStatic);
      const categorySelect = formRef.current?.querySelector<HTMLSelectElement>('select[name="categoryFilter"]');
      const typeSelect = formRef.current?.querySelector<HTMLSelectElement>('select[name="typeFilter"]');
      if (categorySelect) {
        const $el = $(categorySelect) as unknown as JQuerySelect2;
        if ($el.data("select2")) {
          $el.val(categoryFilter).trigger("change");
        }
      }
      if (typeSelect) {
        const $el = $(typeSelect) as unknown as JQuerySelect2;
        if ($el.data("select2")) {
          $el.val(typeFilter).trigger("change");
        }
      }
    })();
  }, [categoryFilter, typeFilter, editing]);

  // Initialize Select2 (for non-editing mode or editing mode with plotting view)
  useEffect(() => {
    if (editing && !showPlotting) return;
    let cancelled = false;
    const cleanups: Array<() => void> = [];

    void (async () => {
      const jqueryMod = await import("jquery");
      const $ = patchJqueryCompat((jqueryMod.default ?? jqueryMod) as unknown as JQueryStatic);
      const win = window as Window & { jQuery?: JQueryStatic; $?: JQueryStatic };
      win.jQuery = $;
      win.$ = $;

      // @ts-expect-error select2 full build belum punya deklarasi modul
      const select2Mod = await import("select2/dist/js/select2.full.min.js");
      bindSelect2($, (select2Mod as { default?: unknown }).default ?? select2Mod);

      if (typeof ($.fn as { select2?: unknown }).select2 !== "function") {
        const fallback = await import("select2");
        bindSelect2($, (fallback as { default?: unknown }).default ?? fallback);
      }

      if (cancelled || !formRef.current) return;
      if (typeof ($.fn as { select2?: unknown }).select2 !== "function") {
        console.error("Select2 gagal terpasang ke jQuery.");
        return;
      }

      const selects = formRef.current.querySelectorAll<HTMLSelectElement>("select.js-select2");
      selects.forEach((el) => {
        const $el = $(el) as unknown as JQuerySelect2;
        $el.select2({
          width: "100%",
          allowClear: true,
          placeholder: el.dataset.placeholder || "Pilih…",
          language: {
            noResults: () => "Tidak ada hasil",
            searching: () => "Mencari…",
          },
        });

        // Sync Select2 changes with React state
        $el.on("change", function () {
          const value = $(this).val() as string;
          if (el.name === "categoryFilter") {
            setCategoryFilter(value);
          } else if (el.name === "typeFilter") {
            setTypeFilter(value);
          }
        });

        cleanups.push(() => {
          try {
            if ($el.data("select2")) $el.select2("destroy");
          } catch {
            /* sudah di-unmount */
          }
        });
      });
    })();

    return () => {
      cancelled = true;
      for (const cleanup of cleanups) cleanup();
    };
  }, [editing, showPlotting]);

  // Update Select2 when filter values change from React state (for non-editing mode or editing mode with plotting view)
  useEffect(() => {
    if ((editing && !showPlotting) || !formRef.current) return;
    void (async () => {
      const jqueryMod = await import("jquery");
      const $ = patchJqueryCompat((jqueryMod.default ?? jqueryMod) as unknown as JQueryStatic);
      const categorySelect = formRef.current?.querySelector<HTMLSelectElement>('select[name="categoryFilter"]');
      const typeSelect = formRef.current?.querySelector<HTMLSelectElement>('select[name="typeFilter"]');
      if (categorySelect) {
        const $el = $(categorySelect) as unknown as JQuerySelect2;
        if ($el.data("select2")) {
          $el.val(categoryFilter).trigger("change");
        }
      }
      if (typeSelect) {
        const $el = $(typeSelect) as unknown as JQuerySelect2;
        if ($el.data("select2")) {
          $el.val(typeFilter).trigger("change");
        }
      }
    })();
  }, [categoryFilter, typeFilter, editing, showPlotting]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (picked.length < 1) {
      setError("Pilih minimal satu soal.");
      return;
    }
    const form = new FormData(event.currentTarget);
    const items = picked.map((questionId) => {
      const question = questions.find((item) => item.id === questionId);
      return {
        questionId,
        weight: Number(question?.defaultWeight ?? 1),
        wrongWeight: Number(question?.defaultWrongWeight ?? 0),
      };
    });
    setPending(true);
    setError(null);
    void api<{ id: number }>("/api/admin/paket-soal", {
      body: {
        id: initial?.id,
        name: String(form.get("name") ?? ""),
        description: String(form.get("description") ?? "") || null,
        isActive: form.get("isActive") === "on",
        items,
      },
    })
      .then(() => {
        window.location.href = "/admin/paket";
      })
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : "Gagal menyimpan paket.");
        setPending(false);
      });
  };

  const handleIdentitySubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    void api<{ id: number }>("/api/admin/paket-soal", {
      body: {
        id: initial?.id,
        name: String(form.get("name") ?? ""),
        description: String(form.get("description") ?? "") || null,
        isActive: form.get("isActive") === "on",
        items: picked.map((questionId) => {
          const question = questions.find((item) => item.id === questionId);
          return {
            questionId,
            weight: Number(question?.defaultWeight ?? 1),
            wrongWeight: Number(question?.defaultWrongWeight ?? 0),
          };
        }),
      },
    })
      .then(() => {
        window.location.href = "/admin/paket";
      })
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : "Gagal menyimpan paket.");
        setPending(false);
      });
  };

  return (
    <div className="flex flex-col gap-5">
      <form ref={formRef} className="flex flex-col gap-5" onSubmit={editing ? handleIdentitySubmit : handleSubmit}>
        <section className="rounded-xl border border-line/80 bg-paper p-5 shadow-sm sm:p-6">
          <div className="mb-4">
            <h2 className="text-base font-semibold tracking-tight text-ink">Identitas paket</h2>
            <p className="mt-0.5 text-sm text-ink-muted">Nama paket dipakai saat memilih di form ujian.</p>
          </div>
          <div className="grid gap-4">
            <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
              Nama paket
              <input name="name" required defaultValue={initial?.name} placeholder="Mis. Paket Matematika Kelas 9" className="rounded-xl border border-line px-3 py-2.5 font-normal" />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
              Deskripsi <span className="font-normal text-ink-muted">(opsional)</span>
              <input name="description" defaultValue={initial?.description} maxLength={500} className="rounded-xl border border-line px-3 py-2.5 font-normal" />
            </label>
            <label className="flex items-center gap-2.5 rounded-xl bg-page/80 px-3 py-3 text-sm text-ink">
              <input name="isActive" type="checkbox" defaultChecked={initial?.isActive ?? true} className="size-4 accent-[var(--color-brand)]" />
              Paket aktif dan bisa dipilih di ujian
            </label>
          </div>
        </section>

        <section className="rounded-xl border border-line/80 bg-paper shadow-sm">
          {editing ? (
            <>
              <div className="flex flex-col gap-3 px-4 pt-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <div>
                  <h2 className="text-base font-semibold tracking-tight text-ink">{showPlotting ? "Plotting soal ke paket" : "Soal dalam paket ini"}</h2>
                  <p className="mt-0.5 text-sm text-ink-muted">
                    {showPlotting ? (
                      <>
                        <span className="font-digits font-semibold text-ink tabular-nums">{picked.length}</span> soal dipilih
                      </>
                    ) : (
                      <>
                        <span className="font-digits font-semibold text-ink tabular-nums">{packageQuestions.length}</span> soal
                      </>
                    )}
                  </p>
                </div>
                <button type="button" onClick={() => setShowPlotting(!showPlotting)} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-line bg-page px-4 text-sm font-semibold text-ink shadow-sm transition hover:border-brand hover:text-brand">
                  <FontAwesomeIcon icon={showPlotting ? Icon.List : Icon.Plus} className="w-4 h-4" />
                  {showPlotting ? "Lihat daftar" : "Plotting soal"}
                </button>
              </div>

              {showPlotting ? (
                <>
                  <div className="flex flex-row gap-2 py-4 px-4 sm:px-5">
                    <select name="categoryFilter" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} className="js-select2 rounded-lg border border-line bg-page/60 px-2.5 py-1.5 text-xs font-medium text-ink" data-placeholder="Semua kategori">
                      <option value="" />
                      {categories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                    <select name="typeFilter" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} className="js-select2 rounded-lg border border-line bg-page/60 px-2.5 py-1.5 text-xs font-medium text-ink" data-placeholder="Semua jenis">
                      <option value="" />
                      <option value="MULTIPLE_CHOICE">Pilihan ganda</option>
                      <option value="SHORT_ANSWER">Jawaban singkat</option>
                      <option value="ESSAY">Uraian</option>
                    </select>
                    {(categoryFilter || typeFilter) && (
                      <button
                        type="button"
                        onClick={() => {
                          setCategoryFilter("");
                          setTypeFilter("");
                        }}
                        className="rounded-lg border border-line px-2.5 py-1.5 text-sm font-medium text-ink hover:border-brand hover:text-brand">
                        Reset filter
                      </button>
                    )}
                  </div>

                  {questions.length === 0 ? (
                    <div className="mx-4 mb-4 rounded-xl border border-dashed border-line-strong/60 px-4 py-8 text-center sm:mx-5">
                      <p className="text-sm font-semibold text-ink">Bank soal masih kosong</p>
                      <Link href="/admin/soal/baru" className="mt-3 inline-flex text-sm font-semibold text-brand hover:underline">
                        Tambah soal
                      </Link>
                    </div>
                  ) : filtered.length === 0 ? (
                    <div className="mx-4 mb-4 rounded-xl bg-page/80 px-4 py-6 text-center text-sm text-ink-muted sm:mx-5">Tidak ada soal yang cocok.</div>
                  ) : (
                    <DataTable
                      headers={["", "Kategori", "Jenis", "Soal", "Bobot", "Aksi"]}
                      rows={filtered.map((question) => {
                        const checked = picked.includes(question.id);
                        return [
                          <input
                            key="check"
                            type="checkbox"
                            checked={checked}
                            className="size-4 accent-[var(--color-brand)]"
                            onChange={(event) => {
                              setPicked(event.target.checked ? [...picked, question.id] : picked.filter((id) => id !== question.id));
                            }}
                          />,
                          <span key="cat" className="text-ink-muted">
                            {question.categoryName || "—"}
                          </span>,
                          question.type === "ESSAY" ? (
                            <span key="type" className="inline-flex rounded-md bg-mark px-2 py-1 text-xs font-semibold text-mark-ink">
                              Uraian
                            </span>
                          ) : question.type === "SHORT_ANSWER" ? (
                            <span key="type" className="inline-flex rounded-md border border-line bg-page px-2 py-1 text-xs font-semibold text-ink">
                              Jawaban singkat
                            </span>
                          ) : (
                            <span key="type" className="inline-flex rounded-md bg-brand-soft px-2 py-1 text-xs font-semibold text-brand" title={question.code}>
                              Pilihan ganda
                            </span>
                          ),
                          <span key="body" className="font-semibold text-ink">
                            {previewQuestionText(question.body, 50)}
                          </span>,
                          <span key="weight" className="text-xs text-ink-muted">
                            {[`benar ${question.defaultWeight}`, Number(question.defaultWrongWeight) > 0 ? `salah −${question.defaultWrongWeight}` : null].filter(Boolean).join(" · ")}
                          </span>,
                          <Link key="action" href={`/admin/soal/${question.id}`} className="inline-flex items-center gap-1 text-sm font-semibold text-brand hover:underline">
                            <FontAwesomeIcon icon={Icon.Pencil} className="w-3 h-3" />
                            Edit
                          </Link>,
                        ];
                      })}
                      itemsPerPage={10}
                      searchPlaceholder="Cari soal..."
                    />
                  )}
                </>
              ) : (
                <>
                  {packageQuestions.length === 0 ? (
                    <div className="mx-4 mb-4 rounded-xl border border-dashed border-line-strong/60 px-4 py-8 text-center sm:mx-5">
                      <p className="text-sm font-semibold text-ink">Paket ini belum memiliki soal</p>
                    </div>
                  ) : (
                    <DataTable
                      headers={["Kategori", "Jenis", "Soal", "Bobot", "Aksi"]}
                      rows={packageQuestions.map((question) => [
                        <span key="cat" className="text-ink-muted">
                          {question.categoryName || "—"}
                        </span>,
                        question.type === "ESSAY" ? (
                          <span key="type" className="inline-flex rounded-md bg-mark px-2 py-1 text-xs font-semibold text-mark-ink">
                            Uraian
                          </span>
                        ) : question.type === "SHORT_ANSWER" ? (
                          <span key="type" className="inline-flex rounded-md border border-line bg-page px-2 py-1 text-xs font-semibold text-ink">
                            Jawaban singkat
                          </span>
                        ) : (
                          <span key="type" className="inline-flex rounded-md bg-brand-soft px-2 py-1 text-xs font-semibold text-brand" title={question.code}>
                            Pilihan ganda
                          </span>
                        ),
                        <span key="body" className="font-semibold text-ink">
                          {previewQuestionText(question.body, 50)}
                        </span>,
                        <span key="weight" className="text-xs text-ink-muted">
                          {[`benar ${question.defaultWeight}`, Number(question.defaultWrongWeight) > 0 ? `salah −${question.defaultWrongWeight}` : null].filter(Boolean).join(" · ")}
                        </span>,
                        <Link key="action" href={`/admin/soal/${question.id}`} className="inline-flex items-center gap-1 text-sm font-semibold text-brand hover:underline">
                          <FontAwesomeIcon icon={Icon.Pencil} className="w-3 h-3" />
                          Edit
                        </Link>,
                      ])}
                      itemsPerPage={10}
                      searchPlaceholder="Cari soal..."
                    />
                  )}
                </>
              )}
            </>
          ) : (
            <>
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-semibold tracking-tight text-ink">Isi soal</h2>
                  <p className="mt-0.5 text-sm text-ink-muted">
                    <span className="font-digits font-semibold text-ink tabular-nums">{picked.length}</span> soal dipilih
                  </p>
                </div>
                <label className="relative block w-full sm:max-w-xs">
                  <span className="sr-only">Cari soal</span>
                  <svg className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.7" />
                    <path d="m16 16 3.5 3.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                  </svg>
                  <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Cari teks, kode, atau kategori" className="w-full rounded-xl border border-line bg-page/60 py-2.5 pr-3 pl-9 text-sm font-normal placeholder:text-ink-muted focus:border-brand focus:bg-paper" />
                </label>
              </div>

              <div className="mb-4 flex flex-wrap gap-2">
                <select name="categoryFilter" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} className="js-select2 rounded-lg border border-line bg-page/60 px-2.5 py-1.5 text-xs font-medium text-ink" data-placeholder="Semua kategori">
                  <option value="" />
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
                <select name="typeFilter" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} className="js-select2 rounded-lg border border-line bg-page/60 px-2.5 py-1.5 text-xs font-medium text-ink" data-placeholder="Semua jenis">
                  <option value="" />
                  <option value="MULTIPLE_CHOICE">Pilihan ganda</option>
                  <option value="SHORT_ANSWER">Jawaban singkat</option>
                  <option value="ESSAY">Uraian</option>
                </select>
                {(categoryFilter || typeFilter) && (
                  <button
                    type="button"
                    onClick={() => {
                      setCategoryFilter("");
                      setTypeFilter("");
                    }}
                    className="rounded-lg border border-line px-2.5 py-1.5 text-sm font-medium text-ink hover:border-brand hover:text-brand">
                    Reset filter
                  </button>
                )}
              </div>

              {questions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line-strong/60 px-4 py-8 text-center">
                  <p className="text-sm font-semibold text-ink">Bank soal masih kosong</p>
                  <Link href="/admin/soal/baru" className="mt-3 inline-flex text-sm font-semibold text-brand hover:underline">
                    Tambah soal
                  </Link>
                </div>
              ) : filtered.length === 0 ? (
                <p className="rounded-xl bg-page/80 px-4 py-6 text-center text-sm text-ink-muted">Tidak ada soal yang cocok.</p>
              ) : (
                <div className="max-h-96 overflow-auto rounded-xl border border-line/80">
                  <table className="w-full border-collapse text-sm">
                    <thead className="sticky top-0 bg-page/80 border-b border-line">
                      <tr className="text-left text-ink-muted">
                        <th className="px-3 py-2 w-10">
                          <input
                            type="checkbox"
                            checked={allSelected}
                            ref={(el) => {
                              if (el) el.indeterminate = someSelected && !allSelected;
                            }}
                            className="size-4 accent-[var(--color-brand)]"
                            onChange={(event) => {
                              if (event.target.checked) {
                                setPicked([...new Set([...picked, ...filtered.map((q) => q.id)])]);
                              } else {
                                setPicked(picked.filter((id) => !filtered.some((q) => q.id === id)));
                              }
                            }}
                          />
                        </th>
                        <th className="px-3 py-2 font-semibold">Kategori</th>
                        <th className="px-3 py-2 font-semibold">Jenis</th>
                        <th className="px-3 py-2 font-semibold">Soal</th>
                        <th className="px-3 py-2 font-semibold">Bobot</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line/70">
                      {filtered.map((question) => {
                        const checked = picked.includes(question.id);
                        const typeLabel = question.type === "ESSAY" ? "Uraian" : question.type === "SHORT_ANSWER" ? "Jawaban singkat" : question.type === "MULTIPLE_CHOICE" ? "Pilihan ganda" : null;
                        return (
                          <tr key={question.id} className={`transition-colors hover:bg-brand-soft/30 ${checked ? "bg-brand-soft/40" : "bg-paper"}`}>
                            <td className="px-3 py-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                className="size-4 accent-[var(--color-brand)]"
                                onChange={(event) => {
                                  setPicked(event.target.checked ? [...picked, question.id] : picked.filter((id) => id !== question.id));
                                }}
                              />
                            </td>
                            <td className="px-3 py-2 text-ink-muted">{question.categoryName || "—"}</td>
                            <td className="px-3 py-2">{question.type === "ESSAY" ? <span className="inline-flex rounded-md bg-mark px-2 py-1 text-xs font-semibold text-mark-ink">Uraian</span> : question.type === "SHORT_ANSWER" ? <span className="inline-flex rounded-md border border-line bg-page px-2 py-1 text-xs font-semibold text-ink">Jawaban singkat</span> : <span className="inline-flex rounded-md bg-brand-soft px-2 py-1 text-xs font-semibold text-brand">Pilihan ganda</span>}</td>
                            <td className="px-3 py-2">
                              <span className="font-semibold text-ink">{previewQuestionText(question.body, 50)}</span>
                            </td>
                            <td className="px-3 py-2 text-xs text-ink-muted">{[`benar ${question.defaultWeight}`, Number(question.defaultWrongWeight) > 0 ? `salah −${question.defaultWrongWeight}` : null].filter(Boolean).join(" · ")}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>

        <ErrorText error={error} />
        <button type="submit" disabled={pending} className="inline-flex min-h-11 w-fit items-center justify-center rounded-xl bg-brand px-5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-60">
          <FontAwesomeIcon icon={Icon.FloppyDisk} className="size-4 mr-2" />
          {pending ? "Menyimpan…" : editing ? "Simpan perubahan" : "Buat paket"}
        </button>
      </form>
    </div>
  );
}

export function DeletePackageButton({ packageId, usedInExams }: { packageId: number; usedInExams: number }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={pending}
        className="inline-flex min-h-10 items-center justify-center rounded-xl border border-alert/40 px-4 text-sm font-semibold text-alert transition hover:bg-alert/5 disabled:opacity-60"
        onClick={() => {
          let message = "Hapus paket ini?";
          if (usedInExams > 0) {
            message = `Paket ini dipakai di ${usedInExams} jadwal ujian. Hapus tetap? Ujian yang sudah dibuat tidak akan terpengaruh.`;
          }
          if (!window.confirm(message)) return;
          setPending(true);
          setError(null);
          void api("/api/admin/hapus-paket-soal", { body: { id: packageId } })
            .then(() => {
              window.location.href = "/admin/paket";
            })
            .catch((cause: unknown) => {
              setError(cause instanceof Error ? cause.message : "Gagal menghapus.");
              setPending(false);
            });
        }}>
        <FontAwesomeIcon icon={Icon.Trash} className="size-4 mr-2" />
        {pending ? "Menghapus…" : "Hapus paket"}
      </button>
      <ErrorText error={error} />
    </div>
  );
}

export function DeleteExamButton({ examId }: { examId: number }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={pending}
        className="inline-flex min-h-10 items-center justify-center rounded-xl border border-alert/40 px-4 text-sm font-semibold text-alert transition hover:bg-alert/5 disabled:opacity-60"
        onClick={() => {
          if (!window.confirm("Hapus ujian ini? Tindakan tidak dapat dibatalkan.")) return;
          setPending(true);
          setError(null);
          void api("/api/admin/hapus-ujian", { body: { id: examId } })
            .then(() => {
              window.location.href = "/admin/ujian";
            })
            .catch((cause: unknown) => {
              setError(cause instanceof Error ? cause.message : "Gagal menghapus.");
              setPending(false);
            });
        }}>
        <FontAwesomeIcon icon={Icon.Trash} className="size-4 mr-2" />
        {pending ? "Menghapus…" : "Hapus ujian"}
      </button>
      <ErrorText error={error} />
    </div>
  );
}

export function ExtraTimeForm({ attemptId }: { attemptId: number }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void api("/api/admin/waktu", {
          body: { attemptId, minutes: Number(form.get("minutes")), reason: String(form.get("reason") ?? "") },
        })
          .then(() => window.location.reload())
          .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Gagal menambah waktu."));
      }}>
      <input name="minutes" type="number" min={1} max={60} defaultValue={10} className="w-20 rounded-sm border border-line-strong px-2 py-1" />
      <input name="reason" required minLength={5} placeholder="Alasan" className="w-40 rounded-sm border border-line-strong px-2 py-1" />
      <button
        type="submit"
        className="text-sm text-brand"
        onClick={(event) => {
          const form = event.currentTarget.form;
          const minutes = Number(new FormData(form ?? undefined).get("minutes"));
          if (!window.confirm(`Tambah ${minutes} menit untuk peserta ini?`)) event.preventDefault();
        }}>
        Tambah menit
      </button>
      <ErrorText error={error} />
    </form>
  );
}
