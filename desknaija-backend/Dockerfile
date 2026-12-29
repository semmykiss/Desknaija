# DeskNaija backend (Next.js API server).
# Build:  docker build -t desknaija-backend .
# Run:    docker run --env-file .env.production -p 4100:4100 desknaija-backend
#
# The image runs `next start` against the production build (NEXT_DIST_DIR
# keeps it aligned with `npm run build`). Migrations are NOT run here; apply
# them with `node scripts/migrate.mjs up` (or the compose one-shot service)
# before rolling out a new image.
FROM node:24.22.1-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
ENV NEXT_DIST_DIR=.next-build
ENV NODE_ENV=production
# The build does not need a live database; migrations run separately.
RUN npm run build

FROM node:24.22.1-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_DIST_DIR=.next-build
ENV PORT=4100

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY --from=build /app/.next-build ./.next-build
COPY --from=build /app/node_modules/.bin/next ./node_modules/.bin/next
COPY scripts ./scripts
COPY migrations ./migrations
COPY drizzle.config.ts ./

USER node
EXPOSE 4100
CMD ["npx", "next", "start", "-p", "4100"]
