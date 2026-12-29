# Сборка и выпуск APK на macOS

## Инструменты

Проверенная конфигурация на Mac с Apple Silicon — JDK 17, Android SDK Platform 37.0, Build Tools 36.0.0, Android Gradle Plugin 9.5.3 и Gradle 9.9.4. Для проверки учебных модулей нужны Node.js 22.13+ и оболочка Unix, для проверки зависимостей — Python 3 с доверенными корневыми сертификатами. Отдельная установка Gradle и пакетов npm не требуется.

1. Установите [JDK 17](https://docs.aws.amazon.com/corretto/latest/corretto-17-ug/macos-install.html), [Node.js](https://nodejs.org/en/download) и [Android Studio или Command Line Tools](https://developer.android.com/studio). Если установлены только инструменты командной строки, файл `sdkmanager` должен лежать в `cmdline-tools/latest/bin` внутри Android SDK.
2. Клонируйте репозиторий или откройте его существующую рабочую копию. Выполняйте дальнейшие команды из корневой папки.

```sh
git clone https://github.com/Zagorsky17/EnglishGoMobile.git
cd EnglishGoMobile
export JAVA_HOME="$(/usr/libexec/java_home -v 17)"
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/build-tools/36.0.0:$PATH"
java -version
node --version
sdkmanager "platform-tools" "platforms;android-37.0" "build-tools;36.0.0"
```

Если SDK расположен в другой папке, укажите её в `ANDROID_HOME`. Прочитайте и примите применимые лицензии SDK. При первом запуске Gradle загружает инструменты и библиотеки. Для работы установленного приложения они не нужны. Сверяйте изменения версий по [таблице совместимости AGP](https://developer.android.com/build/releases/agp-9-5-0-release-notes) и [контрольным суммам Gradle](https://gradle.org/release-checksums/).

## Проверка и сборка без релизного ключа

```sh
tools/check.sh
./gradlew lintRelease assembleDebug assembleDebugAndroidTest assembleRelease
python3 tools/audit-deps.py
```

- `tools/check.sh` проверяет синтаксис JavaScript, учебные данные, алгоритмы и обработку копий. Ошибка останавливает выполнение.
- `app/build/outputs/apk/debug/app-debug.apk` подписан отладочным ключом. Пакет с суффиксом `.debug` устанавливается рядом с обычным приложением и использует отдельный профиль. Не вводите в него личные данные.
- `app/build/outputs/apk/release/app-release-unsigned.apk` предназначен для последующей подписи. Напрямую его установить нельзя.
- `tools/audit-deps.py` запрашивает базу [OSV](https://google.github.io/osv.dev/api/) для версий Maven-зависимостей приложения. Скрипту нужен интернет на Mac. При найденной уязвимости или недоступности базы выясните причину до публикации.
- [GitHub Actions](../.github/workflows/check.yml) повторяет проверку учебных модулей и Gradle Wrapper, Android Lint и сборку без ключа. Тесты с Android выполняются отдельно по [инструкции](tests.md#повторение-тестов).

## Постоянный ключ

Официальные APK подписывает владелец одним закрытым ключом. Хранилище JKS находится вне проекта в `$HOME/.android-signing/EnglishGoMobile/release.jks`. Права каталога — `700`, файла — `600`. Имя ключа в хранилище — `englishgo`. Пароли хранилища и ключа различаются.

В связке ключей macOS используются две записи паролей приложений. Для обеих учётная запись — `englishgo`.

| Имя записи | Назначение |
|---|---|
| `EnglishGoMobile.release.store` | Открыть хранилище JKS |
| `EnglishGoMobile.release.key` | Подписать APK закрытым ключом |

Перед подписью выполните `git fetch --tags origin`. [Проверка APK](../tools/check-apk.sh) сравнивает код и имя версии с локальными метками выпусков, сверяет пакет и перечень разрешений, отклоняет отладочную сборку. При отсутствии меток или повторном номере сборка остановится. Проверить уже выпущенную версию можно командами из раздела «Проверка подписи».

[Сценарий выпуска](../tools/release.sh) завершает сборку до обращения к связке ключей, передаёт пароли `apksigner` через окружение и убирает их после подписи. Запускайте его только из проверенной рабочей копии. Не используйте режим вывода всех команд `bash -x`. Не отправляйте хранилище и пароли в репозиторий, переменные GitHub Actions, журналы или переписку.

Для независимого приложения задайте собственный `applicationId`, создайте отдельный ключ через [мастер Android Studio](https://developer.android.com/studio/publish/app-signing) и подписывайте собственную сборку. Она не сможет обновить официальный пакет EnglishGo.

### Резервное копирование и восстановление ключа

1. Подключите зашифрованный носитель. На Mac владельца скопируйте на него `release.jks`. В следующем примере замените `OFFLINE` именем подключённого тома. Команда не перезаписывает существующий файл.

```sh
src="$HOME/.android-signing/EnglishGoMobile/release.jks"
dst="/Volumes/OFFLINE/EnglishGoMobile"
test -d /Volumes/OFFLINE && mkdir -m 700 "$dst" &&
  cp -p "$src" "$dst/release.jks" &&
  cmp "$src" "$dst/release.jks" && echo "Копия совпадает"
```

2. Отдельно сохраните оба пароля в защищённом менеджере паролей с независимым восстановлением. Сверьте имена записей и учётную запись в приложении «Связка ключей». Не храните пароли открытым текстом на носителе с JKS.
3. Проверьте копию командой `keytool -list -v -alias englishgo -keystore "$dst/release.jks"`. Введите пароль при запросе. Сравните SHA-256 сертификата с эталоном ниже, не учитывая двоеточия и регистр. Извлеките носитель и храните отдельно от Mac.
4. На новом Mac восстановите JKS по исходному пути с исходными правами. Если файл уже есть, сначала проверьте его отпечаток, не заменяйте его вслепую. Создайте через приложение «Связка ключей» две записи с теми же именами, учётной записью и паролями. Проверьте возможность подписи на локальной сборке и сравните сертификат. Успешный `keytool -list` сам по себе проверяет только доступ к хранилищу.

Утрата закрытого ключа или его пароля исключает обычное обновление установленной версии тем же способом. Создание нового ключа с тем же именем не восстанавливает прежнюю подпись. [Правила подписи Android](https://developer.android.com/studio/publish/app-signing) действуют и при распространении APK через GitHub.

## Проверка подписи

```sh
apksigner verify --verbose --print-certs dist/EnglishGo-v1.4.4.apk
aapt dump permissions dist/EnglishGo-v1.4.4.apk
(cd dist && shasum -a 256 -c EnglishGo-v1.4.4.apk.sha256)
```

В результате `apksigner` должны быть `Verifies` и один подписант. Эталонный SHA-256 сертификата официальной сборки приведён ниже. Сохраните его независимо от APK. Отпечаток сертификата постоянен, контрольная сумма самого APK меняется при выпуске.

```text
2576a820faee3ad279eea417c5f2b676f814430fc9d9dd7b344972d7fe15577d
```

## Выпуск обновления

1. Создайте ветку от актуальной `main`. В [app/build.gradle.kts](../app/build.gradle.kts) оставьте `applicationId = "io.github.zagorsky17.englishgo"`. У версии 1.4.4 внутренний номер `13`. В качестве следующей версии можно указать `versionCode = 14` и `versionName = "1.4.5"`. Для каждого опубликованного APK используйте новый возрастающий [номер версии Android](https://developer.android.com/studio/publish/versioning).
2. Если меняется база или формат экспорта, добавьте [миграции и тесты](architecture.md#миграции). Обновите отчёт о проверках и инструкцию, откройте PR и дождитесь успешной проверки. Объедините изменения в `main`.
3. Из чистой рабочей копии нужного коммита выполните сборку на Mac владельца.

```sh
git status --short
git rev-parse HEAD
python3 tools/audit-deps.py
tools/release.sh
```

Сценарий проверяет идентификатор пакета, формат версии, выравнивание APK, подпись и отпечаток. Он отказывается заменять готовый APK той же версии. За выбор возрастающего `versionCode` отвечает выпускающий. В `dist/` появятся APK и файл `.apk.sha256`. Сохраните для диагностики этой версии также `app/build/outputs/mapping/release/mapping.txt` вне публичной поставки.

4. На тестовом устройстве с предыдущей версией создайте прогресс и экспортируйте копию. Установите новый APK поверх предыдущего и проверьте уровень, статистику, избранное, незавершённое занятие и импорт. При ошибке не удаляйте старый пакет, исправьте причину и повторите проверку.
5. Опубликуйте проверенную пару файлов в GitHub Releases. Для примера 1.4.5 подготовьте описание выпуска в `/tmp/EnglishGo-1.4.5.md` и выполните команды ниже из того же коммита с авторизованным [GitHub CLI](https://cli.github.com/).

```sh
v=1.4.5
(cd dist && shasum -a 256 -c "EnglishGo-v$v.apk.sha256") &&
gh release create "v$v" "dist/EnglishGo-v$v.apk" "dist/EnglishGo-v$v.apk.sha256" \
  --target "$(git rev-parse HEAD)" --title "EnglishGo $v для Android" \
  --notes-file "/tmp/EnglishGo-$v.md"
```

Проверьте скачанный из выпуска файл по сумме и сертификату. Не заменяйте опубликованный APK другим файлом под тем же номером. Пользователь самостоятельно устанавливает обновление через системный установщик.
