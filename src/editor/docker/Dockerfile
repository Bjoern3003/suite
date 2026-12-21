ARG NODE_VERSION=24

FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY scripts/ scripts/
COPY src/ src/
COPY LICENSES.md ./
ARG SOURCE_DATE_EPOCH
RUN node scripts/shared/build.js editor

FROM node:${NODE_VERSION}-alpine
ARG VERSION=dev
ARG COMMIT=""
LABEL org.opencontainers.image.title="OpenKNX Editor" \
      org.opencontainers.image.description="OpenKNX Editor: KNX-Produktdateien (knxprod) parametrieren wie in der ETS6" \
      org.opencontainers.image.version="$VERSION" \
      org.opencontainers.image.revision="$COMMIT"

ENV NODE_ENV=production \
    OPENKNX_HOST=0.0.0.0 \
    PORT=3001

WORKDIR /app
COPY --from=build /src/build/editor/ /app/
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/auth').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

STOPSIGNAL SIGTERM
CMD ["node", "server.mjs", "--data", "/data"]
