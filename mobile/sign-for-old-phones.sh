#!/bin/sh
# For phones that still have a test build (signed with this PC's debug key): signs the release so it
# installs over the old app and keeps its data (Android key rotation). After that update the phone
# accepts only the Vantora release key. New phones get the normal release build.
#   sh sign-for-old-phones.sh build/app/outputs/flutter-apk/app-arm64-v8a-release.apk out.apk
set -e
K="$USERPROFILE/.vantora-signing"
SDK="${ANDROID_HOME:-$LOCALAPPDATA/Android/Sdk}/build-tools/36.0.0/lib/apksigner.jar"
JAVA="${JAVA:-java}"
P=$(sed -n 's/^storePassword=//p' "$K/key.properties" | tr -d '\r'); export P
OLD="--ks $HOME/.android/debug.keystore --ks-key-alias androiddebugkey --ks-pass pass:android"
if [ ! -f "$K/lineage.bin" ]; then
  "$JAVA" -jar "$SDK" rotate --out "$K/lineage.bin" --old-signer $OLD --set-installed-data true --set-shared-uid false --set-permission false --set-rollback false --set-auth false \
    --new-signer --ks "$K/vantora-release.jks" --ks-key-alias vantora --ks-pass env:P
fi
"$JAVA" -jar "$SDK" sign --lineage "$K/lineage.bin" --rotation-min-sdk-version 28 --out "$2" $OLD --next-signer --ks "$K/vantora-release.jks" --ks-key-alias vantora --ks-pass env:P "$1"
"$JAVA" -jar "$SDK" verify --min-sdk-version 29 --print-certs "$2" | grep -i "certificate DN"
