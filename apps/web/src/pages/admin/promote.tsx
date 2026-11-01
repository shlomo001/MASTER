import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, post } from "../../lib/api";
import { ConfirmDialog, errText, useToast } from "../../ui";

/** נכנס להתפקדות הקידומים או ההורדות */
export interface RankDetails { reason: string; notes: string }

/**
 * שינוי דרגה מהאתר. אם האדם לא היה פעיל בשבועות האחרונים, השרת מחזיר "צריך אישור",
 * ונפתח חלון עם האזהרה: "קדם בכל זאת" שולח שוב עם אישור, "ביטול" לא משנה כלום.
 */
export function usePromote() {
  const qc = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState<{ id: string; rankKey: string; ok: string; message: string; details: RankDetails } | null>(null);

  const send = async (id: string, rankKey: string, ok: string, details: RankDetails, confirmInactive: boolean) => {
    await post(`/admin/staff/${id}/rank`, { rankKey, ...details, ...(confirmInactive ? { confirmInactive: true } : {}) });
    toast("success", ok);
    await qc.invalidateQueries();
  };

  /** מחזיר true אם הדרגה שונתה (או שנפתח חלון אישור), false בשגיאה */
  const promote = async (id: string, rankKey: string, ok: string, details: RankDetails): Promise<boolean> => {
    try {
      await send(id, rankKey, ok, details, false);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.needsConfirm) {
        setPending({ id, rankKey, ok, message: e.message, details });
        return true;
      }
      toast("danger", errText(e));
      return false;
    }
  };

  const dialog = (
    <ConfirmDialog open={!!pending} tone="warning" title="⚠️ קידום של מי שלא היה פעיל" confirm="קדם בכל זאת"
      body={<p>{pending?.message} הקידום יירשם בלוג הקידומים ובערוץ החריגים.</p>}
      onClose={() => setPending(null)}
      onConfirm={async () => {
        try { await send(pending!.id, pending!.rankKey, pending!.ok, pending!.details, true); } catch (e) { toast("danger", errText(e)); }
      }} />
  );

  return { promote, dialog };
}
