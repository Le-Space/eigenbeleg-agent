#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Puts secrets into the host's .env, typed hidden: deploy/set-secret.sh NAME [NAME ...]
# e.g. deploy/set-secret.sh TELEGRAM_BOT_TOKEN TELEGRAM_CHAT_ID. An empty answer keeps the value.
# Backs .env up first, keeps it at 600, and restarts the API only when something changed.
# Run it on the host, in the folder that holds compose.yaml and .env (docs/deploy.md).
set -eu
f="${ENV_FILE:-.env}"
[ -f "$f" ] || { echo "no $f here: run this in the folder that holds compose.yaml and .env" >&2; exit 1; }
[ "$#" -gt 0 ] || { echo "usage: $0 NAME [NAME ...]" >&2; exit 1; }
changed=0
for name in "$@"; do
	case "$name" in *[!A-Z0-9_]* | "") echo "not a variable name: $name" >&2; exit 1 ;; esac
	printf '%s (empty = keep): ' "$name" >&2
	stty -echo; IFS= read -r v || v=''; stty echo; printf '\n' >&2
	if [ -z "$v" ]; then echo "$name kept" >&2; continue; fi
	[ "$changed" = 1 ] || cp -p "$f" "$f.bak-$(date -u +%Y%m%dT%H%M%SZ)"
	grep -v "^$name=" "$f" > "$f.tmp" || true
	printf '%s=%s\n' "$name" "$v" >> "$f.tmp"
	chmod 600 "$f.tmp"; mv "$f.tmp" "$f"
	echo "$name set" >&2; changed=1
done
chmod 600 "$f"
if [ "$changed" = 1 ]; then docker compose up -d eigenbeleg; else echo "nothing changed, no restart" >&2; fi
