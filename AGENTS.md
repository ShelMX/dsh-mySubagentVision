# Правила для агента: dsh-mySubagentVision

Продукт: DSH-плагин внешнего зрения для моделей без `image`. Среда: Ubuntu 22.04/24.04
или macOS 14+, DSH с профилем `web` или `desktop`, Node.js ≥ 22.15.
Порядок шагов — `docs/REPO-STANDARD.md` §6; шаг пропускается только с пометкой
«не применимо, потому что …».

## 1. Проверка соответствия

| Что | Команда | Ожидается |
|---|---|---|
| ОС | `lsb_release -ds` или `sw_vers` | Ubuntu 22.04/24.04 или macOS 14+ |
| DSH | `dsh --version` | ≥ 0.2.2-rc.5 |
| Профиль | `ls ~/.dsh/profiles/desktop` или `ls ~/.dsh/profiles/web` | каталог существует |
| Node.js | `node --version` | ≥ v22.15 |
| git | `git --version` | ≥ 2.30 |
| Свободный порт | `lsof -nP -iTCP -sTCP:LISTEN | grep <порт DSH>` | наш процесс DSH |

Не сошёлся любой пункт → **стоп**, назвать пункт и что ожидалось. Нельзя продолжать
«посмотреть, что выйдет».

## 2. Портирование

- Другой вид DSH: `install.sh` принимает каталог профиля; для Web —
  `~/.dsh/profiles/web`, для Desktop — `~/.dsh/profiles/desktop`.
- Другая ОС: macOS использует гейт `@local/local-models`; Linux — встроенный
  балансировщик. Меняется только выбор `balancer` в настройке, код один.
- Проверено: macOS 14, Ubuntu 24.04. Не проверено: Windows и другие профили —
  считать неизвестным.

## 3. Установка

```bash
git clone https://github.com/ShelMX/dsh-mySubagentVision.git
cd dsh-mySubagentVision
./install.sh
# для web-профиля: ./install.sh ~/.dsh/profiles/web
./scripts/verify.sh
```

`install.sh` кладёт symlink в `node_modules` профиля, добавляет пакет в
`dsh.profile.bundles` профиля и строку `my-subagent-vision` в `cordis.patch.yml`.
Проверка загрузки: страница Plugins → dsh-mySubagentVision; Host отвечает
`{"ok":true}` на `GET /plugin/myvision/api/state`.

## 4. Зависимости

Обязательны только DSH и Node.js. `@local/local-models` нужен для локальных моделей
macOS; llama-swap и Ollama — для локального распознавания на Linux. Установка
каждой опциональной зависимости:

```bash
ls ~/.dsh/profiles/desktop/node_modules/@local/local-models   # macOS-гейт, если нужен
curl -fsS http://127.0.0.1:11434/api/tags >/dev/null && echo ollama-ok
```

Проверка после каждого шага: команда → ожидаемый ответ; иначе остановиться.

## 5. Настройка

1. Открыть Plugins → dsh-mySubagentVision.
2. Добавить обёрнутую модель (провайдер + модель) и выбрать её вариант `… · MyVision`
   в селекторе модели.
3. Выбрать распознаватель: провайдер + модель либо локальную модель из списка гейта.
4. Сохранить; проверить кнопкой «Проверить распознавание».
5. Проверка успеха: `GET /plugin/myvision/api/state` → `config.recognizer` заполнен,
   `/test` возвращает `{"ok":true}`; в новом треде картинка не даёт ошибку.
6. Откат: удалить строку `my-subagent-vision` из `cordis.patch.yml` и пакет из
   `dsh.profile.bundles`; перезапустить приложение.

Пользователь вводит значения сам; агент не читает и не печатает токены/ключи.

## 6. Обновление и откат

```bash
git fetch --tags
git checkout v0.1.0        # или новый тег
./install.sh
./scripts/verify.sh
```

После обновления клиентской половины — перезапуск приложения; хост подхватывается
живым reload-ом. Откат: `git checkout <прежний тег>`, `./install.sh`, проверка.
Опубликованный тег не переносится; ошибка лечится следующим patch.

## 7. Правила поведения

- Секреты не читаются и не печатаются: значения вводит человек.
- Живой профиль `~/.dsh/profiles/**` вручную не правится; только `install.sh`.
- Перезапуск DSH — только через `bash scripts/restart_gate.sh` в воркспейсе.
- Перед словом «готово» — `npm test`, `python3 scripts/repo_secret_scan.py .`,
  `bash scripts/verify.sh`; результат — в ответе, не «тесты зелёные».
- Не отключать чужие плагины и не менять их настройки.
- `vision_ask` не расширять до произвольных путей без отдельного решения владельца.

## 8. Что нельзя менять

- Публичные имена операций, поля конфига и формат ответа `/api/*`.
- Схему attachment-store и чужие namespace настроек.
- Формулировку задачи и критерии приёмки.
- Секреты, реальные адреса и id в примерах; только плейсхолдеры.
- Схему БД без миграции.

Проверено: macOS 14 и Ubuntu 24.04, 2026-12-11, владелец.
