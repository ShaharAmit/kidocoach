#!/bin/bash
# Builds a signed release AAB and uploads it to a Google Play track (default: internal).
#   npm run deploy:android            # internal testing
#   TRACK=alpha npm run deploy:android
# The upload key lives only in Secret Manager (ANDROID_UPLOAD_KEYSTORE_B64 / _PASSWORD);
# Google re-signs with the app signing key (Play App Signing).
# Bump app.json expo.android.versionCode before each upload.
set -eo pipefail

PROJECT=kids-routine-coach-app
PACKAGE=com.kidocoach.app
TRACK="${TRACK:-internal}"
# Draft apps (never published) only accept draft releases.
RELEASE_STATUS="${RELEASE_STATUS:-draft}"

echo "🚀 Starting KidoCoach Android Build & Play upload ($TRACK, $RELEASE_STATUS)..."

if [ -f .env ]; then
  export $(grep -v '^#' .env | xargs)
fi
export JAVA_HOME="${JAVA_HOME:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"

KEY_DIR=$(mktemp -d)
trap 'rm -rf "$KEY_DIR"' EXIT
gcloud secrets versions access latest --secret=ANDROID_UPLOAD_KEYSTORE_B64 --project "$PROJECT" | base64 --decode > "$KEY_DIR/upload.p12"
KEY_PASSWORD=$(gcloud secrets versions access latest --secret=ANDROID_UPLOAD_KEYSTORE_PASSWORD --project "$PROJECT")

mkdir -p build

# android/ is generated (CNG): sync app.json (versionCode, plugins) into it before building.
echo "🧩 Syncing native project from app.json..."
npx expo prebuild --platform android

echo "📦 1/2 Building signed release bundle..."
(cd android && ./gradlew --quiet bundleRelease \
  -Pandroid.injected.signing.store.file="$KEY_DIR/upload.p12" \
  -Pandroid.injected.signing.store.password="$KEY_PASSWORD" \
  -Pandroid.injected.signing.key.alias=upload \
  -Pandroid.injected.signing.key.password="$KEY_PASSWORD")
cp android/app/build/outputs/bundle/release/app-release.aab build/KidoCoach.aab

echo "☁️ 2/2 Uploading to Google Play ($TRACK)..."
TOKEN="$(curl -sf -X POST \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  -H "Content-Type: application/json" \
  -d '{"scope":["https://www.googleapis.com/auth/androidpublisher"],"lifetime":"3600s"}' \
  "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/play-publisher@${PROJECT}.iam.gserviceaccount.com:generateAccessToken" |
  python3 -c 'import json,sys; print(json.load(sys.stdin)["accessToken"])')"
API="https://androidpublisher.googleapis.com/androidpublisher/v3/applications/$PACKAGE"
json() { python3 -c "import json,sys; d=json.load(sys.stdin); print(d['$1']) if '$1' in d else sys.exit('API error: '+json.dumps(d))"; }

EDIT_ID=$(curl -s -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Length: 0" "$API/edits" | json id)
VERSION_CODE=$(curl -s -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/octet-stream" \
  --data-binary @build/KidoCoach.aab \
  "https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/$PACKAGE/edits/$EDIT_ID/bundles?uploadType=media" | json versionCode)
echo "   uploaded versionCode $VERSION_CODE"
curl -s -X PUT -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"track\":\"$TRACK\",\"releases\":[{\"versionCodes\":[\"$VERSION_CODE\"],\"status\":\"$RELEASE_STATUS\"}]}" \
  "$API/edits/$EDIT_ID/tracks/$TRACK" | json track >/dev/null
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Length: 0" "$API/edits/$EDIT_ID:commit" | json id >/dev/null
echo "🎉 versionCode $VERSION_CODE is on the $TRACK track ($RELEASE_STATUS)."
