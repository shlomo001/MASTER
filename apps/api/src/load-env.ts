import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

// טוען את ה-.env משורש הריפו. משתנה שכבר מוגדר בסביבה (למשל בהגדרות הענן) לא נדרס.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const file = resolve(root, ".env");
if (existsSync(file)) {
  for (const [k, v] of Object.entries(parseEnv(readFileSync(file, "utf8")))) {
    if (!process.env[k]) process.env[k] = v;
  }
}
