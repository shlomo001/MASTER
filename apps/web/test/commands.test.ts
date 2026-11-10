import { describe, expect, it } from "vitest";
import { buildCommand, canCopy, fieldsOf, isOptional, limitState, type Cmd } from "../src/lib/commands";
import { parseTraining } from "../src/lib/trainingText";

const c = (cmd: string, limits: Cmd["limits"] = null): Cmd => ({
  id: "x", section: "game", rankKey: "helper", group: "", cmd, alt: null, description: "", note: null, limits, options: null, position: 0,
});

describe("command builder, as in NewGamersAdmin", () => {
  it("finds the fields and which are optional", () => {
    expect(fieldsOf("/sit {id} {id2?} {id3?}")).toEqual(["id", "id2", "id3"]);
    expect(isOptional("/sit {id} {id2?}", "id2")).toBe(true);
    expect(isOptional("/sit {id} {id2?}", "id")).toBe(false);
    expect(fieldsOf("/tpm")).toEqual([]);
  });

  it("builds the command: empty optional fields drop out, empty required ones stay marked", () => {
    expect(buildCommand("/sit {id} {id2?} {id3?}", { id: "5" })).toBe("/sit 5");
    expect(buildCommand("/sit {id} {id2?} {id3?}", { id: "5", id3: " 7 " })).toBe("/sit 5 7");
    expect(buildCommand("/cs {id} {time} {reason}", { id: "5" })).toBe("/cs 5 {time} {reason}");
  });

  it("field rules give the same messages", () => {
    expect(limitState({ oneWord: true }, "שתי מילים")).toEqual({ bad: true, text: "מילה אחת בלבד, בלי רווחים" });
    expect(limitState({ notNum: true }, "123")).toEqual({ bad: true, text: "לא מספר" });
    expect(limitState({ min: 5 }, "abc")).toEqual({ bad: true, text: "לפחות 5 תווים" });
    expect(limitState({ max: 150 }, "x".repeat(151))).toEqual({ bad: true, text: "עד 150 תווים (151)" });
    expect(limitState({ max: 150 }, "שלום")).toEqual({ bad: false, text: "4/150 תווים" });
    expect(limitState({ oneWord: true, min: 4, notNum: true }, "")).toEqual({ bad: false, text: "מילה אחת · לפחות 4 תווים · לא מספר" });
    expect(limitState({ min: 5 }, "abc ab")).toEqual({ bad: false, text: "6 תווים · לפחות 5" });
    expect(limitState(undefined, "x")).toBeNull();
  });

  it("copy only when every required field is filled and no rule is broken", () => {
    const reply = c("/reply {id} {message}", { message: { min: 5 } });
    expect(canCopy(reply, { id: "3" })).toBe(false);
    expect(canCopy(reply, { id: "3", message: "קצר" })).toBe(false);
    expect(canCopy(reply, { id: "3", message: "תשובה טובה" })).toBe(true);
    expect(canCopy(c("/back {id?}"), {})).toBe(true);
  });
});

describe("training text", () => {
  it("paragraphs, notes for the trainer, subheadings, lists, commands and a link to the commands page", () => {
    const body = "פסקה ראשונה\n\n> הערה למדריך\n\n### כותרת\n- ערוץ\n`/reply {id}` — תגובה.\n\n[לפקודות הטיקטים](/commands#tickets)";
    expect(parseTraining(body)).toEqual([
      { kind: "p", text: "פסקה ראשונה" },
      { kind: "note", text: "הערה למדריך" },
      { kind: "h3", text: "כותרת" },
      { kind: "li", text: "ערוץ" },
      { kind: "cmd", text: "/reply {id}", desc: "תגובה." },
      { kind: "link", text: "לפקודות הטיקטים", to: "/commands#tickets" },
    ]);
  });

  it("a link outside the site stays plain text", () => {
    expect(parseTraining("[לחץ](https://evil.example)")).toEqual([{ kind: "p", text: "[לחץ](https://evil.example)" }]);
    expect(parseTraining("[לחץ](//evil.example)")).toEqual([{ kind: "p", text: "[לחץ](//evil.example)" }]);
  });
});
