import { getSettings } from "@ng/core";

/**
 * תיוג להודעות שמחכות להחלטת הנהלה: רק הרול שהוגדר (approvalRoleId), אף פעם לא @everyone או משתמשים.
 * בלי רול מוגדר: בלי תיוג בכלל.
 */
export async function approvalPing(): Promise<{ content?: string; allowedMentions: { roles: string[] } | { parse: [] } }> {
  const { approvalRoleId } = await getSettings();
  return approvalRoleId
    ? { content: `<@&${approvalRoleId}>`, allowedMentions: { roles: [approvalRoleId] } }
    : { allowedMentions: { parse: [] } };
}
