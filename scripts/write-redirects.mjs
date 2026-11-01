// קובע לאיזה שרת האתר מדבר, לפי הסביבה, בזמן הבנייה ב-CI.
// netlify.toml לא תומך בהפניות שונות לכל סביבה, ו-_redirects קודם לו, אז השאר (דף יחיד, הכתובת הראשית) נשאר שם.
// שימוש:  API_ORIGIN=https://... node scripts/write-redirects.mjs
import { writeFileSync } from "node:fs";

const origin = process.env.API_ORIGIN?.replace(/\/$/, "");
if (!origin || !/^https:\/\/[a-z0-9.-]+$/.test(origin)) {
  console.error("API_ORIGIN must be an https origin, for example https://api.staff.new-gamers.co.il");
  process.exit(1);
}
writeFileSync(new URL("../apps/web/dist/_redirects", import.meta.url), `/api/* ${origin}/api/:splat 200!\n`);
console.log(`/api -> ${origin}`);
