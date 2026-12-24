#!/bin/bash
# Gives every person their own Firefox profile so two screens can browse at the same time.
profile="$HOME/.mozilla/cloudpc/${CLOUDPC_PERSON:-shared}"
mkdir -p "$profile"
exec /usr/bin/firefox-esr --profile "$profile" "$@"
