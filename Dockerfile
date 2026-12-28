FROM node:22-alpine

RUN apk add --no-cache git ca-certificates tzdata

WORKDIR /app

COPY package.json ./
COPY app ./app
COPY sample-library ./sample-library

RUN mkdir -p /data && chown -R node:node /data /app

USER node

# 预设默认 Git 提交身份与凭据存储模式，使挂载 /home/node/.git-credentials 即可直接 pull/push；
# 若挂载了自定义 /home/node/.gitconfig 或设置了 GIT_AUTHOR_NAME/EMAIL，将自动优先使用用户配置。
RUN git config --global credential.helper store \
 && git config --global user.name "NovelReader" \
 && git config --global user.email "novelreader@local"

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
