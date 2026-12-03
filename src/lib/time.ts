const TZ = "Asia/Jakarta";

export function formatJakarta(
  date: Date | string,
  opts: Intl.DateTimeFormatOptions = {}
) {
  return new Intl.DateTimeFormat("id-ID", { timeZone: TZ, ...opts }).format(
    new Date(date)
  );
}

export function formatJakartaInput(date: Date): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((x) => [x.type, x.value])
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

export function parseJakartaDateTime(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    throw new Error("Waktu tidak valid.");
  }
  return new Date(`${value}:00+07:00`);
}

export function jakartaDayRange(ymd: string) {
  const start = new Date(`${ymd}T00:00:00+07:00`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000); // Jakarta tanpa DST
  return { start, end };
}
