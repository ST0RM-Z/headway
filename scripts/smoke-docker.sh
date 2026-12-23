#!/usr/bin/env bash
# Builds the image for one environment, runs it, and checks the things that go wrong when shipping:
#   scripts/smoke-docker.sh <dev|sit|uat|prod> [git-sha]
set -euo pipefail

env_name="${1:?usage: smoke-docker.sh <dev|sit|uat|prod> [git-sha]}"
sha="${2:-local}"
image="headway:${env_name}-smoke"
name="headway-smoke-${env_name}-$$"
port="${SMOKE_PORT:-18080}"

cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker build --build-arg "APP_ENV=${env_name}" --build-arg "GIT_SHA=${sha}" -t "$image" .
docker run -d --name "$name" -p "${port}:8080" "$image" >/dev/null

for _ in $(seq 1 30); do
  curl -fsS "http://127.0.0.1:${port}/healthz" >/dev/null 2>&1 && break
  sleep 1
done

fail() { echo "SMOKE FAILED: $1" >&2; docker logs "$name" >&2 || true; exit 1; }
base="http://127.0.0.1:${port}"

curl -fsS "$base/healthz" >/dev/null || fail "health check"
curl -fsS "$base/" | grep -q "<title>" || fail "index page"
version="$(curl -fsS "$base/version.json")"
echo "$version" | grep -q "\"env\":\"${env_name}\"" || fail "version.json says the wrong environment: $version"
curl -fsS "$base/manifest.webmanifest" | grep -q '"icons"' || fail "manifest icons"
curl -fsSI "$base/sw.js" | tr -d '\r' | grep -qi '^cache-control: no-cache' || fail "sw.js must be served no-cache"
[ "$(curl -s -o /dev/null -w '%{http_code}' "$base/data/missing-file.json")" = "404" ] || fail "missing data must be a real 404"
[ "$(curl -s -o /dev/null -w '%{http_code}' "$base/#/go")" = "200" ] || fail "deep link"
if [ "$env_name" = "prod" ]; then
  curl -fsS "$base/" | grep -qi 'noindex' && fail "production must be indexable"
else
  curl -fsS "$base/" | grep -qi 'noindex' || fail "non-production must be noindex"
fi
echo "smoke ok for ${env_name}"
