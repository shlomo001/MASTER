import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import { exportConfig, getSettings, importConfig, seedRanks, type ServerConfig } from "../src/index.js";

async function resetRanks() {
  await prisma.staffMember.deleteMany();
  await prisma.rankConfig.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
}

afterAll(async () => { await resetRanks(); await prisma.$disconnect(); });

describe("config file", () => {
  it("round-trips ranks and settings", async () => {
    await resetRanks();
    await importConfig({
      ranks: [{ key: "admin", displayName: "אדמין", roleId: "r1", nickPrefix: "AD", channelSuffix: "admin", categoryId: "c1", level: 3, minDaysForPromo: 30, minReports: 50, minTickets: 20 }],
      settings: { managerRoleId: "m1", logChannels: { errors: "e1" } as never },
    });
    const admin = await prisma.rankConfig.findUnique({ where: { key: "admin" } });
    expect(admin).toMatchObject({ roleId: "r1", categoryId: "c1" });
    const s = await getSettings();
    expect(s.managerRoleId).toBe("m1");
    expect(s.logChannels.errors).toBe("e1");
    expect(s.logChannels.join).toBeNull(); // מוזג, לא נדרס
    const out = await exportConfig();
    expect(out.ranks).toHaveLength(4);
    // הערת הקידום יוצאת בקובץ (ונטענת בחזרה)
    expect(out.ranks.find((r) => r.key === "senior_admin")?.promoNote).toBe("דורש אישור של הנהלת קהילה ומעלה");
    expect(out.settings.managerRoleId).toBe("m1");
  });

  it("rejects an invalid file without changing anything", async () => {
    await resetRanks();
    const bad = {
      ranks: [
        { key: "helper", displayName: "שונה", level: 1 },
        { key: "admin", displayName: "אדמין", level: "שלוש" },
      ],
      settings: {},
    } as unknown as ServerConfig;
    await expect(importConfig(bad)).rejects.toThrow(/level/);
    // גם הדרגה התקינה שלפני השגיאה לא נכתבה
    expect((await prisma.rankConfig.findUnique({ where: { key: "helper" } }))?.displayName).toBe("הלפר");
  });
});

describe("seedRanks", () => {
  it("does not override a minimum that was set to 0 on purpose", async () => {
    await resetRanks();
    await prisma.rankConfig.update({ where: { key: "helper" }, data: { minReports: 0, minTickets: 0 } });
    await seedRanks();
    expect(await prisma.rankConfig.findUnique({ where: { key: "helper" } })).toMatchObject({ minReports: 0, minTickets: 0 });
  });

  it("does not add default ranks to a server that has its own", async () => {
    await prisma.staffMember.deleteMany();
    await prisma.rankConfig.deleteMany();
    await prisma.rankConfig.create({ data: { key: "trial", displayName: "ניסיון", level: 1 } });
    await seedRanks();
    expect((await prisma.rankConfig.findMany()).map((r) => r.key)).toEqual(["trial"]);
  });
});
