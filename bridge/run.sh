#!/bin/sh
# Builds (if needed) and launches the AirPods head-tracking bridge.
# It runs in the background (no Dock icon). Stop it with: pnpm bridge:stop
set -e
cd "$(dirname "$0")"

APP="build/AirPodsBridge.app"
BIN="$APP/Contents/MacOS/AirPodsBridge"

if [ ! -f "$BIN" ] || [ AirPodsBridge.swift -nt "$BIN" ] || [ Info.plist -nt "$BIN" ]; then
  echo "Building AirPodsBridge..."
  rm -rf "$APP"
  mkdir -p "$APP/Contents/MacOS"
  cp Info.plist "$APP/Contents/Info.plist"
  swiftc -O -swift-version 5 AirPodsBridge.swift -o "$BIN"
  codesign --force --sign - "$APP"
fi

pkill -x AirPodsBridge 2>/dev/null || true
open "$APP"
echo "AirPodsBridge running on ws://localhost:8787"
echo "First run: macOS will ask for Motion & Fitness access — allow it."
echo "Stop it with: pnpm bridge:stop"
