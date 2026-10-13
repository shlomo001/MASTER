import "../load-env.js";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { prisma } from "@ng/db";
import { exportConfig, importConfig } from "@ng/core";

// טעינה / שמירה של הגדרות השרת (דרגות, רולים, ערוצים, מינימומים):
//   pnpm config:import config/test-server.json
//   pnpm config:export config/my-server.json
const [cmd, file] = process.argv.slice(2);
if (!file || (cmd !== "import" && cmd !== "export")) {
  console.error("usage: config import|export <file.json>");
  process.exit(1);
}
const path = resolve(process.env.INIT_CWD ?? process.cwd(), file);
if (cmd === "import") {
  const res = await importConfig(JSON.parse(readFileSync(path, "utf8")));
  console.log(`Loaded ${res.ranks} ranks and settings from ${path}`);
} else {
  writeFileSync(path, JSON.stringify(await exportConfig(), null, 2) + "\n");
  console.log(`Saved config to ${path}`);
}
await prisma.$disconnect();
