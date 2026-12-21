ARG NODE_VERSION=24

FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS leer
RUN mkdir /leer-data

FROM node:${NODE_VERSION}-alpine
ARG VERSION=dev
ARG COMMIT=""
LABEL org.opencontainers.image.title="OpenKNX Suite" \
      org.opencontainers.image.description="OpenKNX Suite: Editor, Devices und Virtual" \
      org.opencontainers.image.source="https://github.com/OpenKNX/suite" \
      org.opencontainers.image.version="$VERSION" \
      org.opencontainers.image.revision="$COMMIT"

ENV NODE_ENV=production

WORKDIR /app
COPY build/suite/ /app/
COPY --from=leer --chown=1000:1000 /leer-data /data
VOLUME /data
USER node
EXPOSE 6569

HEALTHCHECK --interval=30s --timeout=8s --start-period=40s --start-interval=2s --retries=3 \
  CMD ["node", "/app/start.mjs", "--health"]

STOPSIGNAL SIGTERM
CMD ["node", "/app/start.mjs", "--data", "/data"]
