#!/usr/bin/env bash
# Installs the Android SDK in a fresh thread workspace. Needs a network that reaches dl.google.com.
# Running it accepts Google's Android SDK licenses.
# Then: export ANDROID_HOME="$HOME/android-sdk" && ./gradlew assembleRelease
set -euo pipefail
sdk="${ANDROID_HOME:-$HOME/android-sdk}"
tools="$sdk/cmdline-tools/latest"
if [ ! -x "$tools/bin/sdkmanager" ]; then
  tmp="$(mktemp -d)"
  curl -sSfL -o "$tmp/tools.zip" https://dl.google.com/android/repository/commandlinetools-linux-17093898_latest.zip
  unzip -q "$tmp/tools.zip" -d "$tmp/out"
  mkdir -p "$sdk/cmdline-tools"
  mv "$tmp/out/cmdline-tools" "$tools"
  rm -rf "$tmp"
fi
(yes || true) | "$tools/bin/sdkmanager" --licenses >/dev/null
"$tools/bin/sdkmanager" "platforms;android-37.1" "build-tools;36.0.0"
echo "Android SDK ready in $sdk"
