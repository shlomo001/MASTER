/** הודעות למועמדים: מה שהאתר צריך בלי שרת (קריאת הרשימה, שמות הסטטוסים) */

export type CandidateKind = "accepted" | "training";
export type CandidateStatus = "PENDING" | "SENT" | "BLOCKED" | "FAILED" | "SKIPPED";

export const KIND_LABELS: Record<CandidateKind, string> = { accepted: "התקבל לצוות", training: "הדרכה" };

/** אותו כלל כמו בשרת: כל מספר של 17 עד 20 ספרות, בכל פורמט, בלי כפילויות */
export function parseIds(input: string): string[] {
  const out: string[] = [];
  for (const m of input.matchAll(/(?<!\d)\d{17,20}(?!\d)/g)) if (!out.includes(m[0])) out.push(m[0]);
  return out;
}

export const STATUS: Record<CandidateStatus, { label: string; tone: "success" | "warning" | "danger" | "neutral" | "info" }> = {
  PENDING: { label: "ממתין", tone: "info" },
  SENT: { label: "נשלח", tone: "success" },
  BLOCKED: { label: "הודעות פרטיות חסומות", tone: "warning" },
  FAILED: { label: "נכשל", tone: "danger" },
  SKIPPED: { label: "דולג", tone: "neutral" },
};

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
