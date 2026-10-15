# syntax=docker/dockerfile:1
# הבוט וה-API של האתר (אותו אימג', פקודה אחרת). קוד TypeScript שרץ ישירות עם tsx.
# האתר עצמו (apps/web) נבנה ב-Netlify ולא נכנס לכאן.
FROM node:22-alpine
RUN apk add --no-cache openssl && npm install -g pnpm@10.28.0 && npm cache clean --force
WORKDIR /app

# קודם רק קובצי החבילות, כדי שההתקנה תישמר במטמון כשרק הקוד משתנה
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/bot/package.json apps/bot/
COPY apps/api/package.json apps/api/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
RUN pnpm install --frozen-lockfile --filter '!@ng/web' && pnpm store prune

COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
COPY config ./config
RUN pnpm --filter @ng/db exec prisma generate && chmod -R a+rX,go-w /app

ENV NODE_ENV=production CHECKPOINT_DISABLE=1
# משתמש לא מורשה שמגיע עם האימג'
USER node
CMD ["node", "--import", "tsx", "apps/bot/src/index.ts"]
