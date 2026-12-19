FROM node:24-bookworm-slim AS ui
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-fund --no-audit
COPY tsconfig.json index.html ./
COPY server ./server
COPY shared ./shared
COPY src ./src
COPY tests ./tests
COPY public ./public
RUN npm run build:web

FROM rust:1.92-bookworm AS backend
WORKDIR /build
COPY backend/ ./
RUN cargo build --release --locked

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libssl3 \
    && apt-get clean && rm -rf /var/lib/apt/lists/* \
    && mkdir /data && chown 1000:1000 /data
ENV HOST=0.0.0.0 PORT=3000 BACKLOGBEAR_DATA_DIR=/data
WORKDIR /app
COPY --from=backend /build/target/release/backlogbear /usr/local/bin/backlogbear
COPY --from=ui /app/dist ./dist
COPY LICENSE ./
USER 1000:1000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=4s --start-period=5s CMD ["backlogbear","healthcheck"]
CMD ["backlogbear"]
