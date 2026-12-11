# dsh-mySubagentVision

DSH-плагин: внешнее зрение для моделей, которые не принимают изображения. Тред
получает картинку без ошибки, описание приходит текстом в том же запросе, а
повторный вопрос к картинке задаётся инструментом `vision_ask`.

[![ci](https://github.com/ShelMX/dsh-mySubagentVision/actions/workflows/ci.yml/badge.svg)](https://github.com/ShelMX/dsh-mySubagentVision/actions/workflows/ci.yml)
[![release](https://img.shields.io/github/v/release/ShelMX/dsh-mySubagentVision)](https://github.com/ShelMX/dsh-mySubagentVision/releases)
[![license](https://img.shields.io/badge/license-MIT%20%2F%20CC%20BY%204.0-blue)](LICENSE)

Русский · [English](README.en.md) · [中文](README.zh.md)

## Статус и платформы

| Параметр | Значение |
|---|---|
| Состояние | экспериментальный |
| ОС | Ubuntu 22.04 / 24.04, macOS 14+ |
| DSH | ≥ 0.2.2-rc.5, профиль `web` или `desktop` |
| Рантайм | Node.js ≥ 22.15 |
| Данные | JSON-кэш в `~/.dsh/plugin-data/dsh-mySubagentVision/cache.json` |
| Порты | своих портов нет; страница и API живут на порту DSH |

Проверено на macOS 14 и Ubuntu 24.04, 2026-12-11. Другие ОС не проверялись.

## Возможности

| Возможность | Что делает | Лимит |
|---|---|---|
| Теневые модели | добавляет `<Провайдер> · MyVision` с теми же id и `image` в `inputModalities` | только первый вариант модели у провайдера |
| Описание картинки | читает байты из attachment-store, вызывает распознаватель, заменяет `image` текстом | один распознаватель в первой версии |
| `vision_ask` | повторный вопрос по `attachmentId`, минуя кэш описаний | только вложения из store |
| Кэш | ключ `sha256 + recognizer + model + профиль + язык` | TTL 30 дней, 200 МБ |
| Профили | `screenshot`, `document`, `freeform`; можно отметить несколько | объединяются в один запрос |
| Язык | `en` или «на языке пользователя» | по вопросу, иначе по языку интерфейса |
| Локальные модели | macOS — через гейт `@local/local-models`; Linux — встроенный балансировщик | гейт и балансировщик описаны в `docs/CONFIG.md` |

## Схемы

- [Архитектура](design/dsh-mySubagentVision.html) — интерактивная схема.
- [Последовательность](design/dsh-mySubagentVision-sequence.html) — путь картинки.

![Архитектура](design/dsh-mySubagentVision.png)

![Последовательность](design/dsh-mySubagentVision-sequence.png)

GitHub показывает HTML как исходник; PNG выше — статичный предпросмотр, а HTML
открывается локально или через «Download».

## Установка

```bash
git clone https://github.com/ShelMX/dsh-mySubagentVision.git
cd dsh-mySubagentVision
./install.sh                      # профиль по умолчанию: desktop
# или: ./install.sh ~/.dsh/profiles/web
./scripts/verify.sh
```

После установки клиентской половины перезапустите оболочку: клиентские модули
сканируются при старте приложения. Хост-половина подхватывается живым reload-ом
Cordis. Полный протокол — [`AGENTS.md`](AGENTS.md), параметры — [`docs/CONFIG.md`](docs/CONFIG.md).

## Настройка

| Параметр | По умолчанию | Смысл |
|---|---|---|
| `wrapped` | пусто | пары `provider` + `model`, которые получают зрение |
| `recognizer.kind` | `provider` | `provider` или `door`; вычисляется из `balancer` |
| `recognizer.provider` / `model` | пусто | модель распознавания из каталога DSH |
| `defaultProfiles` | `["screenshot"]` | один или несколько профилей описания |
| `language` | `user` | `en` или язык пользователя |
| `balancer` | `builtin` | `builtin` для Linux, `custom` для macOS-гейта |
| `maxTokens` / `timeoutMs` | `1600` / `120000` | лимиты ответа распознавателя |
| `cache.ttlDays` / `maxBytes` | `30` / `200 МБ` | срок и размер кэша |

Модель распознавания выбирается в форме плагина; список для macOS-гейта приходит
из `localModels.models('vision')`, а для остальных — из каталога DSH. Настройка
«vision» в профиле DSH не влияет на выбор: плагин смотрит метаданные модели.

## Зависимости

| Имя | Зачем | Ссылка | Версия | Лицензия | Обязательность |
|---|---|---|---|---|---|
| DeepSeek Harness | хост плагина | https://github.com/deepseek-ai/DeepSeek-Harness | ≥ 0.2.2-rc.5 | MIT | обязательна |
| Node.js | рантайм плагина | https://nodejs.org/ | ≥ 22.15 | MIT | обязательна |
| `@local/local-models` | macOS-гейт локальных моделей | локальный плагин профиля, публичного репозитория нет | — | — | опциональна |
| llama-swap | встроенный балансировщик Linux | https://github.com/mostlygeek/llama-swap | ≥ 0.2 | MIT | опциональна |
| Ollama | локальный распознаватель | https://ollama.com/ | ≥ 0.5 | MIT | опциональна |

Плагин не содержит npm-зависимостей; тесты используют встроенный `node:test`.

## Безопасность

- Секретов в репозитории нет; `scripts/repo_secret_scan.py` проверяет это в CI.
- Плагин не хранит байты картинок: описания кэшируются только текстом, вложения
  остаются в attachment-store DSH.
- На macOS запуск идёт через Host-сервис гейта; на Linux встроенный балансировщик
  обращается только к `127.0.0.1` и только для выгрузки/загрузки моделей.
- `vision_ask` принимает только `attachmentId`; произвольные пути хоста отклоняются.
- Об уязвимости — по [`SECURITY.md`](SECURITY.md), не публичным issue.

## Разработка

```bash
npm test
node --check index.js && node --check client.js
python3 scripts/repo_secret_scan.py .
bash scripts/verify.sh
```

Гейты перед выпуском — «Стандарт оформления репозиториев» в воркспейсе проекта,
`docs/REPO-STANDARD.md`, §9.

## Выпуски

[`CHANGELOG.md`](CHANGELOG.md) и [Releases](https://github.com/ShelMX/dsh-mySubagentVision/releases).

## Ограничения

- Один распознаватель в первой версии; несколько — следующая версия.
- Встроенный балансировщик Linux знает loopback-адреса llama-swap (`:8081`) и
  Ollama (`:11434`); адреса не настраиваются в первой версии.
- Кэш описаний локален и не синхронизируется между устройствами.
- `vision_ask` не принимает URL и произвольные пути.
- Другие ОС, кроме macOS 14 и Ubuntu 22.04/24.04, не проверялись.

## Лицензия

MIT (код) / [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (документация).
Полный текст — [`LICENSE`](LICENSE).
