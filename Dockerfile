FROM node:24-bookworm-slim AS build
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app

COPY --from=build /app/package*.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/src ./src
COPY --from=build /app/scripts ./scripts

RUN groupadd --system daymark && useradd --system --gid daymark --home-dir /app daymark \
  && mkdir -p /data \
  && chown -R daymark:daymark /app /data
USER daymark

ENV PORT=4188
# Published ports cannot reach the container's own localhost.
ENV DAYMARK_HOST=0.0.0.0
ENV DAYMARK_DB=/data/daymark.sqlite
EXPOSE 4188
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:4188/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "scripts/private.ts"]
