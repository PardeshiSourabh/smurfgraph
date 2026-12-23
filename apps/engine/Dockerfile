FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/contract/package.json packages/contract/
COPY apps/engine/package.json apps/engine/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev -w @graphanalysis/engine -w @graphanalysis/contract --no-audit --no-fund

FROM node:22-slim
ENV NODE_ENV=production HOST=0.0.0.0
WORKDIR /app
COPY --from=deps /app ./
COPY packages/contract packages/contract
COPY apps/engine/src apps/engine/src
USER node
EXPOSE 4000
# Node strips the types itself; there is no build step.
CMD ["node", "apps/engine/src/main.ts"]
