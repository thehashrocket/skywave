#!/usr/bin/env bash
# Pull and restart the radio service. Run on the Droplet from anywhere:
#   ~/skywave/deploy/deploy.sh [branch]        (default: main)
#   ~/skywave/deploy/deploy.sh <commit>        (a full 40-character id on main)
# GitHub Actions runs it through deploy/forced-command.sh after CI passes on
# main, with the commit CI passed: a branch name would deploy whatever main
# holds by then, which CI may not have run on yet.
#
# A rebuild that changes the image restarts the container, which drops every
# listener (their page reports the lost connection and Listen works again once
# the service is back). A push that leaves apps/radio alone builds the same
# image from cache, and compose leaves the running container as it is.
set -euo pipefail

# Everything lives in main(), so bash has read the whole file before the git
# pull below can rewrite it.
main() {
  cd "$(dirname "$0")/.."
  local ref="${1:-main}"
  local compose=(docker compose -f docker-compose.prod.yml)

  git fetch --prune origin
  if [[ "$ref" =~ ^[0-9a-f]{40}$ ]]; then
    # Only a commit that is on main: the key that sends this can deploy nothing else by id.
    if ! git merge-base --is-ancestor "$ref" origin/main 2>/dev/null; then
      echo "refusing $ref: not a commit on main" >&2
      return 2
    fi
    if git merge-base --is-ancestor "$ref" HEAD && git merge-base --is-ancestor HEAD origin/main; then
      # Two CI runs can finish out of order: never step back to the older one.
      echo "already at $(git rev-parse --short HEAD), which includes ${ref:0:7}"
    else
      git checkout --detach "$ref"
    fi
  else
    git checkout "$ref"
    git pull --ff-only origin "$ref"
  fi
  echo "deploying $(git rev-parse --short HEAD) ($ref)"

  "${compose[@]}" up -d --build --remove-orphans
  docker image prune -f >/dev/null

  local status
  for _ in $(seq 1 20); do
    status=$(docker inspect -f '{{.State.Health.Status}}' "$("${compose[@]}" ps -q radio)")
    if [[ "$status" == "healthy" ]]; then
      echo "radio is healthy"
      return 0
    fi
    sleep 3
  done
  echo "radio didn't report healthy within 60 s; check: ${compose[*]} logs radio" >&2
  return 1
}

main "$@"
