import { prisma } from "@ng/db";
import { z } from "zod";
import { audit } from "./audit.js";
import { getSettings, updateSettings, type Settings } from "./settings.js";
import { NgError } from "./types.js";

/** קובץ הגדרות של שרת: דרגות + הגדרות (בלי חברי צוות ובלי היסטוריה). */
export interface ServerConfig {
  ranks: {
    key: string; displayName: string; roleId: string | null; nickPrefix: string; channelSuffix: string;
    categoryId: string | null; level: number; minDaysForPromo: number; minReports: number; minTickets: number;
    promoNote?: string | null;
  }[];
  settings: Partial<Settings>;
}

const count = z.number().int().min(0);
/** שדה שחסר בקובץ לא נדרס בדרגה קיימת, ובדרגה חדשה מקבל את ברירת המחדל של המסד. */
const rankSchema = z.object({
  key: z.string().min(1),
  displayName: z.string().min(1),
  level: z.number().int(),
  roleId: z.string().nullable().optional(),
  nickPrefix: z.string().optional(),
  channelSuffix: z.string().optional(),
  categoryId: z.string().nullable().optional(),
  minDaysForPromo: count.optional(),
  minReports: count.optional(),
  minTickets: count.optional(),
  promoNote: z.string().max(200).nullable().optional(),
});
const fileSchema = z.object({ ranks: z.array(rankSchema), settings: z.record(z.string(), z.unknown()) });

export async function exportConfig(): Promise<ServerConfig> {
  const ranks = await prisma.rankConfig.findMany({ orderBy: { level: "desc" } });
  return {
    ranks: ranks.map(({ key, displayName, roleId, nickPrefix, channelSuffix, categoryId, level, minDaysForPromo, minReports, minTickets, promoNote }) =>
      ({ key, displayName, roleId, nickPrefix, channelSuffix, categoryId, level, minDaysForPromo, minReports, minTickets, promoNote })),
    settings: await getSettings(),
  };
}

/** טוען קובץ הגדרות: דרגות נוצרות או מתעדכנות, הגדרות ממוזגות על הקיימות. קובץ לא תקין לא משנה כלום. */
export async function importConfig(cfg: ServerConfig) {
  const parsed = fileSchema.safeParse(cfg);
  if (!parsed.success) {
    const where = parsed.error.issues.map((i) => `${i.path.join(".") || "(קובץ)"}: ${i.message}`).join("\n");
    throw new NgError(`קובץ הגדרות לא תקין:\n${where}`);
  }
  const { ranks, settings } = parsed.data;
  await prisma.$transaction(ranks.map((r) => prisma.rankConfig.upsert({ where: { key: r.key }, create: r, update: r })));
  await updateSettings(settings as Partial<Settings>);
  await audit({ id: "cli", source: "IMPORT" }, "config.import", undefined, { ranks: ranks.length, settings: Object.keys(settings) });
  return { ranks: ranks.length };
}
