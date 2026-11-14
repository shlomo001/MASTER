import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@ng/core";

const { reportError } = vi.hoisted(() => ({ reportError: vi.fn(async () => undefined) }));
vi.mock("../src/errors.js", () => ({ reportError, redactTokens: (s: string) => s, initErrorReporting: () => undefined }));

const { prisma } = await import("@ng/db");
const { addStaff, seedRanks } = await import("@ng/core");
const { buildCommandData, handleStaffStatusMenu, STAFF_STATUS_MENU } = await import("../src/commands.js");

/** "סטטוס צוות": קליק ימני על משתמש בדיסקורד → מה ש-/staff view מראה, בתשובה פרטית. רק מנהלים */
const sys: Actor = { id: "system", source: "SYSTEM" };
const MAIN = "620000000000000000";
const U = { helper: "320000000000000001", stranger: "320000000000000002" };
process.env.MANAGER_ROLE_ID = "MGR";

function menu(manager: boolean, target: string, guildId = MAIN) {
  return {
    commandName: STAFF_STATUS_MENU, guildId, user: { id: "320000000000000009" }, targetUser: { id: target },
    member: { id: "x", roles: { cache: new Map(manager ? [["MGR", {}]] : []) } },
    reply: vi.fn(async (_m: unknown) => undefined), deferReply: vi.fn(async () => undefined), editReply: vi.fn(async (_m: unknown) => undefined),
  };
}
type Sent = { embeds: { data: { title?: string; description?: string } }[] };
const last = (f: { mock: { calls: unknown[][] } }) => (f.mock.calls.at(-1)![0] as Sent).embeds[0]!.data;

beforeEach(async () => {
  await prisma.auditLog.deleteMany();
  await prisma.staffMember.deleteMany();
  await seedRanks();
  await addStaff(sys, { discordId: U.helper, niceName: "דני", rankKey: "helper" });
  process.env.DISCORD_GUILD_ID = MAIN;
});
afterAll(async () => { await prisma.staffMember.deleteMany(); await prisma.$disconnect(); });

describe('"staff status" on right click', () => {
  it("is a user menu command", () => {
    const cmds = buildCommandData([{ key: "helper", displayName: "הלפר", level: 1 }]) as unknown as { name: string; type?: number }[];
    expect(cmds.find((c) => c.name === STAFF_STATUS_MENU)).toMatchObject({ type: 2 });
  });

  it("a manager gets the staff member's status, privately", async () => {
    const i = menu(true, U.helper);
    await handleStaffStatusMenu(i as never);
    expect(i.deferReply).toHaveBeenCalledWith(expect.objectContaining({ flags: expect.anything() }));
    expect(last(i.editReply).title).toBe("דני · הלפר");
  });

  it("someone who isn't a manager gets 'no permission' and sees nothing", async () => {
    const i = menu(false, U.helper);
    await handleStaffStatusMenu(i as never);
    expect(i.editReply).not.toHaveBeenCalled();
    expect(JSON.stringify(i.reply.mock.calls)).not.toContain("דני");
    expect(last(i.reply).description).toContain("אין לך הרשאה");
  });

  it("someone who isn't on the staff: says so", async () => {
    const i = menu(true, U.stranger);
    await handleStaffStatusMenu(i as never);
    expect(last(i.editReply).description).toContain("לא בצוות");
  });

  it("does not work in a server the bot doesn't serve", async () => {
    const i = menu(true, U.helper, "999");
    await handleStaffStatusMenu(i as never);
    expect(i.editReply).not.toHaveBeenCalled();
  });
});
