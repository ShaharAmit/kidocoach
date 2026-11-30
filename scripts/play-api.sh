#!/usr/bin/env bash
# Calls the Google Play Developer (Android Publisher) API as the play-publisher service account.
# No key file: the token is minted by impersonation (needs roles/iam.serviceAccountTokenCreator).
#   scripts/play-api.sh GET  applications/com.kidocoach.app/subscriptions
#   scripts/play-api.sh POST applications/com.kidocoach.app/edits
#   scripts/play-api.sh POST <path> body.json
set -euo pipefail

SA="${PLAY_SA:-play-publisher@kids-routine-coach-app.iam.gserviceaccount.com}"
METHOD="${1:?method}"
API_PATH="${2:?path under androidpublisher/v3/}"
BODY="${3:-}"

TOKEN="$(curl -sf -X POST \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  -H "Content-Type: application/json" \
  -d '{"scope":["https://www.googleapis.com/auth/androidpublisher"],"lifetime":"3600s"}' \
  "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${SA}:generateAccessToken" |
  python3 -c 'import json,sys; print(json.load(sys.stdin)["accessToken"])')"

ARGS=(-s -X "$METHOD" -H "Authorization: Bearer ${TOKEN}")
if [[ -n "$BODY" ]]; then
  ARGS+=(-H "Content-Type: application/json" --data-binary "@${BODY}")
elif [[ "$METHOD" != "GET" ]]; then
  ARGS+=(-H "Content-Length: 0")
fi

curl "${ARGS[@]}" "https://androidpublisher.googleapis.com/androidpublisher/v3/${API_PATH}"
echo
