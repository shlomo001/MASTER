import { describe, expect, it } from "vitest";
import { routeAudit } from "../src/index.js";

const levels = { helper: 1, moderator: 2, admin: 3, senior_admin: 4 };
const r = (action: string, payload?: object) => routeAudit({ action, payload }, levels);

describe("routeAudit", () => {
  it("join", () => expect(r("staff.add", { rank: "helper" })).toBe("join"));
  it("promotion vs demotion by level", () => {
    expect(r("staff.setrank", { from: "helper", to: "admin" })).toBe("promote");
    expect(r("staff.setrank", { from: "admin", to: "moderator" })).toBe("demote");
  });
  it("removal and room decision go with demotions", () => {
    expect(r("staff.remove")).toBe("demote");
    expect(r("channel.archive")).toBe("demote");
    expect(r("channel.delete")).toBe("demote");
  });
  it("warnings", () => {
    for (const a of ["warn.give", "warn.remove", "warn.expire"]) expect(r(a)).toBe("warnings");
  });
  it("leaves", () => {
    for (const a of ["leave.add", "leave.end", "leave.expire"]) expect(r(a)).toBe("leaves");
  });
  it("settings and maintenance", () => {
    for (const a of ["config.access", "rank.update", "cmd.sync", "cmd.config.show", "setup", "staff.name", "staff.notslot", "activity.evaluate"]) {
      expect(r(a)).toBe("maintenance");
    }
  });
  it("blacklist has its own channel", () => {
    for (const a of ["blacklist.add", "blacklist.lift", "blacklist.expire"]) expect(r(a)).toBe("blacklist");
  });
  it("rank holds go with promotions", () => {
    for (const a of ["rankhold.add", "rankhold.lift", "rankhold.expire"]) expect(r(a)).toBe("promote");
  });
  it("duplicates are not posted", () => {
    expect(r("role.detected")).toBeNull();
    expect(r("activity.snapshot")).toBeNull();
  });
});
