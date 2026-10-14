import { EmbedBuilder } from "discord.js";
import { beforeEach, describe, expect, it } from "vitest";
import { brandEmbed, decorate, FOOTER_TEXT, replyPayload, setBrandImage, TONE_COLORS } from "../src/brand.js";

const LOGO = "https://cdn.discordapp.com/icons/1/logo.gif";
beforeEach(() => setBrandImage(LOGO));

describe("brand card", () => {
  it("notice → card: tone color, title, fields, logo, signature and time", () => {
    const e = brandEmbed({
      tone: "success", title: "✅ בקשת החופשה אושרה", description: "פרטים",
      fields: [{ name: "מתאריך", value: "<t:1:D>", inline: true }],
    }).toJSON();
    expect(e).toMatchObject({ color: TONE_COLORS.success, title: "✅ בקשת החופשה אושרה", description: "פרטים" });
    expect(e.fields).toEqual([{ name: "מתאריך", value: "<t:1:D>", inline: true }]);
    expect(e.thumbnail?.url).toBe(LOGO);
    expect(e.footer).toEqual({ text: FOOTER_TEXT, icon_url: LOGO });
    expect(FOOTER_TEXT).toBe("New Gamers | מערכת צוות");
    expect(e.timestamp).toBeTruthy();
  });

  it("decorate keeps an embed's own title, color, footer and time", () => {
    const t = new Date("2026-10-13T19:42:00Z");
    const e = decorate(new EmbedBuilder().setTitle("לוג").setColor(0x123456).setTimestamp(t)).toJSON();
    expect(e).toMatchObject({ title: "לוג", color: 0x123456, timestamp: t.toISOString() });
    expect(e.footer?.text).toBe(FOOTER_TEXT);
  });

  it("without a logo there is no broken image", () => {
    setBrandImage(null);
    const e = brandEmbed({ tone: "info", title: "x" }).toJSON();
    expect(e.thumbnail).toBeUndefined();
    expect(e.footer).toEqual({ text: FOOTER_TEXT });
  });
});

describe("command replies", () => {
  const one = (key: string, out: Parameters<typeof replyPayload>[1]) => replyPayload(key, out).embeds.map((e) => e.toJSON());

  it("text reply → card titled by the command, tone from the leading sign", () => {
    expect(one("warn.give", "✅ האזהרה נרשמה.")[0]).toMatchObject({ title: "מתן אזהרה", description: "האזהרה נרשמה.", color: TONE_COLORS.success });
    expect(one("warn.give", "❌ אין הרשאה")[0]).toMatchObject({ color: TONE_COLORS.danger, description: "אין הרשאה" });
    expect(one("rankhold.add", "⏸️ הקידום מעוכב")[0]).toMatchObject({ color: TONE_COLORS.warning, title: "עיכוב דרגה" });
    expect(one("unknown.cmd", "סתם טקסט")[0]).toMatchObject({ color: TONE_COLORS.info, description: "סתם טקסט" });
  });

  it("embeds get the brand; text that comes with embeds becomes the first card", () => {
    const cards = one("activity.import", { content: "✅ הטבלה נקלטה", embeds: [new EmbedBuilder().setTitle("📉 לא עברו")] });
    expect(cards.map((c) => c.title)).toEqual(["קליטת טבלת פעילות", "📉 לא עברו"]);
    expect(cards[1]!.footer?.text).toBe(FOOTER_TEXT);
  });
});
