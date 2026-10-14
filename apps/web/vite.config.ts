import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// בפיתוח: /api עובר ל-API המקומי (pnpm api), כמו ש-Netlify מעביר לשרת בייצור
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": { target: "http://localhost:3001" } } },
});
