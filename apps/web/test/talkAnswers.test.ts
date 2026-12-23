import { describe, expect, it } from "vitest";
import { talkRoomText } from "../../../packages/core/src/talkRoomText";
import { talkSummaryText } from "../src/lib/records";
import { answerKey, autoSummary, hasNotes, mergeAuto, questionsOf } from "../src/lib/talkAnswers";
import type { Chapter } from "../src/pages/guideParts";

const ch = (id: string, number: number | null, title: string, body: string): Chapter => ({ id, rankKey: "talks", position: 0, number, title, body });
const guide = [
  ch("open", null, "פתיחת השיחה", "מה איתך (שם)?"),
  ch("q", 1, "חלק ראשון | שאלות", "> הערה\n- איך לך בצוות, (שם)?\n- יש משהו שמפריע לך?\n- עוד משהו?"),
  ch("op", 2, "חלק שני | חוות דעת אישית", "> נותנים חוות דעת"),
  ch("sum", 3, "חלק שלישי | סיכום", "> מקריאים סיכום"),
  ch("tips", null, "דגשים אחרונים", "> לא עושים שיחות של שתי דקות"),
];

describe("answers in a personal talk", () => {
  it("questions are the list lines; numbered parts without questions get notes", () => {
    expect(questionsOf(guide[1]!, "דני")).toEqual(["איך לך בצוות, דני?", "יש משהו שמפריע לך?", "עוד משהו?"]);
    expect(guide.map((c) => hasNotes(c, "דני"))).toEqual([false, false, true, true, false]);
  });

  it("fills the summary: answered questions, opinion notes, summary notes", () => {
    const a = autoSummary(guide, "דני", { [answerKey("q", 0)]: " טוב מאוד ", [answerKey("q", 2)]: "לא" }, { op: "פעיל ורציני", sum: "ממשיך כרגיל" });
    expect(a).toEqual({ raised: "- איך לך בצוות, דני? טוב מאוד\n- עוד משהו? לא", mgmtNotes: "פעיל ורציני", summary: "ממשיך כרגיל" });
    expect(autoSummary(guide, "דני", {}, {})).toEqual({ raised: "", mgmtNotes: "", summary: "" });
  });

  it("does not overwrite what was edited by hand", () => {
    const prev = { raised: "- א? כן", mgmtNotes: "", summary: "ישן" };
    const next = { raised: "- א? כן\n- ב? לא", mgmtNotes: "חדש", summary: "חדש" };
    expect(mergeAuto({ raised: "- א? כן", mgmtNotes: "", summary: "ערכתי" }, prev, next)).toEqual({ raised: next.raised, mgmtNotes: "חדש", summary: "ערכתי" });
  });

  it("the preview on the site is exactly what the bot sends", () => {
    for (const f of [
      { raised: "- א? כן", mgmtNotes: "", summary: "ממשיך", minChange: "" },
      { raised: " ", mgmtNotes: "שיפור", summary: "", minChange: "20 טיקטים" },
    ]) {
      expect(talkSummaryText("דני", f)).toBe(talkRoomText("דני", f));
      expect(talkSummaryText("", f)).toBe(talkRoomText("", f));
    }
  });
});
