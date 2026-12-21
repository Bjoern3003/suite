ARG NODE_VERSION=24
FROM node:${NODE_VERSION}-alpine
ARG VERSION=dev
ARG COMMIT=""
LABEL org.opencontainers.image.title="OpenKNX Devices" \
      org.opencontainers.image.description="OpenKNX Devices: OpenKNX-Geräte (ESP32, RP2040) finden und verwalten" \
      org.opencontainers.image.version="$VERSION" \
      org.opencontainers.image.revision="$COMMIT"

ENV NODE_ENV=production \
    OPENKNX_DEVICES_HOST=0.0.0.0 \
    OPENKNX_DEVICES_REMOTE=1 \
    OPENKNX_DEVICES_PORT=3002

WORKDIR /app
COPY package.json LICENSES.md ./
COPY src/shared/ src/shared/
COPY src/devices/ src/devices/
RUN rm -rf src/shared/desktop-kit src/devices/desktop && mkdir -p /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3002

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.OPENKNX_DEVICES_PORT||3002)+'/api/auth').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

STOPSIGNAL SIGTERM
CMD ["node", "src/devices/bin/openknx-devices.mjs", "--data", "/data"]
