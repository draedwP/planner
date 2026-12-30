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

RUN groupadd --system daymark && useradd --system --gid daymark --home-dir /app daymark \\
  && mkdir -p /data \\
  && chown -R daymark:daymark /app /data
USER daymark

ENV PORT=4188
ENV DAYMARK_DB=/data/daymark.sqlite
EXPOSE 4188
CMD ["node", "scripts/private.ts"]
