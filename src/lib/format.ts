const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

export function formatJakarta(value: Date | string | null | undefined): string {
  if (value == null || value === "") return "—";
  const date = parseInstant(value);
  if (Number.isNaN(date.getTime())) return "—";
  const jakarta = new Date(date.getTime() + JAKARTA_OFFSET_MS);
  const day = jakarta.getUTCDate();
  const month = MONTHS[jakarta.getUTCMonth()];
  const year = jakarta.getUTCFullYear();
  const hour = String(jakarta.getUTCHours()).padStart(2, "0");
  const minute = String(jakarta.getUTCMinutes()).padStart(2, "0");
  return `${day} ${month} ${year}, ${hour}.${minute}`;
}

function parseInstant(value: Date | string): Date {
  if (value instanceof Date) return value;
  const trimmed = value.trim();
  // String dari MariaDB ("YYYY-MM-DD HH:mm:ss") bukan ISO. Anggap UTC, sesuai koneksi timezone Z.
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(trimmed)) {
    return new Date(`${trimmed.replace(" ", "T")}Z`);
  }
  return new Date(trimmed);
}

export function formatJakartaDateTimeLocal(value: Date | string): string {
  const date = parseInstant(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error("Waktu tidak valid.");
  }
  // Jakarta tidak punya DST. Jangan pakai hour12:false — Intl melempar
  // "Invalid time value" saat jam jatuh pada tengah malam.
  const jakarta = new Date(date.getTime() + JAKARTA_OFFSET_MS);
  const year = jakarta.getUTCFullYear();
  const month = String(jakarta.getUTCMonth() + 1).padStart(2, "0");
  const day = String(jakarta.getUTCDate()).padStart(2, "0");
  const hour = String(jakarta.getUTCHours()).padStart(2, "0");
  const minute = String(jakarta.getUTCMinutes()).padStart(2, "0");
  return `${year}-${month}-${day}T${hour}:${minute}`;
}
