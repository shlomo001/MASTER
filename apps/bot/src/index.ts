import "./load-env.js";
import "./proxy.js";
import { Client, Events, GatewayIntentBits, Partials } from "discord.js";
import { seedContent, seedRanks, seedTalkGuide } from "@ng/core";
import { handleAutocomplete, handleCommand, handleStaffStatusMenu, registerCommands, STAFF_STATUS_MENU } from "./commands.js";
import { handleTalkDoneModal, handleTalkPick, TALK_DONE, TALK_PICK } from "./talkBoard.js";
import { env } from "./env.js";
import { handleChannelButton, onMemberUpdate } from "./events.js";
import { createGateway } from "./gateway.js";
import { startScheduler } from "./scheduler.js";
import { handleSetup, loadOverrides } from "./setup.js";
import { onActivityMessage } from "./leaderboard.js";
import { initErrorReporting, reportError } from "./errors.js";
import { startAuditRelay } from "./auditRelay.js";
import { startMirrorRelay } from "./mirrorRelay.js";
import {
  handleLeaveButton, handleLeaveCancelSelect, handleLeaveDenyModal, handleLeavePanelButton, handleLeaveRequestModal,
} from "./leaveRequests.js";
import { handleSitButton, handleSitModal, SIT_BUTTON, SIT_MODAL } from "./sitWatch.js";
import { holdInstanceLease } from "./instance.js";
import { initBrand } from "./brand.js";
import { startPendingActions } from "./pendingActions.js";
import { installDryRunGuard } from "./dryRunGuard.js";
import { prepareExceptionsChannel } from "./exceptions.js";
import { handlePromoConfirmButton } from "./promoConfirm.js";
import { markDeparted, removeDepartedStaff } from "./departed.js";
import { fetchAllMembers } from "./members.js";
import { mgmtMemberLeft, syncMgmt, syncMgmtMember } from "./mgmt.js";

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  partials: [Partials.GuildMember],
});
// מצב בדיקה: שום בקשה שמשנה משהו בדיסקורד לא יוצאת, גם אם קוד כלשהו שכח לבדוק Dry-Run
installDryRunGuard(client.rest as unknown as Parameters<typeof installDryRunGuard>[0], env.appId());
const gw = createGateway(client);
initErrorReporting(client);
process.on("unhandledRejection", (e) => void reportError("שגיאה לא מטופלת", e));
// מצב לא ידוע: מדווחים ונופלים, ו-restart: unless-stopped מעלה מחדש. הנעילה מתפנה כשתפוג
process.on("uncaughtException", (e) => {
  console.error("uncaught exception:", e);
  void reportError("קריסה (uncaughtException)", e).finally(() => process.exit(1));
  setTimeout(() => process.exit(1), 3_000).unref();
});

client.once(Events.ClientReady, async (c) => {
  console.log(`Logged in as ${c.user.tag} (dry-run: ${env.dryRun()})`);
  await seedRanks();
  // עמוד הפקודות ומדריכי ההדרכה: התוכן ההתחלתי, רק לטבלאות ריקות. כישלון כאן לא עוצר את הבוט
  await seedContent()
    .then((n) => { if (n.commands || n.params || n.chapters) console.log(`[content] seeded ${n.commands} commands, ${n.params} fields, ${n.chapters} chapters`); })
    .catch((e) => reportError("התוכן ההתחלתי של הפקודות וההדרכות", e));
  // המדריך לשיחות האישיות: נכנס פעם אחת, גם כשכבר יש הדרכות
  await seedTalkGuide()
    .then((n) => { if (n) console.log(`[content] seeded the personal talk guide (${n} chapters)`); })
    .catch((e) => reportError("המדריך לשיחות האישיות", e));
  await loadOverrides();
  // ערוץ החריגים: הרשאת תיוג לבוט בערוץ (אם הוגדר)
  await prepareExceptionsChannel(c);
  await initBrand(c);
  await registerCommands();
  await c.guilds.fetch(env.guildId()).then((g) => fetchAllMembers(g)).catch((e) => console.warn("member fetch failed", e.message));
  // יציאות שקרו כשהבוט היה כבוי
  await c.guilds.fetch(env.guildId())
    .then((g) => removeDepartedStaff(c, g, gw))
    .then((notes) => { if (notes.length) console.log(`[startup] removed departed staff:\n${notes.join("\n")}`); })
    .catch((e) => reportError("בדיקת חברי צוות שכבר לא בשרת (בעלייה)", e));
  // הנהלה (מעל הצוות): רק תיעוד מי הנהלה ובאיזו דרגה, בלי שום פעולה בדיסקורד
  await syncMgmt(c)
    .then((r) => console.log(`[startup] management: +${r.joined} joined, ${r.changed} changed, ${r.removed} left`))
    .catch((e) => reportError("סנכרון רשימת ההנהלה (בעלייה)", e));
  // פעם בשעה: אם פספסנו אירוע של שינוי רולים
  setInterval(() => {
    void syncMgmt(c).catch((e) => reportError("סנכרון רשימת ההנהלה", e));
  }, 60 * 60_000);
  startScheduler(gw, c);
  startAuditRelay(c);
  startMirrorRelay(c);
  // פעולות שהאתר רשם בתור (סנכרון, הודעות פרטיות, הסרה וכו')
  startPendingActions(c, gw);
});

client.on(Events.InteractionCreate, (i) => {
  // /setup רק בשרת הראשי. שאר הפקודות נבדקות ב-handleCommand
  if (i.isChatInputCommand() && i.commandName === "setup" && i.guildId !== env.guildId()) return;
  if (i.isChatInputCommand() && i.commandName === "setup") return void handleSetup(i).catch((e) => reportError("/setup", e));
  if (i.isChatInputCommand()) return void handleCommand(i, gw).catch((e) => reportError(`/${i.commandName}`, e));
  if (i.isAutocomplete()) return void handleAutocomplete(i).catch((e) => reportError(`השלמה אוטומטית /${i.commandName}`, e));
  if (i.isButton() && i.customId.startsWith("leave:")) return void handleLeaveButton(i, gw).catch((e) => reportError("כפתור בקשת היעדרות", e));
  // כפתורי ההיעדרויות לצוות: בקשה (חלון), ההיעדרויות שלי, ביטול (רשימה)
  if (i.isButton() && i.customId.startsWith("leavepanel:")) return void handleLeavePanelButton(i).catch((e) => reportError("כפתור היעדרויות", e));
  if (i.isModalSubmit() && i.customId === "leavereq") return void handleLeaveRequestModal(i).catch((e) => reportError("חלון בקשת היעדרות", e));
  if (i.isStringSelectMenu() && i.customId === "leavecancel") return void handleLeaveCancelSelect(i).catch((e) => reportError("ביטול בקשת היעדרות", e));
  if (i.isModalSubmit() && i.customId.startsWith("leavedeny:")) return void handleLeaveDenyModal(i, gw).catch((e) => reportError("דחיית בקשת היעדרות", e));
  if (i.isButton() && i.customId.startsWith("promoconfirm:")) return void handlePromoConfirmButton(i, gw).catch((e) => reportError("אישור קידום", e));
  if (i.isButton() && i.customId.startsWith("chan:")) return void handleChannelButton(i).catch((e) => reportError("כפתור חדר אישי", e));
  // התפקדות על צפייה בסיט: כפתור (חלון) ושליחת החלון
  if (i.isButton() && i.customId === SIT_BUTTON) return void handleSitButton(i).catch((e) => reportError("כפתור צפייה בסיט", e));
  if (i.isModalSubmit() && i.customId === SIT_MODAL) return void handleSitModal(i).catch((e) => reportError("חלון צפייה בסיט", e));
  // "צריכים שיחה": התפריט מתחת להודעה, והחלון "מה יצא מהשיחה"
  if (i.isStringSelectMenu() && i.customId.startsWith(`${TALK_PICK}:`)) return void handleTalkPick(i).catch((e) => reportError("תפריט צריכים שיחה", e));
  if (i.isModalSubmit() && i.customId.startsWith(TALK_DONE)) return void handleTalkDoneModal(i).catch((e) => reportError("חלון מה יצא מהשיחה", e));
  // קליק ימני על משתמש ← "סטטוס צוות"
  if (i.isUserContextMenuCommand() && i.commandName === STAFF_STATUS_MENU) return void handleStaffStatusMenu(i).catch((e) => reportError("סטטוס צוות", e));
});

// טבלאות רפורטים / טיקטים שמועברות לערוץ הפעילות
client.on(Events.MessageCreate, (m) => void onActivityMessage(m).catch((e) => reportError("קליטת טבלת פעילות", e)));

// חבר צוות שעזב את השרת או הועף ידנית בדיסקורד: מסומן כהוסר מהצוות.
// שתי שניות המתנה כדי שה-Kick יופיע ביומן הביקורת (לרישום מי העיף)
client.on(Events.GuildMemberRemove, (m) => {
  if (m.user.bot) return;
  // הנהלה: לפי השרת שממנו היא נקבעת (הראשי או השני). בשרת אחר זה לא משנה כלום
  void mgmtMemberLeft(m.id, m.guild.id).catch((e) => reportError(`יציאה מהשרת (הנהלה) · <@${m.id}>`, e));
  if (m.guild.id !== env.guildId()) return;
  setTimeout(() => void markDeparted(client, m.guild, m.id, gw, { live: true }).catch((e) => reportError(`יציאה מהשרת · <@${m.id}>`, e)), 2000);
});

client.on(Events.GuildMemberUpdate, (o, n) => {
  void onMemberUpdate(o, n, gw).catch((e) => reportError(`שינוי רולים · <@${n.id}>`, e));
  // הנהלה: רק כשהרולים השתנו, ורק בשרת שממנו היא נקבעת (נבדק ב-syncMgmtMember). תיעוד בלבד
  if (!o.roles || !o.roles.cache.equals(n.roles.cache)) {
    void syncMgmtMember(n).catch((e) => reportError(`שינוי רולים (הנהלה) · <@${n.id}>`, e));
  }
});

// רק מופע אחד מתחבר לדיסקורד: אם הבוט כבר רץ במקום אחר, מחכים שייכבה
await holdInstanceLease();
await client.login(env.token());
