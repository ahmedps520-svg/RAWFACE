# syntax=docker/dockerfile:1
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
RUN apk add --no-cache curl
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY migrations ./migrations
COPY scripts/fetch-apple-root-cas.sh ./scripts/
# Bake Apple's root certificates into the image for StoreKit verification.
RUN sh ./scripts/fetch-apple-root-cas.sh ./certs || echo "warning: could not download Apple root certificates"
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD curl -fsS "http://localhost:${PORT:-8080}/health" || exit 1
CMD ["node", "dist/index.js"]
