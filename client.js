// dsh-mySubagentVision — browser half.
//
// One page: the bundle's own configuration inside Plugins
// (`plugins.bundle.config`, key = package name). The form owns its draft and
// writes through the Host route `/plugin/myvision/api/save`; the page's `form`
// prop is not used. Resources are registered inside `apply`; the factory is
// side-effect free.

window.__ModuleLoader__.load({
  id: 'dsh-mySubagentVision',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    const API = '/plugin/myvision/api'

    async function api(path, init) {
      const response = await fetch(API + path, init)
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        const error = new Error(data?.error || `HTTP ${response.status}`)
        error.status = response.status
        throw error
      }
      return data
    }

    const CSS = `
      .myvision-settings { display:flex; flex-direction:column; gap:18px; color:var(--dsw-alias-label-primary); font-size:13px; line-height:1.5; }
      .myvision-section { border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-1); border-radius:10px; padding:14px 16px; display:flex; flex-direction:column; gap:12px; }
      .myvision-section h3 { margin:0; font-size:13px; font-weight:600; }
      .myvision-row { display:flex; flex-direction:column; gap:4px; }
      .myvision-label { font-size:12px; color:var(--dsw-alias-label-secondary); }
      .myvision-hint { font-size:11.5px; color:var(--dsw-alias-label-caption); }
      .myvision-error { font-size:11.5px; color:var(--dsw-alias-state-error-primary); white-space:pre-wrap; }
      .myvision-ok { font-size:11.5px; color:var(--dsw-alias-state-success-primary); white-space:pre-wrap; }
      .myvision-input, .myvision-select { box-sizing:border-box; width:100%; max-width:620px; padding:7px 9px; font:inherit; font-size:12.5px; border-radius:7px; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); }
      .myvision-static { box-sizing:border-box; width:100%; max-width:620px; padding:7px 9px; font-size:12.5px; border-radius:7px; border:1px dashed var(--dsw-alias-border-l2); color:var(--dsw-alias-label-secondary); }
      .myvision-grid { display:flex; gap:8px; align-items:end; flex-wrap:wrap; }
      .myvision-grid > * { flex:1 1 220px; }
      .myvision-actions { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
      .myvision-button { font:inherit; font-size:12.5px; padding:7px 14px; border-radius:7px; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); cursor:pointer; }
      .myvision-button:disabled { opacity:.55; cursor:default; }
      .myvision-button.primary { background:var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary)); border-color:transparent; color:var(--dsw-alias-label-primary-inverted, #fff); font-weight:600; }
      .myvision-button.primary:disabled { opacity:.55; }
      .myvision-check-group { display:flex; flex-direction:column; gap:6px; }
      .myvision-warning { font-size:11.5px; color:var(--dsw-alias-state-warning-primary); }
      .myvision-lock { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:11.5px; padding:7px 9px; border-radius:7px; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); }
      .myvision-spinner { display:inline-block; width:11px; height:11px; margin-right:7px; border:2px solid var(--dsw-alias-border-l2); border-top-color:var(--dsw-alias-label-primary); border-radius:50%; animation:myvision-spin .8s linear infinite; vertical-align:-1px; }
      @keyframes myvision-spin { to { transform:rotate(360deg); } }
      .myvision-wrapped-row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; padding:8px; border:1px dashed var(--dsw-alias-border-l2); border-radius:8px; }
      .myvision-wrapped-row > * { flex:1 1 200px; }
      .myvision-check { display:flex; gap:7px; align-items:center; font-size:12.5px; }
    `

    function looksLocal(provider) {
      const id = String(provider ?? '').toLowerCase()
      if (id.includes('cloud') || id.includes('deepseek-account')) return false
      return id.includes('ollama') || id.includes('lmstudio') || id.includes('local') || id.includes('vllm')
    }

    function option(value, label) {
      return h('option', { key: String(value), value }, label)
    }

    function emptyRow(state) {
      const models = state.models ?? []
      const provider = (state.providers ?? []).find(row => models.some(model => model.provider === row.id))
      const model = provider ? models.find(row => row.provider === provider.id) : undefined
      return { provider: provider?.id ?? '', model: model?.id ?? '' }
    }

    function SettingsForm() {
      const [snapshot, setSnapshot] = useState(null)
      const [draft, setDraft] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [test, setTest] = useState(null)
      const [phase, setPhase] = useState('')

      const load = async () => {
        try {
          const data = await api('/state')
          setSnapshot(data)
          setDraft(data.config)
          setError('')
        } catch (problem) {
          setError(String(problem?.message ?? problem))
        }
      }

      useEffect(() => { void load() }, [])

      if (!snapshot || !draft) {
        return h('div', { className: 'myvision-settings' },
          h('style', null, CSS),
          error ? h('div', { className: 'myvision-error', role: 'alert' }, error) : h('div', { className: 'myvision-hint' }, 'Загрузка настроек…'))
      }

      const providers = snapshot.providers ?? []
      const models = snapshot.models ?? []
      const modelsOf = provider => models.filter(row => row.provider === provider)
      const visionModels = models.filter(row => row.vision === true)
      const patch = part => setDraft(current => ({ ...current, ...part }))
      const rec = draft.recognizer
      const doorScript = rec.doorScript || snapshot.doorScript || ''
      const doorLocked = snapshot.doorLocked === true && Boolean(snapshot.doorScript)
      const doorModel = snapshot.doorModel || null
      const localModels = Array.isArray(snapshot.localModels) ? snapshot.localModels : []
      const profiles = draft.defaultProfiles ?? [draft.defaultProfile]
      const toggleProfile = (profile, checked) => {
        const next = checked ? [...new Set([...profiles, profile])] : profiles.filter(row => row !== profile)
        if (next.length === 0) return
        patch({ defaultProfiles: next, defaultProfile: next[0] })
      }

      const dirty = JSON.stringify(draft) !== JSON.stringify(snapshot.config)

      const save = async () => {
        setBusy(true); setError(''); setNotice('')
        try {
          const saved = await api('/save', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ config: draft }),
          })
          setSnapshot(current => ({ ...current, config: saved.config }))
          setDraft(saved.config)
          setNotice('Сохранено. Настройка применилась к новым запросам.')
        } catch (problem) {
          setError(String(problem?.message ?? problem))
        } finally { setBusy(false) }
      }

      const runTest = async () => {
        setPhase('test'); setError(''); setNotice(''); setTest(null)
        try {
          const result = await api('/test', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ config: draft }),
          })
          setTest(result)
        } catch (problem) {
          setError(String(problem?.message ?? problem))
        } finally { setPhase('') }
      }

      const clearCache = async () => {
        setBusy(true); setPhase('cache'); setError(''); setNotice('')
        try {
          const result = await api('/cache/clear', { method: 'POST' })
          setNotice(`Кэш очищен: ${result.cache?.entries ?? 0} записей.`)
        } catch (problem) {
          setError(String(problem?.message ?? problem))
        } finally { setBusy(false); setPhase('') }
      }

      const wrappedRows = draft.wrapped.map((row, index) => {
        const rowModels = modelsOf(row.provider)
        return h('div', { className: 'myvision-wrapped-row', key: `wrapped-${index}` },
          h('select', {
            className: 'myvision-select',
            value: row.provider,
            onChange: event => {
              const provider = event.target.value
              const first = modelsOf(provider)[0]?.id ?? ''
              setDraft(current => {
                const wrapped = current.wrapped.slice()
                wrapped[index] = { provider, model: first }
                return { ...current, wrapped }
              })
            },
          }, providers.map(provider => option(provider.id, provider.name || provider.id))),
          h('select', {
            className: 'myvision-select',
            value: row.model,
            onChange: event => {
              const model = event.target.value
              setDraft(current => {
                const wrapped = current.wrapped.slice()
                wrapped[index] = { ...wrapped[index], model }
                return { ...current, wrapped }
              })
            },
          }, rowModels.map(model => option(model.id, `${model.name}${model.vision ? ' · vision' : ''}`))),
          h('button', {
            type: 'button',
            className: 'myvision-button',
            disabled: busy,
            onClick: () => setDraft(current => ({ ...current, wrapped: current.wrapped.filter((_, i) => i !== index) })),
          }, 'Убрать'))
      })

      const wrappedEmpty = draft.wrapped.length === 0
      const section = (title, ...children) => h('section', { className: 'myvision-section' },
        h('h3', null, title), ...children)

      return h('div', { className: 'myvision-settings' },
        h('style', null, CSS),
        h('div', { className: 'myvision-hint' },
          'Модель в треде остаётся текстовой. Картинка распознаётся выбранной моделью, а в запрос уходит текстовое описание.'),
        h('div', { className: 'myvision-warning' },
          'В селекторе моделей выберите вариант с пометкой «· MyVision». Если выбрана обычная модель, DSH отклонит картинку '
          + 'до того, как плагин её увидит.',
          draft.wrapped.length
            ? h('div', { className: 'myvision-hint' },
              'Нужный вариант: ' + draft.wrapped.map(row => `${row.model || 'модель'} · MyVision`).join(', ')
              + (draft.wrapped.length > 1 ? ' (у каждой обёрнутой модели свой вариант).' : '.'))
            : null),

        section('Обёрнутые модели (получают зрение)',
          h('div', { className: 'myvision-hint' },
            wrappedEmpty
              ? 'Пока ни одна модель не обёрнута. Можно обернуть несколько моделей одного или разных провайдеров.'
              : 'Для каждой обёрнутой модели в списке появится отдельный вариант с пометкой MyVision.'),
          ...wrappedRows,
          h('div', { className: 'myvision-actions' },
            h('button', {
              type: 'button',
              className: 'myvision-button',
              disabled: busy,
              onClick: () => setDraft(current => ({ ...current, wrapped: [...current.wrapped, emptyRow(snapshot)] })),
            }, '+ Добавить модель'))),

        section('Модель распознавания',
          h('div', { className: 'myvision-row' },
            h('span', { className: 'myvision-label' }, 'Балансировщик'),
            h('select', {
              className: 'myvision-select',
              value: draft.balancer,
              onChange: event => {
                const balancer = event.target.value
                patch({ balancer, recognizer: { ...rec, kind: balancer === 'custom' ? 'door' : 'provider' } })
              },
            },
            option('builtin', 'Встроенный (llama-swap + Ollama, Linux)'),
            option('custom', 'Кастомный (macOS: локальная дверь)'))),
          draft.balancer === 'custom'
            ? h('div', null,
              h('div', { className: 'myvision-row' },
                h('span', { className: 'myvision-label' }, 'Локальная модель со зрением'),
                h('select', {
                  className: 'myvision-select',
                  value: localModels.some(model => model.name === rec.model) ? rec.model : (localModels[0]?.name ?? rec.model),
                  onChange: event => patch({ recognizer: { ...rec, model: event.target.value } }),
                },
                localModels.length
                  ? localModels.map(model => option(model.name, `${model.name}${typeof model.gb === 'number' ? ` (${model.gb.toFixed(1)} GB)` : ''}`))
                  : option(rec.model || '', rec.model || (doorModel ? `${doorModel.model} — роль ${doorModel.role}` : 'модели не найдены')))),
              h('div', { className: 'myvision-hint' },
                'Список и запуск идут через @local/local-models: его гейт проверяет RAM, слот и TTL. '
                + 'Выбранная модель получает картинку явно; другие модели плагин не трогает.'),
              snapshot.localModelsError
                ? h('div', { className: 'myvision-error' }, `Гейт не отдал список моделей: ${snapshot.localModelsError}`)
                : null,
              h('div', { className: 'myvision-row' },
                h('span', { className: 'myvision-label' }, 'Путь к двери (резерв)'),
                h('input', {
                  className: 'myvision-input',
                  value: doorScript,
                  readOnly: doorLocked,
                  placeholder: 'scripts/local_model_door.py',
                  onChange: event => patch({ recognizer: { ...rec, doorScript: event.target.value } }),
                })),
              h('div', { className: 'myvision-hint' },
                'Если гейт не установлен, плагин откатывается на прямой вызов scripts/local_model_door.py с --lane mac. '
                + 'TTL и выгрузку в обоих случаях решает локальный слой, плагин их не переопределяет.'),
              h('div', { className: 'myvision-hint' },
                doorLocked
                  ? 'Путь найден автоматически и зафиксирован установщиком. Поле не редактируется.'
                  : 'Дверь не найдена автоматически. Укажите путь к scripts/local_model_door.py вручную.'))
            : h('div', { className: 'myvision-grid' },
              h('div', { className: 'myvision-row' },
                h('span', { className: 'myvision-label' }, 'Провайдер'),
                h('select', {
                  className: 'myvision-select',
                  value: rec.provider,
                  onChange: event => {
                    const provider = event.target.value
                    const first = visionModels.find(row => row.provider === provider)?.id ?? ''
                    patch({ recognizer: { ...rec, provider, model: first, local: looksLocal(provider) } })
                  },
                }, providers.map(provider => option(provider.id, provider.name || provider.id)))),
              h('div', { className: 'myvision-row' },
                h('span', { className: 'myvision-label' }, 'Модель со зрением'),
                h('select', {
                  className: 'myvision-select',
                  value: rec.model,
                  onChange: event => patch({ recognizer: { ...rec, model: event.target.value } }),
                }, visionModels.filter(row => row.provider === rec.provider).map(model => option(model.id, model.name)))),
              h('label', { className: 'myvision-check' },
                h('input', {
                  type: 'checkbox',
                  checked: rec.local === true,
                  onChange: event => patch({ recognizer: { ...rec, local: event.target.checked } }),
                }),
                'Модель распознавания работает локально')),
          draft.balancer === 'builtin' && rec.local !== true
            ? h('div', { className: 'myvision-warning' },
              'Облачная модель: изображение будет отправлено провайдеру. Согласие не запрашивается — это предупреждение.')
            : null,
          h('div', { className: 'myvision-hint' },
            'Встроенный балансировщик выгружает обёрнутую модель из llama-swap перед распознаванием и распознаватель из Ollama после. '
            + 'Следующий запрос к обёрнутой модели загружает её обратно. Кастомный режим — это macOS и локальная дверь.'),
          h('div', { className: 'myvision-hint' },
            'В списке только модели, которые сами сообщают поддержку изображений. Галочка «vision» в настройках DSH на это не влияет.')),

        section('Поведение',
          h('div', { className: 'myvision-row' },
            h('span', { className: 'myvision-label' }, 'Профили по умолчанию'),
            h('div', { className: 'myvision-check-group' },
              [['screenshot', 'Скриншот / интерфейс'], ['document', 'Документ / текст'], ['freeform', 'Свободно']]
                .map(([value, label]) => h('label', { className: 'myvision-check', key: value },
                  h('input', {
                    type: 'checkbox',
                    checked: profiles.includes(value),
                    onChange: event => toggleProfile(value, event.target.checked),
                  }),
                  label))),
            h('div', { className: 'myvision-hint' },
              'Несколько профилей объединяются в один запрос: модель получает все инструкции сразу и возвращает одно описание. '
              + 'Это дешевле, чем отдельные запросы на каждый профиль.')),
          h('div', { className: 'myvision-row' },
            h('span', { className: 'myvision-label' }, 'Язык описания'),
            h('select', {
              className: 'myvision-select',
              value: draft.language,
              onChange: event => patch({ language: event.target.value }),
            }, option('en', 'English'), option('user', 'На языке пользователя'))),
          h('div', { className: 'myvision-hint' },
            '«На языке пользователя» — по тексту вопроса; если текста нет, по языку интерфейса.')),

        section('Лимиты',
          h('div', { className: 'myvision-grid' },
            h('div', { className: 'myvision-row' },
              h('span', { className: 'myvision-label' }, 'Максимум токенов ответа'),
              h('input', {
                className: 'myvision-input', type: 'number', min: 64, max: 8192, value: draft.maxTokens,
                onChange: event => patch({ maxTokens: Number(event.target.value) }),
              })),
            h('div', { className: 'myvision-row' },
              h('span', { className: 'myvision-label' }, 'Таймаут, мс'),
              h('input', {
                className: 'myvision-input', type: 'number', min: 5000, max: 600000, step: 1000, value: draft.timeoutMs,
                onChange: event => patch({ timeoutMs: Number(event.target.value) }),
              })))),

        h('div', { className: 'myvision-actions' },
          h('button', { type: 'button', className: 'myvision-button primary', disabled: busy || phase !== '' || !dirty, onClick: save }, busy ? 'Сохраняю…' : 'Сохранить'),
          h('button', { type: 'button', className: 'myvision-button', disabled: busy || phase !== '', onClick: runTest },
            phase === 'test' ? h('span', null, h('span', { className: 'myvision-spinner' }), 'Проверяю…') : 'Проверить распознавание'),
          h('button', { type: 'button', className: 'myvision-button', disabled: busy || phase !== '', onClick: clearCache },
            phase === 'cache' ? 'Очищаю…' : 'Очистить кэш')),
        phase === 'test' ? h('div', { className: 'myvision-hint' }, 'Тест отправляет красную тестовую картинку в выбранный распознаватель. Это может занять до таймаута.') : null,
        error ? h('div', { className: 'myvision-error', role: 'alert' }, error) : null,
        notice ? h('div', { className: 'myvision-ok' }, notice) : null,
        test
          ? h('div', { className: test.ok ? 'myvision-ok' : 'myvision-error' },
            test.ok ? `Модель ответила за ${test.ms} мс: ${test.text}` : `Не получилось: ${test.error}`)
          : null)
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const style = document.createElement('style')
        style.dataset.myvision = '1'
        style.textContent = CSS
        document.head.appendChild(style)
        ctx.effect(() => () => style.remove(), 'myvision: settings styles')
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: 'dsh-mySubagentVision',
        }, SettingsForm))
      },
    }
  },
})
