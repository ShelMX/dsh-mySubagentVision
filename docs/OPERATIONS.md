# Операции — dsh-mySubagentVision

## Установка

```bash
git clone https://github.com/ShelMX/dsh-mySubagentVision.git
cd dsh-mySubagentVision
./install.sh
./scripts/verify.sh
```

Для Web-профиля: `./install.sh ~/.dsh/profiles/web`. Для Desktop:
`./install.sh ~/.dsh/profiles/desktop`.

Установщик делает три вещи: symlink в `node_modules` профиля, запись в
`dsh.profile.bundles` и строку `my-subagent-vision` в `cordis.patch.yml`. Повторный
запуск идемпотентен.

## Обновление

```bash
git fetch --tags
git checkout v0.1.0
./install.sh
./scripts/verify.sh
```

Клиентская половина сканируется при старте приложения; после обновления нужен
перезапуск оболочки. Хост-половина подхватывается живым reload-ом Cordis.

## Откат

```bash
git checkout <прежний тег>
./install.sh
./scripts/verify.sh
```

Если откат не помогает: удалить строку `my-subagent-vision` из `cordis.patch.yml`,
убрать пакет из `dsh.profile.bundles`, перезапустить приложение. Исходные модели
при этом работают как раньше.

## Проверки

```bash
npm test
node --check index.js && node --check client.js
python3 scripts/repo_secret_scan.py .
bash scripts/verify.sh
```

`scripts/verify.sh` проверяет Node, синтаксис, тесты, сканер секретов и отсутствие
внутренних имён площадки в публичных файлах.

## Известные отказы

| Симптом | Причина | Что делать |
|---|---|---|
| В селекторе нет `… · MyVision` | плагин не загрузился или модель не обёрнута | проверить Plugins → dsh-mySubagentVision, список `wrapped` |
| Картинка отклоняется до плагина | выбрана исходная модель без `image` | выбрать вариант `… · MyVision` |
| «Модель не видит» в `/test` | распознаватель не поддерживает image | выбрать другую модель; на macOS — из списка гейта |
| Распознавание идёт долго | загрузка/своп локальной модели | увеличить `timeoutMs`; проверить RAM/слот |
| Плашка «изображение недоступно» | таймаут, BUSY, модель выгружена | повторить; проверить провайдера и лог |
| Пустой список локальных моделей | гейт не установлен или не отвечает | включить `@local/local-models` или использовать провайдера |

## Кэш и логи

- Кэш: `~/.dsh/plugin-data/dsh-mySubagentVision/cache.json`; удаляется кнопкой
  «Очистить кэш» или вручную при остановленном DSH.
- Логи: стандартный лог DSH; сообщения плагина начинаются с `myvision:`.
- Диагностика: `GET /plugin/myvision/api/state` (без секретов) и `/test` из формы.

## Ограничения

- Один распознаватель в v1.
- Встроенный балансировщик Linux использует фиксированные loopback-порты.
- Кэш не синхронизируется между устройствами.
