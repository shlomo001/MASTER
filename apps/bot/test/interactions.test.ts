import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * דיסקורד נותן 3 שניות לענות על לחיצה. העבודה (הודעות פרטיות עם הלוגו וכו') לוקחת יותר,
 * ולכן כל כפתור חייב קודם לאשר קבלה (ack) ורק אחר כך לעבוד. אחרת: "Unknown interaction".
 */
const calls: string[] = [];

vi.mock("@ng/core", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@ng/core")>();
  return {
    ...orig,
    decideLeaveRequest: vi.fn(async (_a: unknown, id: string) => {
      calls.push("decide");
      if (id === "taken") throw new orig.NgError("הבקשה #1 כבר אושרה", "CONFLICT");
    }),
    cancelLeaveRequest: vi.fn(async () => {
      calls.push("cancel");
      return { number: 1, fromDate: new Date(), toDate: new Date(), channelId: null, messageId: null };
    }),
    myLeaves: vi.fn(async () => { calls.push("query"); return { pending: [], leaves: [] }; }),
    setRank: vi.fn(async () => {
      calls.push("setRank");
      return { from: { displayName: "Helper" }, rank: { displayName: "Moderator" } };
    }),
    notifyRankChange: vi.fn(async () => { calls.push("notify"); }),
  };
});

const { handleLeaveButton, handleLeaveDenyModal, handleLeavePanelButton, handleLeaveCancelSelect } = await import("../src/leaveRequests.js");
const { handleChannelButton } = await import("../src/events.js");
const { handlePromoConfirmButton } = await import("../src/promoConfirm.js");
const { prisma } = await import("@ng/db");

process.env.MANAGER_ROLE_ID = "MGR";
process.env.DISCORD_GUILD_ID = "G1";
const gw = { syncMember: vi.fn(), dm: vi.fn(), alert: vi.fn(), report: vi.fn() };

function fake(customId: string, extra: Record<string, unknown> = {}) {
  const log = (name: string) => vi.fn(async () => { calls.push(name); });
  return {
    customId,
    user: { id: "m1" },
    member: { roles: { cache: new Map([["MGR", {}]]) } },
    message: { attachments: new Map(), embeds: [], content: "" },
    guild: { channels: { fetch: vi.fn(async () => null) } },
    isButton: () => true,
    isFromMessage: () => true,
    deferUpdate: log("ack"),
    deferReply: log("ack"),
    editReply: log("edit"),
    followUp: log("followUp"),
    update: log("update"),
    reply: log("reply"),
    ...extra,
  } as never;
}

beforeEach(() => { calls.length = 0; });
afterAll(async () => { await prisma.auditLog.deleteMany({ where: { actor: "m1" } }); await prisma.$disconnect(); });

describe("every button acknowledges first, then works", () => {
  it("approve", async () => {
    await handleLeaveButton(fake("leave:approve:req1"), gw as never);
    expect(calls[0]).toBe("ack");
    expect(calls).toEqual(["ack", "decide", "edit"]);
  });

  it("approving an already-decided request: error only to the clicker, and the message is refreshed", async () => {
    await handleLeaveButton(fake("leave:approve:taken"), gw as never);
    expect(calls[0]).toBe("ack");
    expect(calls).toContain("followUp");
    expect(calls).toContain("edit");
    expect(calls).not.toContain("reply");
  });

  it("deny (reason window)", async () => {
    await handleLeaveDenyModal(fake("leavedeny:req1", { fields: { getTextInputValue: () => "עמוס" } }), gw as never);
    expect(calls).toEqual(["ack", "decide", "edit"]);
  });

  it("panel: my leaves", async () => {
    await handleLeavePanelButton(fake("leavepanel:mine"));
    expect(calls).toEqual(["ack", "query", "edit"]);
  });

  it("panel: cancel (list)", async () => {
    await handleLeavePanelButton(fake("leavepanel:cancel"));
    expect(calls).toEqual(["ack", "query", "edit"]);
  });

  it("cancel selection", async () => {
    await handleLeaveCancelSelect(fake("leavecancel", { values: ["r1"] }));
    expect(calls).toEqual(["ack", "cancel", "edit"]);
  });

  it("personal room decision", async () => {
    await handleChannelButton(fake("chan:keep:nobody"));
    expect(calls[0]).toBe("ack");
    expect(calls.at(-1)).toBe("edit");
    expect(calls).not.toContain("update");
  });

  // הכפתור "קדם בכל זאת": הקידום (רולים, כינוי, חדר, הודעות) אחרי האישור, לא לפניו
  it("promote anyway", async () => {
    const member = { roles: { cache: new Map() } };
    await handlePromoConfirmButton(fake("promoconfirm:yes:t1:moderator:m1", { guildId: "G1", member }), gw as never);
    expect(calls).toEqual(["ack", "setRank", "notify", "edit"]);
  });

  it("promote anyway, someone else clicked: only an answer to them, nothing changes", async () => {
    await handlePromoConfirmButton(fake("promoconfirm:yes:t1:moderator:other"), gw as never);
    expect(calls).toEqual(["reply"]);
  });

  it("promote anyway, cancelled: one immediate update", async () => {
    await handlePromoConfirmButton(fake("promoconfirm:no:t1:moderator:m1"), gw as never);
    expect(calls).toEqual(["update"]);
  });
});
