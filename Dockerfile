# Adventur Next on any container host (a VPS, Render, Railway, Fly.io, your
# own server). One image: the static site, the API, and the Node server entry.
#
# Build:  docker build -t adventurnext .
# Run:    docker run -p 3000:3000 -v adventurnext-data:/data adventurnext
# The data volume holds the database file and the uploaded files. Without it,
# a restart loses both.
FROM node:22-alpine AS build
WORKDIR /app
# The project installs with bun (packageManager) and its preinstall guard
# refuses npm-managed installs, so bun does the install here too. The guard
# script must be present before the install runs.
RUN corepack enable && corepack prepare bun@1.4.2 --activate
COPY package.json bun.lock ./
COPY scripts/check-package-manager.mjs ./scripts/
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build && bun scripts/build-server.mjs

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DATA_DIR=/data
ENV CLIENT_DIR=/app/dist/client
COPY --from=build /app/dist-server/server.mjs ./server.mjs
COPY --from=build /app/dist-server/restore.mjs ./restore.mjs
COPY --from=build /app/dist-server/copy-backup.mjs ./copy-backup.mjs
COPY --from=build /app/dist/client ./dist/client
# Node's built-in SQLite needs no native build step. The server reads its
# settings from the environment at boot.
#
# The data folder must belong to the node user. A fresh named volume keeps
# this owner on first use, so the server can write its database and files.
# Do not use a host bind mount without write access for this user.
RUN mkdir -p /data && chown -R node:node /data
EXPOSE 3000
VOLUME ["/data"]
USER node
CMD ["node", "server.mjs"]
