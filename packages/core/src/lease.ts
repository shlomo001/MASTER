import { prisma } from "@ng/db";

const KEY = "instanceLease";

/**
 * נעילה במסד שמבטיחה שהבוט רץ רק במקום אחד (למשל לא גם במחשב וגם בענן).
 * מצליח אם הנעילה פנויה, פגה, או כבר שלנו (חידוש). פעולה אחת במסד, כך ששני מופעים לא יכולים לזכות יחד.
 */
export async function acquireLease(holder: string, ttlMs: number, now = new Date()): Promise<boolean> {
  const value = JSON.stringify({ holder, expiresAt: new Date(+now + ttlMs).toISOString() });
  const rows = await prisma.$queryRaw<unknown[]>`
    INSERT INTO "Setting" ("key", "value") VALUES (${KEY}, ${value}::jsonb)
    ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value"
    WHERE "Setting"."value"->>'holder' = ${holder}
       OR ("Setting"."value"->>'expiresAt')::timestamptz < ${now.toISOString()}::timestamptz
    RETURNING "key"`;
  return rows.length > 0;
}

/** משחרר את הנעילה (רק אם היא שלנו), כדי שמופע אחר יוכל לעלות מיד. */
export async function releaseLease(holder: string): Promise<void> {
  await prisma.$executeRaw`DELETE FROM "Setting" WHERE "key" = ${KEY} AND "value"->>'holder' = ${holder}`;
}

/** מי מחזיק כרגע בנעילה (להודעה למי שמחכה). */
export async function leaseHolder(): Promise<{ holder: string; expiresAt: string } | null> {
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  return (row?.value as { holder: string; expiresAt: string } | undefined) ?? null;
}
