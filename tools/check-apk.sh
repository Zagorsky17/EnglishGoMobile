#!/bin/bash
# Печатает только номер версии, чтобы сценарий подписи получил имя артефакта из APK.
set -euo pipefail
aapt="${ANDROID_HOME:-$HOME/Library/Android/sdk}/build-tools/36.0.0/aapt"
pkg=io.github.zagorsky17.englishgo
own="$pkg.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"
info=$("$aapt" dump badging "$1")
permissions=$("$aapt" dump permissions "$1")
[[ $info == "package: name='$pkg' "* && $info != *application-debuggable* &&
   $permissions == "package: $pkg
uses-permission: name='android.permission.RECORD_AUDIO'
permission: $own
uses-permission: name='$own'" ]] || {
    echo 'Изменились пакет, разрешения или режим отладки. Проверьте манифест APK.' >&2
    exit 1
}
code=$(sed -nE "1s/.*versionCode='([0-9]+)'.*/\1/p" <<< "$info")
version=$(sed -nE "1s/.*versionName='([^']+)'.*/\1/p" <<< "$info")
[[ $code =~ ^[1-9][0-9]*$ && $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-z0-9.]+)?$ ]] || exit 1
tags=$(git tag --list 'v[0-9]*')
[[ -n $tags ]] || { echo 'Нет меток выпусков. Выполните git fetch --tags.' >&2; exit 1; }
while read -r tag; do
    previous=$(git show "$tag:app/build.gradle.kts" | awk '/^[ ]+versionCode =/ {print $3}')
    [[ $previous =~ ^[0-9]+$ && $code -gt $previous && v$version != "$tag" ]] || {
        echo "Проверьте versionCode и versionName относительно $tag." >&2
        exit 1
    }
done <<< "$tags"
echo "$version"
