# syntax=docker/dockerfile:1.7
# ------------------------------------------------------------------------------
# Salam Baghdad — one lightweight container: Vite build → nginx (unprivileged) static server.
#   docker build -t salam-baghdad .
#   docker run --rm -p 8080:8080 --env-file .env salam-baghdad      # http://localhost:8080
# Runtime configuration (ArcGIS URLs, passcode…) is injected at container start from
# environment variables into /config.js — the same image works for demo and ArcGIS mode.
# ------------------------------------------------------------------------------

# ---- Stage 1: build the static site -------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app
ENV CI=true
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY . .
RUN npm run build

# ---- Stage 2: serve with nginx as a non-root user -----------------------------
FROM nginxinc/nginx-unprivileged:stable-alpine
LABEL org.opencontainers.image.title="Salam Baghdad" \
      org.opencontainers.image.description="Touristic POI platform for Baghdad: public map, submission form, manager console and hub (MapLibre + Vite, ArcGIS Online backend)" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.source="https://github.com/mammutor/ApplicationsAndTrends_UJIProject009"

USER root
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY docker/40-app-config.sh /docker-entrypoint.d/40-app-config.sh
COPY --from=build /app/dist /usr/share/nginx/html
RUN chmod +x /docker-entrypoint.d/40-app-config.sh \
 && chown -R nginx:nginx /usr/share/nginx/html
USER nginx

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
