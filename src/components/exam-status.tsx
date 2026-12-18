import { SCHEDULE_STATUS_LABEL, type ExamScheduleStatus, type StoredExamStatus } from "@/lib/exam-schedule";

const badgeClass = "inline-flex items-center rounded-md px-2 py-1 text-xs font-semibold";

const publishMeta: Record<StoredExamStatus, { label: string; className: string }> = {
  DRAFT: { label: "Draf", className: "bg-page text-ink-muted" },
  PUBLISHED: { label: "Terbit", className: "bg-brand-soft text-brand" },
  ARCHIVED: { label: "Arsip", className: "bg-mark text-mark-ink" },
};

const scheduleClass: Record<ExamScheduleStatus, string> = {
  belum_dimulai: "bg-page text-ink-muted",
  terjadwal: "bg-page text-ink-muted",
  ruang_tunggu: "bg-mark text-mark-ink",
  berlangsung: "bg-brand-soft text-brand",
  selesai: "bg-brand text-white",
};

export function ExamPublishBadge({ status }: { status: StoredExamStatus }) {
  const meta = publishMeta[status];
  return <span className={`${badgeClass} ${meta.className}`}>{meta.label}</span>;
}

export function ExamScheduleBadge({ status }: { status: ExamScheduleStatus }) {
  return <span className={`${badgeClass} ${scheduleClass[status]}`}>{SCHEDULE_STATUS_LABEL[status]}</span>;
}

export function ExamStatusBadges({ status, scheduleStatus }: { status: StoredExamStatus; scheduleStatus: ExamScheduleStatus }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ExamPublishBadge status={status} />
      <ExamScheduleBadge status={scheduleStatus} />
    </div>
  );
}
