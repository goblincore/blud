#!/usr/bin/env bash
# Link optional SDF development assets from the primary checkout.
# Run from the destination worktree. Existing files and links are left alone.
set -euo pipefail

here="$(git rev-parse --show-toplevel)"
primary="$(git -C "$here" worktree list --porcelain | sed -n '1s/^worktree //p')"
if [ "$primary" = "$here" ]; then
  echo "already in the primary checkout ($here) — nothing to link"
  exit 0
fi

linked=0
link_asset() {
  local path="$1" src="$primary/public/assets/$1" dest="$here/public/assets/$1"
  if [ -e "$src" ] && [ ! -e "$dest" ] && [ ! -L "$dest" ]; then
    mkdir -p "$(dirname "$dest")"
    ln -s "$src" "$dest"
    echo "  linked $path"
    linked=$((linked + 1))
  fi
}

# Older checkouts also hold the sprite game's assets. Only link paths used
# by the SDF game and labs. The WebGL palette and local effects are optional.
for asset in gibs-placeholder flame-placeholder post-fx/BLOOD.PAL.png \
             vfx/explosion-{air,ground}-placeholder lab/flaregun-placeholder.glb; do
  link_asset "$asset"
done

for src in "$primary"/public/assets/levels/doom-*.level.json "$primary"/public/assets/levels/doom-*.art.glb "$primary"/public/assets/levels/freedoom*-*.level.json "$primary"/public/assets/levels/c7-*.level.json; do
  [ -e "$src" ] || continue
  link_asset "levels/$(basename "$src")"
done

echo "linked $linked optional asset(s) from $primary"
