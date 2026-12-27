#!/bin/sh
# Checks that the two halves of the update key on GitHub are right and belong together, before anything is built.
# Needs PUBLIC_KEY, TAURI_SIGNING_PRIVATE_KEY and TAURI_SIGNING_PRIVATE_KEY_PASSWORD. Never prints them.
set -eu
stop() { echo "::error::$1"; exit 1; }

# The number that a public key and everything signed with its private half share.
key_id() { base64 -d 2>/dev/null | sed -n 2p | base64 -d 2>/dev/null | od -An -tx1 -j2 -N8 | tr -d ' \n'; }

# A pasted key can bring spaces or a line break along, which the build does not accept either.
PUBLIC_KEY=$(printf %s "$PUBLIC_KEY" | tr -d '[:space:]')
TAURI_SIGNING_PRIVATE_KEY=$(printf %s "${TAURI_SIGNING_PRIVATE_KEY:-}" | tr -d '[:space:]')
export TAURI_SIGNING_PRIVATE_KEY

[ -n "$TAURI_SIGNING_PRIVATE_KEY" ] || stop "The secret TAURI_SIGNING_PRIVATE_KEY is missing or empty. Paste the contents of pure.key into it, under Settings > Secrets and variables > Actions > Secrets."
case $(printf %s "$PUBLIC_KEY" | base64 -d 2>/dev/null | head -n 1) in
  *"public key"*) ;;
  *"secret key"*) stop "The variable UPDATER_PUBLIC_KEY holds the secret key, which anyone who can read variables can see. Delete it and make a new pair of keys." ;;
  *) stop "The variable UPDATER_PUBLIC_KEY is not a public key. Paste the contents of pure.key.pub into it." ;;
esac

dir=$(mktemp -d)
trap 'rm -r "$dir"' EXIT
echo test > "$dir/test"
npx --yes @tauri-apps/cli@2.13.1 signer sign "$dir/test" > /dev/null 2>&1 ||
  stop "The secret TAURI_SIGNING_PRIVATE_KEY does not work. It must be the contents of pure.key, not pure.key.pub or the file's name, and the key must have no password."
[ "$(printf %s "$PUBLIC_KEY" | key_id)" = "$(key_id < "$dir/test.sig")" ] ||
  stop "The two keys are not a pair. Paste pure.key and pure.key.pub from the same folder again."
echo "The update key is right."
