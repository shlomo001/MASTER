import { describe, expect, it } from "vitest";
import { parseDiscord } from "../src/lib/discordText";

describe("Discord message preview", () => {
  it("headings, list lines, quotes and empty lines", () => {
    expect(parseDiscord("# כותרת\n\n## אדמינים (2)\n### משנה\n- שורה\n> ציטוט\nסתם").map((b) => b.kind)).toEqual(["h1", "gap", "h2", "h3", "li", "quote", "p"]);
  });

  it("bold, underline, mentions and escaped characters", () => {
    const [b] = parseDiscord("- **מודגש** __קו__ <@123456789012345678> \\*כוכבית\\*");
    expect(b!.parts).toEqual([
      { t: "b", v: "מודגש" }, { t: "text", v: " " }, { t: "u", v: "קו" }, { t: "text", v: " " },
      { t: "mention", v: "123456789012345678" }, { t: "text", v: " *כוכבית*" },
    ]);
  });

  it("an escaped mention or link is shown as plain text, not as a mention", () => {
    expect(parseDiscord("- \\@everyone \\<\\@123456789012345678\\> \\[x](https://e.x)")[0]!.parts).toEqual([
      { t: "text", v: "@everyone <@123456789012345678> [x](https://e.x)" },
    ]);
  });

  it("a lone star stays as text", () => {
    expect(parseDiscord("5 * 3")[0]!.parts).toEqual([{ t: "text", v: "5 * 3" }]);
  });
});
