#!/bin/sh
# Prints latest.json for the signatures in the given folder. The release workflow runs it, with TAG and GITHUB_REPOSITORY set.
set -eu
cd "$1"
entry() { # the names a platform goes by, then its signature file
  names=$1
  shift
  if [ "$#" -ne 1 ] || [ ! -e "$1" ]; then
    echo "Expected one signature for $names, but found: $*" >&2
    exit 1
  fi
  for name in $names; do
    jq -n --arg name "$name" --rawfile signature "$1" \
      --arg url "https://github.com/$GITHUB_REPOSITORY/releases/download/$TAG/${1%.sig}" \
      '{($name): {signature: $signature, url: $url}}'
  done
}
platforms=$(
  entry 'darwin-aarch64 darwin-x86_64' *.app.tar.gz.sig
  entry 'windows-x86_64' *.exe.sig
  entry 'linux-x86_64' *.AppImage.sig
  entry 'linux-x86_64-deb' *.deb.sig
)
printf '%s\n' "$platforms" | jq -s --arg version "${TAG#v}" '{version: $version, platforms: add}'
