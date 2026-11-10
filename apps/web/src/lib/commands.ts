/**
 * עמוד הפקודות ובונה הפקודה. ההתנהגות וההודעות כמו ב-NewGamersAdmin:
 * {שם} הוא שדה חובה, {שם?} שדה לא חובה, ולכל שדה אפשר כללים (מילה אחת, אורך, לא מספר) ובחירות מוכנות.
 */
export interface FieldLimit { oneWord?: boolean; min?: number; max?: number; notNum?: boolean }
export interface Cmd {
  id: string; section: "game" | "tickets"; rankKey: string | null; group: string; cmd: string; alt: string | null;
  description: string; note: string | null; limits: Record<string, FieldLimit> | null; options: Record<string, string[]> | null; position: number;
}
export interface Param { name: string; label: string; short: string | null; placeholder: string | null; ltr: boolean; num: boolean; options: string[] }
export interface CommandsData { commands: Cmd[]; params: Param[]; ranks: { key: string; name: string; level: number }[]; canEdit: boolean }

export const fieldsOf = (cmd: string) => [...new Set([...cmd.matchAll(/\{(\w+)\??\}/g)].map((m) => m[1]!))];
export const isOptional = (cmd: string, k: string) => cmd.includes(`{${k}?}`);

/** שדה בלי תיאור: מוצג בשם שלו, משמאל לימין */
export const paramInfo = (params: Param[], k: string): Param =>
  params.find((p) => p.name === k) ?? { name: k, label: k, short: null, placeholder: k, ltr: true, num: false, options: [] };

/** Object.hasOwn: שדה בשם של תכונה מובנית (למשל constructor) לא מחזיר ערך מובנה */
export const choicesFor = (c: Cmd, params: Param[], k: string) =>
  (c.options && Object.hasOwn(c.options, k) ? c.options[k] : undefined) ?? paramInfo(params, k).options;

/** הכלל של שדה והאם הערך עומד בו. null: אין כלל */
export function limitState(lim: FieldLimit | undefined, value: string): { bad: boolean; text: string } | null {
  if (!lim) return null;
  const v = value.trim(), n = v.length, errs: string[] = [];
  if (v) {
    if (lim.oneWord && /\s/.test(v)) errs.push("מילה אחת בלבד, בלי רווחים");
    if (lim.notNum && /^\d+$/.test(v)) errs.push("לא מספר");
    if (lim.min && n < lim.min) errs.push(`לפחות ${lim.min} תווים`);
    if (lim.max && n > lim.max) errs.push(`עד ${lim.max} תווים (${n})`);
  }
  if (errs.length) return { bad: true, text: errs.join(" · ") };
  const rules = [
    lim.oneWord && "מילה אחת",
    lim.min && !lim.oneWord ? `${n} תווים · לפחות ${lim.min}` : lim.min && `לפחות ${lim.min} תווים`,
    lim.notNum && "לא מספר",
    lim.max && `${n}/${lim.max} תווים`,
  ].filter(Boolean);
  return { bad: false, text: rules.join(" · ") };
}

/** הפקודה עם מה שמולא. שדה לא חובה ריק נעלם, שדה חובה ריק נשאר מסומן */
export const buildCommand = (cmd: string, vals: Record<string, string>) =>
  cmd.replace(/\{(\w+)(\?)?\}/g, (m, k: string, o?: string) => (vals[k] ?? "").trim() || (o ? "" : m)).replace(/\s+/g, " ").trim();

export const canCopy = (c: Cmd, vals: Record<string, string>) =>
  fieldsOf(c.cmd).every((k) => (isOptional(c.cmd, k) || (vals[k] ?? "").trim()) && !limitState(c.limits?.[k], vals[k] ?? "")?.bad);

/** חיפוש בפקודה, בכינוי, בהסבר, בהערה ובקבוצה */
export const matches = (c: Cmd, q: string) => {
  const s = q.trim().toLowerCase();
  return !s || [c.cmd, c.alt, c.description, c.note, c.group].some((x) => x?.toLowerCase().includes(s));
};
