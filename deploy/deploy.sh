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
#
# The version that was running is kept until the new one reports healthy. If the
# new one doesn't, or its build fails, the old image and its commit go back and
# this still exits 1, so the workflow run shows red.
set -euo pipefail

compose=(docker compose -f docker-compose.prod.yml)
# The image that was running before this deploy. A tag of its own, so nothing
# prunes it while the new one is still proving itself.
previous=skywave-radio:previous

# The radio's health, or nothing if there is no container. -a: one that crashed
# or is restarting has to read as "not healthy yet", not as an error.
radio_health() {
  local id
  id=$("${compose[@]}" ps -a -q radio) || return 0
  [[ -n "$id" ]] || return 0
  docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null || true
}

wait_for_healthy() {
  for _ in $(seq 1 20); do
    [[ "$(radio_health)" == "healthy" ]] && return 0
    sleep 3
  done
  return 1
}

# Everything else lives in main(), called on the last line, so bash has read the
# whole file before the git pull below can rewrite it.
main() {
  cd "$(dirname "$0")/.."
  local ref="${1:-main}"
  local before image=""
  before=$(git rev-parse HEAD)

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

  # Only a healthy radio is worth going back to. Its image name is the one compose
  # builds under, so putting the old image back means moving that name.
  if [[ "$(radio_health)" == "healthy" ]]; then
    local id
    id=$("${compose[@]}" ps -a -q radio)
    image=$(docker inspect -f '{{.Config.Image}}' "$id")
    docker tag "$(docker inspect -f '{{.Image}}' "$id")" "$previous"
  fi

  if "${compose[@]}" up -d --build --remove-orphans && wait_for_healthy; then
    echo "radio is healthy"
    docker image rm "$previous" >/dev/null 2>&1 || true
    docker image prune -f >/dev/null
    return 0
  fi

  echo "$(git rev-parse --short HEAD) didn't build, or didn't report healthy within 60 s. Its last log lines:" >&2
  "${compose[@]}" logs --tail 50 radio >&2 || true
  if [[ -z "$image" ]]; then
    echo "no healthy version was running before this deploy, so there is none to put back" >&2
    return 1
  fi

  # The old commit too, not just the image: its compose file is part of what
  # worked, and HEAD should name what is running.
  echo "putting ${before:0:7} back" >&2
  git checkout --quiet --detach "$before"
  docker tag "$previous" "$image"
  if "${compose[@]}" up -d --no-build --remove-orphans && wait_for_healthy; then
    echo "${before:0:7} is running again; the deploy failed" >&2
  else
    echo "${before:0:7} isn't healthy either; check: ${compose[*]} logs radio" >&2
  fi
  return 1
}

main "$@"
