// שער תלויות: נכשל על פגיעות High ומעלה בתלויות של הייצור, חוץ ממה שברשימת החריגים.
// לכל חריג חייבים סיבה ותאריך תפוגה (security/audit-exceptions.json), כך שחריג לא נשאר לנצח.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const raw = (() => {
  try {
    return execSync("pnpm audit --prod --json", { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  } catch (e) {
    // pnpm audit יוצא עם קוד שגיאה כשיש ממצאים; הפלט עדיין תקין
    if (e.stdout) return e.stdout;
    throw e;
  }
})();
const report = JSON.parse(raw);
if (report.error) {
  console.error("audit failed:", report.error);
  process.exit(2);
}
const exceptions = JSON.parse(readFileSync(new URL("../security/audit-exceptions.json", import.meta.url), "utf8"));
const now = Date.now();
const problems = [];

for (const a of Object.values(report.advisories ?? {})) {
  if (!["high", "critical"].includes(a.severity)) continue;
  const ex = exceptions.find((e) => e.advisory === a.github_advisory_id || e.advisory === String(a.id));
  if (!ex) {
    problems.push(`${a.severity} ${a.module_name}: ${a.title} (${a.github_advisory_id}) fixed in ${a.patched_versions}`);
  } else if (!ex.reason || !ex.expires || new Date(ex.expires).getTime() < now) {
    problems.push(`exception for ${ex.advisory} (${a.module_name}) has no reason or expired on ${ex.expires}`);
  }
}

const v = report.metadata?.vulnerabilities ?? {};
console.log(`Production dependencies: ${v.critical ?? 0} critical, ${v.high ?? 0} high, ${v.moderate ?? 0} moderate, ${v.low ?? 0} low. Exceptions: ${exceptions.length}.`);
if (problems.length) {
  console.error(`\nBlocking:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
