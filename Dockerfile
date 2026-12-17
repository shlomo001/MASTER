# syntax=docker/dockerfile:1
# הבוט וה-API של האתר (אותו אימג', פקודה אחרת). קוד TypeScript שרץ ישירות עם tsx.
# האתר עצמו (apps/web) לא נכנס לכאן. הבסיס נעוץ ל-digest ומתעדכן דרך Dependabot.
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS build
# apk upgrade: תיקוני האבטחה האחרונים של Alpine (busybox, openssl), גם לפני שתמונת Node מתעדכנת
# APK_REFRESH: ערך חדש (ה-CI שולח את התאריך) מבטל את המטמון של השכבה, כדי ש-apk upgrade באמת ירוץ שוב
ARG APK_REFRESH=
RUN apk upgrade --no-cache && apk add --no-cache openssl && npm install -g pnpm@10.28.0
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
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a
# בלי npm ו-corepack: לא צריך אותם בריצה, ופחות רכיבים לעדכן
ARG APK_REFRESH=
RUN apk upgrade --no-cache && apk add --no-cache openssl && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn*
WORKDIR /app
COPY --from=build /app /app
ENV NODE_ENV=production CHECKPOINT_DISABLE=1
# משתמש לא מורשה שמגיע עם האימג'
USER node
CMD ["node", "--import", "tsx", "apps/bot/src/index.ts"]
