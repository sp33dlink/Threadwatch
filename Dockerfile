# Threadwatch: viewer + companion server, optionally with the Open Home Foundation Matter server.
# Needs host networking (Matter uses mDNS and IPv6 link-local addresses), so it runs on Linux hosts.
#   docker compose up -d          (see compose.yaml)
# Stage 1: the release build (minified page and helper). Its output runs on any platform, so it builds natively.
FROM --platform=$BUILDPLATFORM node:24-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# The image has no .git: pass the version for a build that isn't a release (scripts/version.mjs), e.g.
#   docker build --build-arg THREADWATCH_VERSION=0.3.2-PRE-14 .
ARG THREADWATCH_VERSION=
RUN THREADWATCH_VERSION="$THREADWATCH_VERSION" node scripts/build.mjs /dist

FROM node:24-slim

WORKDIR /app
# The Matter server is the only npm package, and only needed for --matter.
ARG MATTER_SERVER_VERSION=1.6.1
RUN npm install --omit=dev --no-audit --no-fund "matter-server@${MATTER_SERVER_VERSION}" \
 && npm cache clean --force

COPY --from=build /dist/ ./

# Everything that must survive an update lives in /data:
#   /data/matter               controller identity (fabric keys) of the Matter server
#   /data/viewer-data.sqlite   settings, history, offline log, battery data
ENV MATTER_STORAGE=/data/matter \
    VIEWER_DB=/data/viewer-data.sqlite
VOLUME /data
EXPOSE 5581

ENTRYPOINT ["node", "matter-viewer-server.mjs"]
CMD ["--matter", "--lan"]
