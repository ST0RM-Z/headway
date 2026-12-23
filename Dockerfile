# syntax=docker/dockerfile:1
# Headway is a static app: build once with Node, serve with a small non-root nginx.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Which environment this image is for: dev, sit, uat or prod. It is baked in at build time.
ARG APP_ENV=prod
# Set to true to fetch the built-in place list from OpenStreetMap while building (needs internet).
ARG BUILD_PLACES=false
ARG GIT_SHA=local
ENV VITE_APP_ENV=${APP_ENV} GITHUB_SHA=${GIT_SHA}
RUN if [ "$BUILD_PLACES" = "true" ]; then npm run places; fi \
 && npm run build

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
COPY docker/security-headers.conf /etc/nginx/security-headers.conf
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
