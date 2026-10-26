import "../load-env.js";
import { prisma } from "@ng/db";
import {
  addLeave, addRankHold, addStaff, addToBlacklist, evaluateActivity, giveWarning, leaveRange, requestLeave, saveSnapshot, seedRanks,
  setNotSlot, syncMgmtMembers, giveMgmtWarning, type Actor,
} from "@ng/core";

// פיתוח מקומי בלבד: נתוני דוגמה כדי לראות את האתר. מוחק את הנתונים במסד המקומי!
//   pnpm --filter @ng/api dev-seed
if (!["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL ?? "http://x").hostname)) {
  console.error("dev-seed works only against a local database");
  process.exit(1);
}

const DAY = 86_400_000;
const ago = (d: number) => new Date(Date.now() - d * DAY);
const sys: Actor = { id: "system", source: "SYSTEM" };
const boss: Actor = { id: "100000000000000010", source: "WEB" };

for (const t of ["pendingAction", "webSession", "auditLog", "notificationLog", "blacklist", "activitySnapshot", "staffMember", "mgmtMember"] as const) {
  await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
}
await seedRanks();

const staff = [
  { discordId: "100000000000000010", niceName: "חיים", rankKey: "senior_admin", joined: 400, rank: 200 },
  { discordId: "100000000000000011", niceName: "דנה", rankKey: "admin", joined: 260, rank: 90 },
  { discordId: "100000000000000012", niceName: "אורי", rankKey: "moderator", joined: 150, rank: 45 },
  { discordId: "100000000000000013", niceName: "נועה", rankKey: "helper", joined: 60, rank: 60 },
  { discordId: "100000000000000014", niceName: "רון", rankKey: "helper", joined: 20, rank: 20 },
  { discordId: "100000000000000015", niceName: "מאיה", rankKey: "moderator", joined: 120, rank: 35 },
];
for (const s of staff) {
  await addStaff(sys, { discordId: s.discordId, niceName: s.niceName, rankKey: s.rankKey, joinedAt: ago(s.joined), rankSince: ago(s.rank), activity: "ACTIVE" });
}
await giveWarning(boss, { discordId: "100000000000000012", reason: "איחור חוזר למשמרות", type: "DOUBLE" });
await giveWarning(boss, { discordId: "100000000000000014", reason: "לא ענה לטיקטים שהוקצו לו" });
await addRankHold(boss, "100000000000000012", "צריך להשתפר בעבודה מול שחקנים לפני קידום", new Date(Date.now() + 12 * DAY));
await setNotSlot(boss, "100000000000000013", true, "תקופת מבחנים");
await addLeave(boss, "100000000000000011", ago(1), new Date(Date.now() + 4 * DAY), "מילואים");
await requestLeave({ id: "100000000000000014", source: "DISCORD" }, "100000000000000014", leaveRange(new Date(Date.now() + 3 * DAY), new Date(Date.now() + 6 * DAY)), "טיול שנתי");
await requestLeave({ id: "100000000000000015", source: "DISCORD" }, "100000000000000015", leaveRange(new Date(Date.now() + 9 * DAY), new Date(Date.now() + 10 * DAY)), "חתונה של אח");
await addToBlacklist(boss, "100000000000000099", "ספאם בטיקטים וקללות", null, { name: "spammer_99" });
await addToBlacklist(boss, "100000000000000098", "עזב באמצע אירוע", new Date(Date.now() + 9 * DAY), { name: "old_helper" });

// טבלאות פעילות מאותו שבוע
const updated = ago(0.5);
await saveSnapshot(sys, "REPORTS", [
  { place: 1, discordId: "100000000000000012", reports: 70, questions: 4 },
  { place: 2, discordId: "100000000000000015", reports: 41, questions: 2 },
  { place: 3, discordId: "100000000000000010", reports: 38, questions: 0 },
  { place: 4, discordId: "100000000000000014", reports: 5, questions: 1 },
], updated, "dev-reports");
await saveSnapshot(sys, "TICKETS", [
  { place: 1, discordId: "100000000000000014", tickets: 31 },
  { place: 2, discordId: "100000000000000012", tickets: 26 },
  { place: 3, discordId: "100000000000000010", tickets: 9 },
  { place: 4, discordId: "100000000000000015", tickets: 11 },
], updated, "dev-tickets");
await evaluateActivity(sys, { update: true });

// הנהלה (מעל הצוות): תיעוד דרגה ואזהרות בלבד
await prisma.mgmtMember.deleteMany();
const mgmtRole = (id: string, name: string, position: number) => ({ id, name, position });
await syncMgmtMembers([
  { discordId: "100000000000000020", name: "שירה", role: mgmtRole("100000000000000920", "『💎』 מנהל קהילה", 16) },
  { discordId: "100000000000000021", name: "עידו", role: mgmtRole("100000000000000921", "『🔰』מפקח", 12) },
  { discordId: "100000000000000022", name: "ליאור", role: mgmtRole("100000000000000922", "『〽️』אחראי צוות", 9) },
]);
await syncMgmtMembers([
  { discordId: "100000000000000020", name: "שירה", role: mgmtRole("100000000000000920", "『💎』 מנהל קהילה", 16) },
  { discordId: "100000000000000021", name: "עידו", role: mgmtRole("100000000000000921", "『🔰』מפקח", 12) },
  { discordId: "100000000000000022", name: "ליאור", role: mgmtRole("100000000000000923", "『🔰』אחראי תחום", 13) },
]);
await giveMgmtWarning(boss, "100000000000000021", { reason: "לא הגיע לשיחת הנהלה", expiresAt: new Date(Date.now() + 9 * DAY) });
await giveMgmtWarning(boss, "100000000000000022", { reason: "עיכוב בטיפול בדיווח", type: "DOUBLE" });

console.log(`Seeded ${staff.length} staff members. Manager: 100000000000000010, staff member: 100000000000000014`);
await prisma.$disconnect();
