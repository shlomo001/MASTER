import { writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { acquireLease, leaseHolder, releaseLease } from "@ng/core";

/**
 * שם המופע, עם מזהה ייחודי לכל תהליך: שני בוטים עם אותו INSTANCE_NAME לא יחזיקו בנעילה יחד.
 * בכיבוי רגיל הנעילה משתחררת מיד. אחרי קריסה: מחכים עד שהיא פגה (עד דקה).
 */
const HOLDER = `${process.env.INSTANCE_NAME || hostname()}#${randomUUID().slice(0, 8)}`;
const TTL_MS = 60_000;
const RENEW_MS = 20_000;
const RETRY_MS = 15_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** קובץ דופק לבדיקת התקינות של הקונטיינר: מתעדכן בכל חידוש נעילה מוצלח */
const heartbeat = () => writeFile("/tmp/heartbeat", "").catch(() => undefined);

/**
 * מחכה עד שאין בוט אחר שרץ, ואז מחזיק את הנעילה כל עוד התהליך חי.
 * בלי זה, בוט שרץ גם במחשב וגם בענן מבצע כל פעולה פעמיים.
 */
export async function holdInstanceLease() {
  let warned = false;
  while (!(await acquireLease(HOLDER, TTL_MS))) {
    if (!warned) {
      const cur = await leaseHolder();
      console.warn(`[instance] the bot is already running on "${cur?.holder}". Waiting until it stops (this instance: "${HOLDER}")...`);
      warned = true;
    }
    await sleep(RETRY_MS);
  }
  console.log(`[instance] running as "${HOLDER}"`);
  await heartbeat();

  setInterval(() => {
    acquireLease(HOLDER, TTL_MS)
      .then((ok) => {
        if (ok) return heartbeat();
        // מופע אחר תפס את הנעילה (התהליך הזה נתקע יותר מדקה): יוצאים כדי לא לפעול פעמיים
        console.error("[instance] lost the lease to another instance, exiting");
        process.exit(1);
      })
      .catch((e) => console.error("[instance] lease renew failed:", (e as Error).message));
  }, RENEW_MS).unref();

  const stop = () => void releaseLease(HOLDER).catch(() => undefined).finally(() => process.exit(0));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
