#!/usr/bin/env bash
set -Eeuo pipefail

source_image="${MOVO_NEO4J_SOURCE_IMAGE:-docker.io/library/neo4j:5.26.33-community}"
target_image="${MOVO_NEO4J_TARGET_IMAGE:-registry.cn-beijing.aliyuncs.com/himovo-cn/movo-neo4j:5.26.33-community}"

docker buildx imagetools create --tag "${target_image}" "${source_image}"
for architecture in amd64 arm64; do
  docker buildx imagetools inspect --raw "${target_image}" | python3 -c '
import json, sys
manifest = json.load(sys.stdin)
architecture = sys.argv[1]
if not any(item.get("platform", {}).get("os") == "linux" and
           item.get("platform", {}).get("architecture") == architecture
           for item in manifest.get("manifests", [])):
    raise SystemExit(f"Missing linux/{architecture}: {sys.argv[2]}")
' "${architecture}" "${target_image}"
done
printf 'Published and verified %s\n' "${target_image}"
