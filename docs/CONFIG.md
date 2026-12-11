# Конфигурация — dsh-mySubagentVision

Все значения хранятся в конфиге плагина в профиле DSH. Секреты сюда не входят.

| Поле | Тип | По умолчанию | Смысл |
|---|---|---|---|
| `wrapped` | `{provider, model}[]` | `[]` | модели, которые получают зрение |
| `recognizer.kind` | `provider` \| `door` | `provider` | вычисляется из `balancer` |
| `recognizer.provider` | string | `''` | провайдер распознавателя |
| `recognizer.model` | string | `''` | модель распознавателя |
| `recognizer.doorScript` | string | автоопределение | путь к CLI-двери, резерв |
| `recognizer.local` | boolean | `false` | модель работает локально; влияет на предупреждение |
| `defaultProfiles` | string[] | `["screenshot"]` | `screenshot`, `document`, `freeform` |
| `language` | `en` \| `user` | `user` | язык описания |
| `balancer` | `builtin` \| `custom` | `builtin` | Linux — `builtin`, macOS-гейт — `custom` |
| `maxTokens` | number | `1600` | лимит ответа распознавателя, 64…8192 |
| `timeoutMs` | number | `120000` | таймаут, 5000…600000 |
| `cache.ttlDays` | number | `30` | срок жизни описания, 1…365 |
| `cache.maxBytes` | number | `209715200` | лимит кэша, 1 МБ…2 ГБ |

## Режимы балансировщика

### `builtin`

Для Linux-сервера с llama-swap:

1. перед распознаванием выгружает обёрнутую модель через
   `POST http://127.0.0.1:8081/api/models/unload/<model>`;
2. вызывает распознаватель через провайдера DSH;
3. после ответа просит `localModels.unload()`, если гейт есть; иначе выгружает
   распознаватель через `POST http://127.0.0.1:11434/api/generate` с `keep_alive: 0`.

Ошибки шагов 1 и 3 не ломают распознавание: они пишутся в лог, ответ всё равно
возвращается.

### `custom`

Для macOS с плагином `@local/local-models`:

1. список моделей — `localModels.models('vision')`;
2. запуск — `localModels.run({model, images, prompt, ...})`;
3. RAM, слот и TTL остаются у гейта; плагин их не переопределяет.

Если гейта нет, остаётся резервный вызов локальной двери (если она установлена)
с ролью `vision` и `--lane mac`. Путь определяется автоматически и в форме не
редактируется.

## Проверка выбора модели

Форма показывает только модели, которые сами сообщают поддержку изображений:
`resolveModelInfo(...).inputModalities` или discovery-поле провайдера. Галочка
«vision» в настройках DSH на это не влияет. Теневые провайдеры `myvision-*`
в качестве распознавателя запрещены — иначе рекурсия.

## Кэш

Файл `~/.dsh/plugin-data/dsh-mySubagentVision/cache.json`; ключ включает
`sha256`, сигнатуру распознавателя, профили и язык. Очистка — кнопкой в форме или
удалением файла при остановленном DSH. Кэш не синхронизируется между устройствами.
