FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY catalog-mcp/package.json ./catalog-mcp/package.json
RUN --mount=type=cache,target=/root/.npm npm ci --workspace=@smartoffer/catalog-mcp --omit=dev --ignore-scripts --no-audit --no-fund
COPY catalog-mcp ./catalog-mcp
COPY lib ./lib
USER node
CMD ["node", "catalog-mcp/server.mjs"]
