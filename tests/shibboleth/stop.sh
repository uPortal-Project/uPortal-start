#!/usr/bin/env bash
# Stops what start.sh started, and removes the containers
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
SHIBBOLETH_OUT=/unused docker compose --file "$here/compose.yaml" down --volumes
