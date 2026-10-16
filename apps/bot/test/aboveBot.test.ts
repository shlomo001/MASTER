import { afterEach, describe, expect, it, vi } from "vitest";
import type { Guild } from "discord.js";
import { ABOVE_BOT, expelMember } from "../src/removal.js";

/**
 * מי שיש לו רול מעל הבוט (הנהלה): הבוט לא מנסה להוריד לו רולים או להוציא אותו מהשרת,
 * ולא שולח על זה שגיאה. הוא רק נרשם כמי שהוסר, וההנהלה מקבלת הודעה רגילה.
 */
const member = (manageable: boolean) => ({
  id: "100000000000000095", manageable, kickable: manageable,
  roles: { cache: { filter: () => ({ map: () => [] }) }, set: vi.fn(async () => {}) },
  kick: vi.fn(async () => {}),
});
const guildWith = (m: ReturnType<typeof member>) =>
  ({ id: "g", ownerId: "owner", members: { fetch: vi.fn(async () => m) } }) as unknown as Guild;

afterEach(() => vi.restoreAllMocks());

describe("removal of someone above the bot", () => {
  it("management: roles untouched, not kicked, no error report", async () => {
    const m = member(false);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const notes = await expelMember(guildWith(m), m.id, "test");
    expect(m.roles.set).not.toHaveBeenCalled();
    expect(m.kick).not.toHaveBeenCalled();
    expect(notes).toEqual([ABOVE_BOT]);
    expect(err).not.toHaveBeenCalled();
  });

  it("regular staff: roles removed and kicked, as before", async () => {
    const m = member(true);
    const notes = await expelMember(guildWith(m), m.id, "test");
    expect(m.roles.set).toHaveBeenCalled();
    expect(m.kick).toHaveBeenCalled();
    expect(notes).toEqual([]);
  });
});
