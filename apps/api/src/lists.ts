import type { Hono } from "hono";
import { listData, NgError, type ListPeriod } from "@ng/core";
import type { Env } from "./http.js";

const PERIODS: readonly ListPeriod[] = ["current", "last", "rank"];

/** בונה הרשימות: הנתונים בלבד. את הטקסט לדיסקורד האתר בונה, והוא רק מועתק (לא נשלח) */
export function registerLists(app: Hono<Env>) {
  app.get("/admin/lists", async (c) => {
    const period = (c.req.query("period") ?? "current") as ListPeriod;
    if (!PERIODS.includes(period)) throw new NgError("תקופה לא תקינה");
    return c.json(await listData(period));
  });
}
