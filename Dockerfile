# syntax=docker/dockerfile:1
# הבוט וה-API של האתר (אותו אימג', פקודה אחרת). קוד TypeScript שרץ ישירות עם tsx.
# האתר עצמו (apps/web) לא נכנס לכאן. הבסיס נעוץ ל-digest ומתעדכן דרך Dependabot.
FROM node:26-alpine@sha256:c6ad9e9c1d80f6eb607c26b4b0a132ff7a2344fad1c78ea3baa2a7d4c8de6d94 AS build
RUN apk add --no-cache openssl && npm install -g pnpm@10.28.0
WORKDIR /app

# קודם רק קובצי החבילות, כדי שההתקנה תישמר במטמון כשרק הקוד משתנה. רק תלויות של ריצה
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/bot/package.json apps/bot/
COPY apps/api/package.json apps/api/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
RUN pnpm install --frozen-lockfile --prod --filter '!@ng/web'

COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
COPY config ./config
COPY deploy ./deploy
# מוחקים מה שלא נדרש בריצה: מפות קוד, טיפוסים ומנועי Prisma של מסדים אחרים
RUN pnpm --filter @ng/db exec prisma generate \
  && find node_modules/.pnpm -type f \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' \
    -o -name '*sqlserver*.wasm*' -o -name '*sqlite*.wasm*' -o -name '*mysql*.wasm*' -o -name '*cockroachdb*.wasm*' \) -delete \
  && chmod -R a+rX,go-w /app

# בלי pnpm, בלי המטמון שלו ובלי כלי הבנייה
FROM node:26-alpine@sha256:c6ad9e9c1d80f6eb607c26b4b0a132ff7a2344fad1c78ea3baa2a7d4c8de6d94
# בלי npm ו-corepack: לא צריך אותם בריצה, ופחות רכיבים לעדכן
RUN apk add --no-cache openssl && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn*
WORKDIR /app
COPY --from=build /app /app
ENV NODE_ENV=production CHECKPOINT_DISABLE=1
# משתמש לא מורשה שמגיע עם האימג'
USER node
CMD ["node", "--import", "tsx", "apps/bot/src/index.ts"]
