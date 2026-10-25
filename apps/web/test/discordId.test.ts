import { describe, expect, it } from "vitest";
import { extractDiscordId } from "../src/lib/discordId";

describe("extractDiscordId", () => {
  it.each([
    ["1418260268437471402", "1418260268437471402"],
    ["  1418260268437471402 \n", "1418260268437471402"],
    ["<@1418260268437471402>", "1418260268437471402"],
    ["<@!1418260268437471402>", "1418260268437471402"],
    ["https://discord.com/users/1418260268437471402", "1418260268437471402"],
    ["12345", null],
    ["123456789012345678901234", null], // ארוך מדי: לא חותכים באמצע
    ["abc", null],
  ])("%s", (input, out) => expect(extractDiscordId(input)).toBe(out));
});
