# Contributing

## Разработка

```bash
git clone https://github.com/ShelMX/dsh-mySubagentVision.git
cd dsh-mySubagentVision
npm test
```

Зависимостей нет: тесты используют `node:test`, `node:fs` и поддельный Cordis Host.

## Правила

- Новое поведение — новый тест; тесты гоняют настоящие `/save`, `/test`, `/state`
  и путь `localModels`, а не только чистые функции.
- `client.js` не ходит в Ollama и не знает портов моделей: только API плагина.
  Локальные модели на Mac — через `localModels.run(...)`, не прямым HTTP.
- Модель считается vision-моделью по метаданным провайдера, а не по галочке DSH.
- Секреты, абсолютные домашние пути и токены в репозиторий не попадают.
- Схемы в `design/` — часть контракта: после изменения архитектуры обновите
  `docs/DESIGN.md` и обе HTML-схемы.

## Релиз

1. Поднимите `version` в `package.json`.
2. Добавьте запись в [CHANGELOG.md](CHANGELOG.md).
3. `npm test && npm pack --dry-run`.
4. Коммит `release: X.Y.Z — краткое описание`, аннотированный тег `vX.Y.Z`, push.
