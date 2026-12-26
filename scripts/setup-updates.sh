#!/bin/sh
# Run this once, in the repository, before the first release.
# It makes the key that signs updates and gives it to GitHub, so that the app only installs updates that came from you.
set -eu
key="$HOME/.tauri/pure.key"
if [ ! -e "$key" ]; then
  mkdir -p "$HOME/.tauri"
  npx --yes @tauri-apps/cli@2.13.1 signer generate --ci --password "" --write-keys "$key"
  chmod 600 "$key"
fi
gh secret set TAURI_SIGNING_PRIVATE_KEY < "$key"
gh variable set UPDATER_PUBLIC_KEY < "$key.pub"
echo
echo "Done. Keep a private copy of $key: without it, installed apps can't accept your next updates."
