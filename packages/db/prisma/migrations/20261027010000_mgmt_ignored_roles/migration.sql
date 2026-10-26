-- הגדרות ההנהלה: הרשימה הישנה "רולים שלא נחשבים" היא עכשיו "רולי בוט" (ignoredRoleIds).
-- excludedRoleIds קיבל משמעות חדשה (מי שיש לו את הרול לא בהנהלה בכלל), אז הוא מתחיל ריק.
UPDATE "Setting"
SET "value" = jsonb_set("value"::jsonb, '{mgmt}', ("value"::jsonb -> 'mgmt') || jsonb_build_object(
  'ignoredRoleIds', COALESCE("value"::jsonb -> 'mgmt' -> 'excludedRoleIds', '[]'::jsonb),
  'excludedRoleIds', '[]'::jsonb
))
WHERE "key" = 'settings'
  AND jsonb_typeof("value"::jsonb -> 'mgmt') = 'object'
  AND NOT (("value"::jsonb -> 'mgmt') ? 'ignoredRoleIds');
