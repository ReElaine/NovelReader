FROM node:22-alpine

RUN apk add --no-cache git ca-certificates tzdata

WORKDIR /app

COPY package.json ./
COPY app ./app
COPY sample-library ./sample-library

RUN mkdir -p /data && chown -R node:node /data /app

USER node

ENV NOVELREADER_HOST=0.0.0.0 \
    NOVELREADER_PORT=17890 \
    NOVELREADER_DATA=/data \
    NOVELREADER_REMOTE=1 \
    NOVELREADER_TRUST_PROXY=1

EXPOSE 17890

VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:17890/api/ping >/dev/null 2>&1 || exit 1

CMD ["node", "app/server.js"]
