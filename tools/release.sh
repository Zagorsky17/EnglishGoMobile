#!/bin/bash
# Запуск на Mac владельца. Закрытый ключ и пароли не участвуют в сборке Gradle.
set -euo pipefail
cd "$(dirname "$0")/.."
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
sdk="$ANDROID_HOME/build-tools/36.0.0"
store="$HOME/.android-signing/EnglishGoMobile/release.jks"
cert=2576a820faee3ad279eea417c5f2b676f814430fc9d9dd7b344972d7fe15577d
test -f "$store" && test "$(stat -f %Lp "$store")" = 600 || { echo 'Проверьте хранилище release.jks и права 600.' >&2; exit 1; }
tools/check.sh
./gradlew lintRelease assembleRelease
input=app/build/outputs/apk/release/app-release-unsigned.apk
info=$("$sdk/aapt" dump badging "$input" | sed -n '1p')
[[ $info == "package: name='io.github.zagorsky17.englishgo' "* ]] || exit 1
version=$(printf '%s' "$info" | sed -E "s/.*versionName='([^']+)'.*/\1/")
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-z0-9.]+)?$ ]] || exit 1
mkdir -p dist
file="EnglishGo-v$version.apk"
test ! -e "dist/$file" || { echo 'APK этой версии уже существует. Проверьте номер выпуска.' >&2; exit 1; }
"$sdk/zipalign" -c -P 16 4 "$input"
EG_STORE=$(security find-generic-password -a englishgo -s EnglishGoMobile.release.store -w)
EG_KEY=$(security find-generic-password -a englishgo -s EnglishGoMobile.release.key -w)
export EG_STORE EG_KEY
"$sdk/apksigner" sign --ks "$store" --ks-key-alias englishgo --ks-pass env:EG_STORE --key-pass env:EG_KEY \
    --v4-signing-enabled false --out "app/build/$file" "$input"
unset EG_STORE EG_KEY
proof=$("$sdk/apksigner" verify --verbose --print-certs "app/build/$file")
printf '%s\n' "$proof"
grep -Fxq "Signer #1 certificate SHA-256 digest: $cert" <<< "$proof"
mv "app/build/$file" dist/
cd dist
shasum -a 256 "$file" > "$file.sha256"
shasum -a 256 -c "$file.sha256"
