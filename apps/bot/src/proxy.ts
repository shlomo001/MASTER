import { createRequire } from "node:module";
import { HttpsProxyAgent } from "https-proxy-agent";
import type { ClientOptions, WebSocket as WsType } from "ws";

// בסביבות שבהן יש רק יציאה דרך פרוקסי (למשל סביבת הפיתוח בענן), ה-Gateway של
// discord.js לא משתמש ב-HTTPS_PROXY. כאן מזריקים agent לכל WebSocket.
// חייב להיטען לפני discord.js. בלי HTTPS_PROXY לא קורה כלום.
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
if (proxy) {
  const agent = new HttpsProxyAgent(proxy);
  // אותו אובייקט CommonJS ש-@discordjs/ws מקבל מ-require("ws")
  const wsModule = createRequire(import.meta.url)("ws") as { WebSocket: typeof WsType };
  const Original = wsModule.WebSocket;
  class ProxiedWebSocket extends Original {
    constructor(address: string | URL, protocols?: string | string[], options?: ClientOptions) {
      super(address, protocols, { ...options, agent });
    }
  }
  wsModule.WebSocket = ProxiedWebSocket as unknown as typeof WsType;
}
