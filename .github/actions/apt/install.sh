#!/usr/bin/env bash
# install.sh <folder> <package>...
# Installs Ubuntu packages from the .deb files in <folder>, without the mirror.
# With none there, downloads them from the mirror and leaves them in <folder>.
set -euo pipefail

debs="$1"
shift
limit="${APT_LIMIT:-120}" # seconds for one download; a good mirror takes 5 to 30
archives="${APT_ARCHIVES:-/var/cache/apt/archives}"
mkdir -p "$debs"

if compgen -G "$debs/*.deb" >/dev/null; then
  # Named here for their versions, and in apt's own folder too: when its lists
  # have the same version, apt wants that one, and looks for it there.
  sudo cp "$debs"/*.deb "$archives"
  if sudo apt-get install -yq --no-download "$debs"/*.deb; then
    echo "Installed from the cache, without the mirror."
    exit 0
  fi
  echo "::warning::The cached packages didn't install, so they're downloaded again."
  rm -f "$debs"/*.deb
fi

# A slow mirror can trickle for half an hour, and apt moves on only from one
# that fails. So each try has a time limit, and the next one swaps GitHub's
# mirror (azure.*) with Ubuntu's own. What was downloaded is kept between tries.
sudo apt-get clean
for try in 1 2 3; do
  code=0
  sudo timeout -k 10 "$limit" sh -c \
    'apt-get update -q && apt-get install -yq --download-only "$@"' sh "$@" || code=$?
  [ "$code" = 0 ] && break
  why="failed (exit $code)"
  [ "$code" = 124 ] || [ "$code" = 137 ] && why="was too slow: not done after $limit s"
  if [ "$try" = 3 ]; then
    echo "::error::Try 3 of 3: the Ubuntu mirror $why."
    exit 1
  fi
  echo "::warning::Try $try of 3: the Ubuntu mirror $why. Trying the other mirror."
  for list in /etc/apt/apt-mirrors.txt /etc/apt/sources.list /etc/apt/sources.list.d/ubuntu.sources; do
    if [ -f "$list" ]; then
      sudo sed -i -E 's#//azure\.(archive|ports)\.ubuntu#//@\1.ubuntu#; s#//(archive|ports)\.ubuntu#//azure.\1.ubuntu#; s#//@#//#' "$list"
    fi
  done
done
sudo apt-get install -yq --no-download "$@"
cp "$archives"/*.deb "$debs"
echo "downloaded=yes" >> "${GITHUB_OUTPUT:-/dev/null}" # so the cache gets them
