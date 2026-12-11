#!/bin/sh
# Builds the Vantora desktop app for macOS (run on a Mac with Xcode and Flutter):
#   build/macos/Build/Products/Release/Vantora.app  and  build/Vantora.dmg
set -e
cd "$(dirname "$0")"
flutter pub get
flutter build macos --release
APP="build/macos/Build/Products/Release/Vantora.app"
rm -f build/Vantora.dmg
hdiutil create -volname Vantora -srcfolder "$APP" -ov -format UDZO build/Vantora.dmg
echo "Built: $APP and build/Vantora.dmg"
echo "To share outside your Macs, sign and notarize it with your Apple Developer ID."
