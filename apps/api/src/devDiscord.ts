import { prisma } from "@ng/db";
import { managerRoleId } from "@ng/core";
import type { DiscordApi } from "./discord.js";

/**
 * פיתוח מקומי בלבד: דיסקורד מדומה, כדי לבדוק את האתר בלי לגעת בשרת הדיסקורד האמיתי.
 * - חברי הצוות במסד המקומי "נמצאים בשרת".
 * - DEV_MANAGER_IDS (מופרדים בפסיק) מקבלים את רול הניהול.
 * פועל רק עם DEV_DISCORD_STUB=1 ומסד במחשב הזה (ראו index.ts).
 */
export function devDiscord(): DiscordApi {
  const managers = new Set((process.env.DEV_MANAGER_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean));
  return {
    async login() { throw new Error("בפיתוח מקומי מתחברים עם dev-session"); },
    async member(userId) {
      const staff = await prisma.staffMember.findUnique({ where: { discordId: userId } });
      if (managers.has(userId)) return { roles: [(await managerRoleId()) ?? "dev-manager"], displayName: staff?.niceName ?? "Dev Manager" };
      if (staff) return { roles: [], displayName: staff.niceName };
      // חברי הנהלה מקומיים: "בשרת" עם הרול העליון שנשמר להם
      const mgmt = await prisma.mgmtMember.findUnique({ where: { discordId: userId } });
      return mgmt?.status === "ACTIVE" ? { roles: mgmt.topRoleId ? [mgmt.topRoleId] : [], displayName: mgmt.name } : null;
    },
    async user(userId) { return { id: userId, name: `user-${userId.slice(-4)}` }; },
    async roles() { return [{ id: "100000000000000901", name: "『〽️』 הלפר", position: 3, managed: false }, { id: "100000000000000902", name: "Gamers Bot [Staff]", position: 2, managed: false }]; },
    async channelsOf() { return []; },
    async rolesOf() { return []; },
    async membersOf() { return []; },
    async channels() { return [{ id: "100000000000000951", name: "פעילות-צוות", type: 0, parentId: null }, { id: "100000000000000952", name: "ארכיון", type: 4, parentId: null }]; },
  };
}
