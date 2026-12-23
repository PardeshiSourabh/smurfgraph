FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/contract packages/contract
COPY apps/engine/package.json apps/engine/
COPY apps/web apps/web
RUN npm ci -w @graphanalysis/web -w @graphanalysis/contract --no-audit --no-fund
RUN BUILD_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1 npm run build

FROM node:22-slim
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static apps/web/.next/static
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
