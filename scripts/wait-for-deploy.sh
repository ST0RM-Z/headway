#!/usr/bin/env bash
# Waits until a hosted environment is serving a given build, then checks it answers.
#   scripts/wait-for-deploy.sh <base-url> <env> <git-sha> [timeout-seconds]
# Used after a branch is promoted, so the next stage only starts once the last one is really live.
set -euo pipefail

url="${1:?usage: wait-for-deploy.sh <base-url> <env> <git-sha> [timeout]}"
env_name="${2:?env}"
sha="${3:?sha}"
timeout="${4:-720}"
url="${url%/}"

deadline=$(( $(date +%s) + timeout ))
while :; do
  body="$(curl -fsS --max-time 10 "$url/version.json" 2>/dev/null || true)"
  if echo "$body" | grep -q "\"sha\":\"${sha}\"" && echo "$body" | grep -q "\"env\":\"${env_name}\""; then
    break
  fi
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "Timed out waiting for ${url} to serve ${env_name} at ${sha}. Last answer: ${body:-none}" >&2
    exit 1
  fi
  sleep 15
done

curl -fsS --max-time 10 "$url/" | grep -q "<title>" || { echo "Live page did not return the app" >&2; exit 1; }
curl -fsS --max-time 10 "$url/manifest.webmanifest" | grep -q '"icons"' || { echo "Live manifest is broken" >&2; exit 1; }
echo "${url} is serving ${env_name} at ${sha}"
