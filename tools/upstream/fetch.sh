#!/usr/bin/env bash
# Materialises the pinned upstream sources (git-ignored, read-only references):
# LibreOffice in upstream/core, its translations in upstream/translations (sparse: the .po files
# tools/upstream/gen-l10n.ts reads, as upstream.json lists them), LanguageTool and its ported libraries in upstream/languagetool/<id>
# (sparse, blobs on demand, as src/languagetool/upstream.json lists them).
# Usage: tools/upstream/fetch.sh [commit]   (the commit overrides LibreOffice's in upstream.json)
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
repo="$(node -p "require('$root/upstream.json').repository")"
commit="${1:-$(node -p "require('$root/upstream.json').commit")}"
dir="$root/upstream/core"
if [ ! -d "$dir/.git" ]; then
  mkdir -p "$root/upstream"
  git init -q "$dir"
  git -C "$dir" remote add origin "$repo"
fi
git -C "$dir" fetch -q --depth 1 origin "$commit"
git -C "$dir" checkout -q FETCH_HEAD
echo "upstream/core at $(git -C "$dir" rev-parse HEAD)"

# LibreOffice's translations: the repository is a submodule of core's (git-ignored here like core),
# pinned to the commit of core's tag; only the .po files the UI is generated from are checked out.
repo="$(node -p "require('$root/upstream.json').translations.repository")"
commit="$(node -p "require('$root/upstream.json').translations.commit")"
dir="$root/upstream/translations"
if [ ! -d "$dir/.git" ]; then
  git init -q "$dir"
  git -C "$dir" remote add origin "$repo"
fi
sparse="$(node -p "require('$root/upstream.json').translations.sparse.join(' ')")"
set -f; git -C "$dir" sparse-checkout set --no-cone $sparse; set +f
git -C "$dir" fetch -q --depth 1 --filter=blob:none origin "$commit"
git -C "$dir" checkout -q FETCH_HEAD
echo "upstream/translations at $(git -C "$dir" rev-parse HEAD)"

lt="$root/src/languagetool/upstream.json"
for id in $(node -p "Object.keys(require('$lt')).filter((k) => !k.startsWith('\$')).join(' ')"); do
  repo="$(node -p "require('$lt')['$id'].repository")"
  commit="$(node -p "require('$lt')['$id'].commit")"
  dir="$root/upstream/languagetool/$id"
  if [ ! -d "$dir/.git" ]; then
    mkdir -p "$dir"
    git init -q "$dir"
    git -C "$dir" remote add origin "$repo"
  fi
  # The patterns go to git unexpanded (set -f); without a list, the whole repository.
  sparse="$(node -p "(require('$lt')['$id'].sparse ?? []).join(' ')")"
  if [ -n "$sparse" ]; then
    set -f; git -C "$dir" sparse-checkout set --no-cone $sparse; set +f
  else
    git -C "$dir" sparse-checkout disable
  fi
  git -C "$dir" fetch -q --depth 1 --filter=blob:none origin "$commit"
  git -C "$dir" checkout -q FETCH_HEAD
  echo "upstream/languagetool/$id at $(git -C "$dir" rev-parse HEAD)"
done
