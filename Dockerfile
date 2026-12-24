FROM node:20-alpine AS base
ARG NPM_REGISTRY=https://registry.npmjs.org
ENV NEXT_TELEMETRY_DISABLED=1 \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    COREPACK_NPM_REGISTRY=${NPM_REGISTRY}
RUN corepack enable
WORKDIR /app
# pnpm 12 不读取 npm_config_registry 环境变量，registry 必须写进 .npmrc（内网/镜像源构建依赖 NPM_REGISTRY）。
RUN printf 'registry=%s\n' "${NPM_REGISTRY}" > .npmrc
COPY package.json ./
RUN corepack install

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM deps AS builder
COPY . .
RUN pnpm build

# app 只带 Next standalone 产物：构建一次、依赖最小化，避免把 devDependencies 带进运行镜像（07 §12）。
FROM node:20-alpine AS app
WORKDIR /app
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    NEXT_TELEMETRY_DISABLED=1
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]

# worker 直接用 node 跑 tsx：运行期不依赖 pnpm/corepack，且进程能直接收到 SIGTERM（07 §5）。
FROM node:20-alpine AS worker
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json tsconfig.json drizzle.config.ts ./
COPY --chown=node:node contracts ./contracts
COPY --chown=node:node db ./db
COPY --chown=node:node server ./server
COPY --chown=node:node worker ./worker
USER node
CMD ["node", "node_modules/tsx/dist/cli.mjs", "worker/index.ts"]
