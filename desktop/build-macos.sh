#!/bin/sh
# Builds the CoreOps desktop app for macOS (run on a Mac with Xcode and Flutter):
#   build/macos/Build/Products/Release/CoreOps.app  and  build/CoreOps.dmg
set -e
cd "$(dirname "$0")"
flutter pub get
flutter build macos --release
APP="build/macos/Build/Products/Release/CoreOps.app"
rm -f build/CoreOps.dmg
hdiutil create -volname CoreOps -srcfolder "$APP" -ov -format UDZO build/CoreOps.dmg
echo "Built: $APP and build/CoreOps.dmg"
echo "To share outside your Macs, sign and notarize it with your Apple Developer ID."
