/**
 * dsh-mySubagentVision — external vision for text-only DSH models.
 *
 * The Host half registers one shadow provider per wrapped source provider
 * (`myvision-<source>`). The shadow models keep the source model id but
 * advertise `image` input, so DSH's admission gates let pictures into the
 * conversation without faking a capability on the real provider.
 *
 * A request that carries images is translated here: every image block becomes
 * a cached text description produced by the configured recognizer (a DSH
 * catalog model or the local model door CLI), then the request is delegated to
 * the real provider. Failed recognition never fails the turn — the image is
 * replaced by a placeholder.
 *
 * The `vision_ask` tool repeats the recognition for one attachment id, so a
 * model can ask a follow-up question about an image it has already seen.
 * Configuration is saved through DSH's config editor and edited on the plugin
 * page (see client.js).
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE = 'dsh-mySubagentVision'
const ROUTE_ID = 'my-subagent-vision'
const PLUGIN_DIR = fileURLToPath(new URL('.', import.meta.url))
const API_PATH = '/plugin/myvision/api'
const SHADOW_PREFIX = 'myvision-'
const CACHE_VERSION = 1

/** 64x64 red PNG, used only by the settings "test recognizer" button. */
const TEST_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PQQkAAAgEsEty/UMZxgi+hcEKLNO+FgEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQGBywLPLIEA68ZURwAAAABJRU5ErkJggg=='

function detectDoorScript() {
  const candidates = [
    process.env.MYVISION_DOOR_SCRIPT,
    path.resolve(PLUGIN_DIR, '..', '..', 'scripts', 'local_model_door.py'),
    path.resolve(process.cwd(), 'scripts', 'local_model_door.py'),
  ].filter(Boolean)
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
    } catch {
      /* candidate is not readable — try the next one */
    }
  }
  return ''
}

const DETECTED_DOOR = detectDoorScript()

/** The model the macOS door resolves for its vision role, for the settings page. */
function detectDoorModel() {
  if (!DETECTED_DOOR) return null
  try {
    const configPath = path.resolve(path.dirname(DETECTED_DOOR), '..', 'config', 'local-models.json')
    const doorConfig = JSON.parse(readFileSync(configPath, 'utf8'))
    const role = doorConfig?.roles?.vision
    const lane = role?.lanes?.includes?.('mac') ? 'mac' : role?.lanes?.[0]
    const model = lane ? role?.models?.[lane] : undefined
    return typeof model === 'string' && model.trim() ? { role: 'vision', lane, model } : null
  } catch {
    return null
  }
}

const DETECTED_DOOR_MODEL = detectDoorModel()

const DEFAULT_CONFIG = Object.freeze({
  wrapped: [],
  recognizer: { kind: 'provider', provider: '', model: '', doorScript: DETECTED_DOOR, local: false },
  defaultProfile: 'screenshot',
  defaultProfiles: ['screenshot'],
  language: 'user',
  balancer: 'builtin',
  maxTokens: 1600,
  timeoutMs: 120000,
  cache: { ttlDays: 30, maxBytes: 200 * 1024 * 1024 },
})

const PROFILES = new Set(['screenshot', 'document', 'freeform'])
const LANGUAGES = new Set(['en', 'user'])
const BALANCERS = new Set(['builtin', 'custom'])
// Built-in balancer targets the Linux server: llama-swap owns the wrapped model.
// On macOS the custom balancer uses the local gate instead.
const LLAMA_SWAP_URL = 'http://127.0.0.1:8081'
// There is no local-models gate on the server; the built-in balancer is the only
// owner of the server Ollama there. The gate remains the preferred path.
const FALLBACK_OLLAMA_URL = 'http://127.0.0.1:11434'

const PROMPTS = {
  screenshot: [
    'You are a visual perception service. The image is a screenshot or a photo of a user interface.',
    'Transcribe every visible text label, button, menu item, value and error message verbatim, preserving the original language and punctuation.',
    'Describe the layout, the main panels, and any highlighted or selected element.',
    'Do not invent controls or text that are not visible. If something is unreadable, say so.',
  ].join(' '),
  document: [
    'You are an OCR and document-reading service.',
    'Transcribe the document text faithfully, keep the reading order, and preserve tables as rows of cells.',
    'Name the document type, the fields and any stamps or signatures only when they are visible.',
  ].join(' '),
  freeform: [
    'You are a careful visual perception service.',
    'Describe what is in the image: objects, people, text, colors, and the spatial relation between them.',
    'State uncertainty instead of guessing.',
  ].join(' '),
}

const DEFAULTS = {
  screenshot: 'screenshot',
  document: 'document',
  freeform: 'freeform',
}

function logWarn(ctx, message, detail) {
  try {
    ctx?.logger?.warn?.(`myvision: ${message}${detail === undefined ? '' : ` — ${String(detail)}`}`)
  } catch {
    /* logging must never break a turn */
  }
}

function isShadow(provider) {
  return typeof provider === 'string' && provider.startsWith(SHADOW_PREFIX)
}

function shadowFor(source) {
  return SHADOW_PREFIX + source
}

function sourceOf(shadow) {
  return isShadow(shadow) ? shadow.slice(SHADOW_PREFIX.length) : shadow
}

function normalizeConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const recognizer = input.recognizer && typeof input.recognizer === 'object' ? input.recognizer : {}
  const cache = input.cache && typeof input.cache === 'object' ? input.cache : {}
  const wrapped = Array.isArray(input.wrapped)
    ? input.wrapped
      .filter(row => row && typeof row.provider === 'string' && typeof row.model === 'string')
      .filter(row => row.provider && row.model && !isShadow(row.provider))
      .map(row => ({ provider: row.provider, model: row.model }))
    : []
  const dedup = []
  const seen = new Set()
  for (const row of wrapped) {
    const key = `${row.provider}\u0000${row.model}`
    if (seen.has(key)) continue
    seen.add(key)
    dedup.push(row)
  }
  const selected = Array.isArray(input.defaultProfiles)
    ? input.defaultProfiles.filter(profile => PROFILES.has(profile))
    : []
  if (selected.length === 0 && PROFILES.has(input.defaultProfile)) selected.push(input.defaultProfile)
  const profiles = [...new Set(selected)]
  if (profiles.length === 0) profiles.push(DEFAULT_CONFIG.defaultProfile)
  // `existing`/`simple` were the first-version names; keep old profiles readable.
  const legacy = input.balancer === 'existing' || input.balancer === 'simple'
  const balancer = BALANCERS.has(input.balancer)
    ? input.balancer
    : (legacy ? (recognizer.kind === 'door' ? 'custom' : 'builtin') : DEFAULT_CONFIG.balancer)
  const kind = balancer === 'custom' ? 'door' : 'provider'
  return {
    wrapped: dedup,
    recognizer: {
      kind,
      provider: typeof recognizer.provider === 'string' ? recognizer.provider : '',
      model: typeof recognizer.model === 'string' ? recognizer.model : '',
      doorScript: typeof recognizer.doorScript === 'string' && recognizer.doorScript.trim()
        ? recognizer.doorScript.trim()
        : DETECTED_DOOR,
      local: recognizer.local === true,
    },
    defaultProfile: profiles[0],
    defaultProfiles: profiles,
    language: LANGUAGES.has(input.language) ? input.language : DEFAULT_CONFIG.language,
    balancer,
    maxTokens: clampInt(input.maxTokens, 64, 8192, DEFAULT_CONFIG.maxTokens),
    timeoutMs: clampInt(input.timeoutMs, 5000, 600000, DEFAULT_CONFIG.timeoutMs),
    cache: {
      ttlDays: clampInt(cache.ttlDays, 1, 365, DEFAULT_CONFIG.cache.ttlDays),
      maxBytes: clampInt(cache.maxBytes, 1024 * 1024, 2 * 1024 * 1024 * 1024, DEFAULT_CONFIG.cache.maxBytes),
    },
  }
}

function clampInt(value, min, max, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(number)))
}

/** Checks that must see the raw draft: normalizeConfig intentionally drops shadow rows. */
function validateRawInput(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  for (const row of Array.isArray(input.wrapped) ? input.wrapped : []) {
    if (isShadow(row?.provider)) throw new Error(`нельзя обернуть теневой провайдер ${row.provider}`)
  }
  const rec = input.recognizer && typeof input.recognizer === 'object' ? input.recognizer : {}
  if (isShadow(rec.provider)) throw new Error('распознаватель не может быть теневым провайдером (рекурсия)')
}

function validateConfig(config) {
  const rec = config.recognizer
  if (rec.kind === 'provider') {
    if (!rec.provider || !rec.model) throw new Error('выберите модель распознавания')
  } else if (!rec.model && !rec.doorScript.trim()) {
    throw new Error('выберите локальную модель через гейт или укажите путь к scripts/local_model_door.py')
  } else if (!rec.model && !existsSync(rec.doorScript.trim())) {
    throw new Error(`файл двери не найден: ${rec.doorScript.trim()}`)
  }
}

function languageDirective(language, sample) {
  if (language === 'en') return 'Answer in English.'
  sample = String(sample ?? '').trim().slice(0, 400)
  return sample
    ? `Answer in the same language as the user's message below: ${JSON.stringify(sample)}`
    : "Answer in the language the user writes in; if it is not clear, use the language of the user interface."
}

function promptFor(profiles, language, question, sample) {
  const list = Array.isArray(profiles) ? profiles : [profiles]
  const bases = [...new Set(list.map(profile => PROMPTS[DEFAULTS[profile] ?? 'freeform'] ?? PROMPTS.freeform))]
  const parts = [...bases, languageDirective(language, sample ?? question)]
  if (list.includes('document')) parts.push('Return only the transcribed content when no structure is needed.')
  if (question && question.trim()) parts.push(`The user asks: ${question.trim()}`)
  parts.push('Return plain text without markdown fences.')
  return parts.join('\n')
}

function placeholderFor(block, reason) {
  const id = block?.attachment?.attachmentId ?? 'unknown'
  const note = reason ? ` (${reason})` : ''
  return `[Image unavailable: attachment ${id}${note}. External vision did not return a description.]`
}

function descriptionText(id, text) {
  return [
    `[Image description — attachment ${id}]`,
    text.trim(),
    '[/Image description]',
    `If a detail is missing, call vision_ask with attachment_id="${id}".`,
  ].join('\n')
}

function lastUserText(messages) {
  for (let index = (messages?.length ?? 0) - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'user' || !Array.isArray(message.content)) continue
    const text = message.content
      .filter(block => block?.type === 'text' && typeof block.text === 'string')
      .map(block => block.text)
      .join('\n')
      .trim()
    if (text) return text.slice(0, 400)
  }
  return ''
}

function hasImages(messages) {
  for (const message of messages ?? []) {
    if (!Array.isArray(message?.content)) continue
    if (message.content.some(block => block?.type === 'image')) return true
  }
  return false
}

function cacheKey(parts) {
  return crypto.createHash('sha256').update(parts.join('\u0000')).digest('hex')
}

function imageKey(ref) {
  return String(ref?.attachmentId ?? '')
}

/** Small JSON cache with TTL and a byte budget; writes are serialized. */
class JsonCache {
  constructor(file, ttlDays, maxBytes) {
    this.file = file
    this.ttlMs = ttlDays * 24 * 60 * 60 * 1000
    this.maxBytes = maxBytes
    this.entries = new Map()
    this.loaded = false
    this.writeChain = Promise.resolve()
  }

  async load() {
    if (this.loaded) return
    this.loaded = true
    try {
      const text = await fs.readFile(this.file, 'utf8')
      const parsed = JSON.parse(text)
      if (parsed?.version !== CACHE_VERSION || typeof parsed?.entries !== 'object') return
      const now = Date.now()
      for (const [key, row] of Object.entries(parsed.entries)) {
        if (!row || typeof row.text !== 'string' || !Number.isFinite(row.t)) continue
        if (now - row.t > this.ttlMs) continue
        this.entries.set(key, { t: row.t, text: row.text })
      }
    } catch {
      /* a missing or broken cache is just an empty cache */
    }
  }

  get(key) {
    const row = this.entries.get(key)
    if (!row) return undefined
    if (Date.now() - row.t > this.ttlMs) {
      this.entries.delete(key)
      return undefined
    }
    return row.text
  }

  async set(key, text) {
    this.entries.set(key, { t: Date.now(), text })
    await this.prune()
    await this.persist()
  }

  async prune() {
    const now = Date.now()
    let bytes = 0
    const rows = []
    for (const [key, row] of this.entries) {
      if (now - row.t > this.ttlMs) {
        this.entries.delete(key)
        continue
      }
      bytes += Buffer.byteLength(row.text, 'utf8') + key.length
      rows.push([key, row])
    }
    if (bytes <= this.maxBytes) return
    rows.sort((a, b) => a[1].t - b[1].t)
    for (const [key] of rows) {
      if (bytes <= this.maxBytes) break
      const row = this.entries.get(key)
      bytes -= Buffer.byteLength(row.text, 'utf8') + key.length
      this.entries.delete(key)
    }
  }

  persist() {
    this.writeChain = this.writeChain.then(async () => {
      const entries = Object.fromEntries(this.entries)
      const tmp = `${this.file}.tmp`
      await fs.mkdir(path.dirname(this.file), { recursive: true })
      await fs.writeFile(tmp, JSON.stringify({ version: CACHE_VERSION, entries }), 'utf8')
      await fs.rename(tmp, this.file)
    }).catch(() => { /* cache failures are not conversation failures */ })
    return this.writeChain
  }

  async clear() {
    this.entries.clear()
    await this.persist()
  }

  stats() {
    let bytes = 0
    for (const [key, row] of this.entries) bytes += Buffer.byteLength(row.text, 'utf8') + key.length
    return { entries: this.entries.size, bytes }
  }
}

/** Persistent attachment-id → image-ref map so vision_ask can find an earlier image. */
class RefStore {
  constructor(file) {
    this.file = file
    this.refs = new Map()
    this.loaded = false
    this.chain = Promise.resolve()
  }

  async load() {
    if (this.loaded) return
    this.loaded = true
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, 'utf8'))
      if (parsed?.refs && typeof parsed.refs === 'object') {
        for (const [key, ref] of Object.entries(parsed.refs)) {
          if (ref && typeof ref.attachmentId === 'string') this.refs.set(key, ref)
        }
      }
    } catch {
      /* empty store */
    }
  }

  get(id) {
    return this.refs.get(String(id))
  }

  set(ref) {
    if (!ref?.attachmentId) return
    this.refs.set(String(ref.attachmentId), ref)
    if (this.refs.size > 2000) {
      const first = this.refs.keys().next().value
      this.refs.delete(first)
    }
    this.chain = this.chain.then(async () => {
      const tmp = `${this.file}.tmp`
      await fs.mkdir(path.dirname(this.file), { recursive: true })
      await fs.writeFile(tmp, JSON.stringify({ refs: Object.fromEntries(this.refs) }), 'utf8')
      await fs.rename(tmp, this.file)
    }).catch(() => {})
  }
}

export const inject = ['llm', 'tools', 'webServer', 'attachments']

export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const dataDir = path.join(home, 'plugin-data', PACKAGE)
  const cache = new JsonCache(path.join(dataDir, 'cache.json'), config.cache.ttlDays, config.cache.maxBytes)
  const refs = new RefStore(path.join(dataDir, 'refs.json'))
  const diag = (stage, extra) => {
    try {
      mkdirSync(dataDir, { recursive: true })
      const line = JSON.stringify({ at: new Date().toISOString(), stage, ...(extra === undefined ? {} : { extra: String(extra) }) })
      appendFileSync(path.join(dataDir, 'apply.log'), `${line}\n`)
    } catch { /* diagnostics must not break the plugin */ }
  }
  diag('apply-start', { wrapped: config.wrapped.length, kind: config.recognizer.kind })
  let disposeRoutes = () => {}
  let adapterHandle

  const getLlm = () => ctx.llm
  const getAttachments = () => ctx.attachments

  /** The local-models gate is the source of truth for installed vision models. */
  async function assertLocalModelSeesImages(recognizer) {
    if (recognizer.kind !== 'door' || !recognizer.model) return
    const gate = ctx.get?.('localModels')
    if (!gate?.models) throw new Error('гейт локальных моделей @local/local-models не установлен')
    const listed = await gate.models('vision')
    const rows = Array.isArray(listed?.models) ? listed.models : []
    const found = rows.find(row => row.name === recognizer.model)
    if (!found) throw new Error(`локальная модель ${recognizer.model} не найдена среди моделей со зрением`)
    if (found.vision !== true) throw new Error(`локальная модель ${recognizer.model} не сообщает поддержку изображений`)
  }

  /** Model metadata, not DSH's config checkbox, decides whether a recognizer sees images. */
  async function assertRecognizerSeesImages(recognizer) {
    if (recognizer.kind !== 'provider') return
    const llm = getLlm()
    if (!llm?.resolveModelInfo) throw new Error('LLM-сервис недоступен')
    let info
    try {
      info = await llm.resolveModelInfo(recognizer.provider, recognizer.model)
    } catch (error) {
      throw new Error(`модель распознавания ${recognizer.provider}/${recognizer.model} недоступна: ${String(error?.message ?? error)}`)
    }
    const modalities = info?.inputModalities
    if (!Array.isArray(modalities) || !modalities.includes('image')) {
      throw new Error(`модель ${recognizer.provider}/${recognizer.model} не сообщает поддержку изображений`)
    }
  }

  function recognizerSignature(recognizer = config.recognizer) {
    return recognizer.kind === 'door'
      ? `door:${recognizer.model || recognizer.doorScript}:vision`
      : `provider:${recognizer.provider}/${recognizer.model}`
  }

  function wrappedKey(source, model) {
    return `${source}\u0000${model}`
  }

  function isWrapped(source, model) {
    return config.wrapped.some(row => wrappedKey(row.provider, row.model) === wrappedKey(source, model))
  }

  function shadowProviders() {
    return [...new Set(config.wrapped.map(row => shadowFor(row.provider)))]
  }

  function sourceName(source) {
    try {
      const found = getLlm()?.listProviders?.().find(row => row.id === source)
      return found?.name || source
    } catch {
      return source
    }
  }

  /** Recognize one image through the configured backend. */
  async function recognize({ ref, profile, question, sample, signal, cfg = config, recognizer = cfg.recognizer, wrapped }) {
    const profiles = profile ? [profile] : cfg.defaultProfiles
    const prompt = promptFor(profiles, cfg.language, question, sample)
    if (recognizer.kind === 'door') {
      if (recognizer.model) return recognizeGate({ cfg, recognizer, ref, prompt, signal })
      return recognizeDoor({ cfg, recognizer, ref, prompt, signal })
    }
    return recognizeProvider({ cfg, recognizer, ref, prompt, signal, wrapped })
  }

  /**
   * Built-in balancer for the Linux server: llama-swap owns the wrapped model,
   * Ollama owns the recognizer. The plugin unloads the wrapped model before
   * recognition and the recognizer afterwards, so the next wrapped request
   * loads its model back — a double swap without restarting any service.
   */
  async function swapUnload(url, label) {
    try {
      const response = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(8000) })
      if (!response.ok) logWarn(ctx, `балансировщик: ${label} ответил ${response.status}`)
    } catch (error) {
      logWarn(ctx, `балансировщик: ${label} не выполнен`, error?.message ?? error)
    }
  }

  async function balancerBefore(cfg, recognizer, wrapped) {
    if (cfg.balancer !== 'builtin' || cfg.recognizer.kind !== 'provider' || recognizer.local !== true) return
    const target = wrapped?.source
      ? { provider: wrapped.source, model: wrapped.model }
      : cfg.wrapped.find(row => String(row.provider).toLowerCase().includes('llama'))
    if (!target) return
    if (!String(target.provider).toLowerCase().includes('llama')) return
    await swapUnload(
      `${LLAMA_SWAP_URL}/api/models/unload/${encodeURIComponent(target.model)}`,
      `выгрузка ${target.model} из llama-swap`,
    )
  }

  async function balancerAfter(cfg, recognizer) {
    if (cfg.balancer !== 'builtin' || cfg.recognizer.kind !== 'provider' || recognizer.local !== true) return
    const gate = ctx.get?.('localModels')
    if (gate?.unload) {
      try {
        await gate.unload()
        return
      } catch (error) {
        logWarn(ctx, 'балансировщик: выгрузка распознавателя через гейт не выполнена', error?.message ?? error)
      }
    }
    // Server profile: no governor gate; unload the recognizer through its own
    // Ollama so the wrapped llama-swap model gets the VRAM back.
    try {
      await fetch(`${FALLBACK_OLLAMA_URL}/api/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: recognizer.model, prompt: '', keep_alive: 0 }),
        signal: AbortSignal.timeout(15000),
      })
    } catch (error) {
      logWarn(ctx, 'балансировщик: выгрузка распознавателя из Ollama не выполнена', error?.message ?? error)
    }
  }

  async function recognizeProvider({ cfg, recognizer, ref, prompt, signal, wrapped }) {
    const llm = getLlm()
    if (!llm?.stream) throw new Error('LLM-сервис недоступен')
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(new Error('таймаут распознавания')), cfg.timeoutMs)
    await balancerBefore(cfg, recognizer, wrapped)
    const onAbort = () => controller.abort(signal.reason)
    signal?.addEventListener?.('abort', onAbort, { once: true })
    try {
      const messages = [{
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image', attachment: ref },
        ],
      }]
      let text = ''
      let finished = false
      for await (const chunk of llm.stream({
        provider: recognizer.provider,
        model: recognizer.model,
        messages,
        maxTokens: cfg.maxTokens,
        temperature: 0,
        signal: controller.signal,
      })) {
        if (chunk?.type === 'text-delta') text += chunk.text
        if (chunk?.type === 'finish') {
          finished = true
          if (chunk.reason?.kind === 'error') {
            throw new Error(chunk.reason.failure?.message || 'ошибка модели распознавания')
          }
          if (chunk.reason?.kind === 'aborted') {
            throw new Error('распознавание прервано')
          }
          if (chunk.reason?.kind === 'length') {
            throw new Error('ответ распознавателя обрезан по лимиту токенов; описание не принято')
          }
        }
      }
      if (!finished) throw new Error('модель распознавания оборвала ответ до finish; описание не принято')
      if (!text.trim()) throw new Error('модель распознавания вернула пустой текст')
      return text.trim()
    } finally {
      clearTimeout(timeout)
      signal?.removeEventListener?.('abort', onAbort)
      await balancerAfter(cfg, recognizer)
    }
  }

  async function imageFileFor(ref) {
    const attachments = getAttachments()
    const hostPath = attachments?.imageHostPath?.(ref)
    if (hostPath) return { file: hostPath, cleanup: async () => {} }
    if (!attachments?.readImage) throw new Error('attachment-сервис недоступен')
    const stored = await attachments.readImage(ref)
    const ext = ref.mediaType === 'image/jpeg' ? 'jpg' : ref.mediaType === 'image/webp' ? 'webp' : ref.mediaType === 'image/gif' ? 'gif' : 'png'
    const file = path.join(os.tmpdir(), `myvision-${ref.attachmentId}.${ext}`)
    await fs.writeFile(file, stored.data)
    return { file, cleanup: async () => { await fs.rm(file, { force: true }).catch(() => {}) } }
  }

  function runProcess(command, args, timeoutMs, signal) {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''
      let settled = false
      const done = (fn, value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener?.('abort', onAbort)
        fn(value)
      }
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        done(reject, new Error('таймаут распознавания'))
      }, timeoutMs)
      const onAbort = () => {
        child.kill('SIGKILL')
        done(reject, new Error('распознавание прервано'))
      }
      signal?.addEventListener?.('abort', onAbort, { once: true })
      child.stdout.on('data', chunk => { stdout += chunk })
      child.stderr.on('data', chunk => { stderr += chunk })
      child.on('error', error => done(reject, error))
      child.on('close', code => {
        if (code !== 0) {
          const detail = stderr.trim() || stdout.trim() || `exit ${code}`
          done(reject, new Error(detail.slice(0, 600)))
          return
        }
        done(resolve, stdout)
      })
    })
  }

  /** Ask the local-models gate for one explicit model; the gate owns RAM/TTL. */
  async function recognizeGate({ cfg, recognizer, ref, prompt, signal }) {
    const gate = ctx.get?.('localModels')
    if (!gate?.run) throw new Error('гейт локальных моделей @local/local-models не установлен')
    const { file, cleanup } = await imageFileFor(ref)
    try {
      const answer = await gate.run({
        model: recognizer.model,
        prompt,
        images: [file],
        max_tokens: cfg.maxTokens,
        timeout_s: Math.max(5, Math.round(cfg.timeoutMs / 1000)),
        signal,
      })
      const text = answer?.text
      if (typeof text !== 'string' || !text.trim()) throw new Error('гейт вернул пустой ответ')
      return text.trim()
    } finally {
      await cleanup()
    }
  }

  async function recognizeDoor({ cfg, recognizer, ref, prompt, signal }) {
    const script = recognizer.doorScript.trim()
    const { file, cleanup } = await imageFileFor(ref)
    try {
      const payload = await runProcess(
        'python3',
        [
          script,
          'ask', 'run', 'vision',
          '--lane', 'mac',
          '--param', `prompt=${JSON.stringify(prompt)}`,
          '--param', `images=${JSON.stringify([file])}`,
          '--param', `max_tokens=${cfg.maxTokens}`,
        ],
        cfg.timeoutMs,
        signal,
      )
      const parsed = JSON.parse(payload)
      const text = parsed?.text ?? parsed?.result?.text ?? parsed?.content ?? parsed?.response
      if (typeof text !== 'string' || !text.trim()) {
        throw new Error(parsed?.message || 'дверь вернула пустой ответ')
      }
      return text.trim()
    } finally {
      await cleanup()
    }
  }

  async function describe(ref, { profile, question, sample, signal, wrapped } = {}) {
    const id = imageKey(ref)
    if (!id) return { ok: false, reason: 'нет attachment id' }
    await refs.load()
    refs.set(ref)
    const profiles = profile ? [profile] : config.defaultProfiles
    const key = cacheKey([
      'v2', id, recognizerSignature(), [...profiles].sort().join('+'), config.language,
      question ?? '', sample ?? '',
    ])
    await cache.load()
    const cached = cache.get(key)
    if (cached) return { ok: true, text: cached, cached: true }
    try {
      const text = await recognize({ ref, profile, question, sample, signal, wrapped })
      await cache.set(key, text)
      return { ok: true, text, cached: false }
    } catch (error) {
      logWarn(ctx, 'распознавание не удалось', error?.message ?? error)
      return { ok: false, reason: String(error?.message ?? error) }
    }
  }

  async function translateMessages(messages, signal, wrapped) {
    const output = []
    let imageIndex = 0
    const sample = lastUserText(messages)
    for (const message of messages ?? []) {
      if (!Array.isArray(message?.content)) {
        output.push(message)
        continue
      }
      const content = []
      for (const block of message.content) {
        if (block?.type !== 'image') {
          content.push(block)
          continue
        }
        imageIndex += 1
        const result = await describe(block.attachment, { signal, sample, wrapped })
        if (result.ok) {
          content.push({ type: 'text', text: descriptionText(block.attachment?.attachmentId ?? `image-${imageIndex}`, result.text) })
        } else {
          content.push({ type: 'text', text: placeholderFor(block, result.reason) })
        }
      }
      output.push({ ...message, content })
    }
    return output
  }

  /** Adapter for every shadow route. Duck-types the LlmAdapter surface DSH uses. */
  const adapter = {
    providerInfo(provider) {
      return { id: provider, name: `${sourceName(sourceOf(provider))} · MyVision` }
    },
    providerRetryPolicy() {
      return undefined
    },
    async listModels(provider) {
      const source = sourceOf(provider)
      const llm = getLlm()
      let models = []
      try {
        models = await llm.listModels(source)
      } catch {
        return []
      }
      return models
        .filter(model => isWrapped(source, model.id))
        .map(model => ({
          ...model,
          provider,
          name: `${model.name} · MyVision`,
          description: model.description ? `${model.description} · внешнее зрение` : 'Внешнее зрение для текстовой модели',
          inputModalities: ['text', 'image'],
        }))
    },
    async resolveModel(provider, model, signal) {
      const source = sourceOf(provider)
      if (!isWrapped(source, model)) throw new Error(`модель ${source}/${model} не обёрнута MyVision`)
      const info = await getLlm().resolveModelInfo(source, model, signal)
      return {
        ...info,
        provider,
        name: `${info.name ?? model} · MyVision`,
        inputModalities: ['text', 'image'],
      }
    },
    async prepareCall(provider, model, signal) {
      const info = await this.resolveModel(provider, model, signal)
      return { model: info, stream: options => this.stream(options) }
    },
    async *stream(options) {
      const source = sourceOf(options.provider)
      if (!isWrapped(source, options.model)) {
        throw new Error(`модель ${source}/${options.model} не обёрнута MyVision`)
      }
      const messages = hasImages(options.messages)
        ? await translateMessages(options.messages, options.signal, { source, model: options.model })
        : options.messages
      const delegated = { ...options, provider: source, messages }
      yield* getLlm().stream(delegated)
    },
  }

  const providers = shadowProviders()
  if (providers.length > 0) {
    try {
      adapterHandle = getLlm().registerAdapter(providers, adapter)
      diag('adapter-registered', providers.join(','))
    } catch (error) {
      diag('adapter-failed', error?.message ?? error)
      logWarn(ctx, 'не удалось зарегистрировать теневые провайдеры', error?.message ?? error)
    }
  }

  // ---------------------------------------------------------------- catalog

  let catalogCache = { at: 0, value: null }
  async function catalog() {
    if (catalogCache.value && Date.now() - catalogCache.at < 30000) return catalogCache.value
    const llm = getLlm()
    const providers = (llm?.listProviders?.() ?? []).filter(row => !isShadow(row.id))
    const models = []
    const errors = []
    for (const provider of providers) {
      try {
        const rows = await llm.listModels(provider.id)
        for (const model of rows) {
          models.push({
            provider: provider.id,
            providerName: provider.name,
            id: model.id,
            name: model.name,
            description: model.description ?? '',
            vision: Array.isArray(model.inputModalities)
              ? model.inputModalities.includes('image')
              : null,
          })
        }
      } catch (error) {
        errors.push({ provider: provider.id, message: String(error?.message ?? error) })
      }
    }
    const value = { providers, models, errors }
    catalogCache = { at: Date.now(), value }
    return value
  }

  // ---------------------------------------------------------------- routes

  function sendJson(res, status, value) {
    const body = JSON.stringify(value)
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(body)
  }

  async function readBody(req) {
    return await new Promise((resolve, reject) => {
      let size = 0
      const chunks = []
      req.on('data', chunk => {
        size += chunk.length
        if (size > 1024 * 1024) {
          reject(new Error('слишком большой запрос'))
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        if (chunks.length === 0) return resolve({})
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch {
          reject(new Error('нужен JSON'))
        }
      })
      req.on('error', reject)
    })
  }

  function findEntry() {
    try {
      if (ctx.fiber?.entry) return ctx.fiber.entry
    } catch {
      /* fall through */
    }
    try {
      const editor = ctx.get?.('configEditor')
      const rows = typeof editor?.entries === 'function' ? editor.entries() : []
      return rows.find(row => row?.options?.id === ROUTE_ID)
        ?? rows.find(row => row?.options?.name === PACKAGE)
    } catch {
      return undefined
    }
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const route = url.pathname.startsWith(API_PATH) ? url.pathname.slice(API_PATH.length) || '/' : url.pathname
    try {
      if (req.method === 'GET' && route === '/state') {
        const data = await catalog()
        await cache.load()
        let localModels = []
        let localModelsError = ''
        const gate = ctx.get?.('localModels')
        if (gate?.models) {
          try {
            const listed = await gate.models('vision')
            localModels = (listed.models ?? []).map(row => ({
              name: row.name,
              vision: row.vision === true,
              gb: row.gb,
            }))
          } catch (error) {
            localModelsError = String(error?.message ?? error)
          }
        }
        if (!localModels.length) {
          // The gate service is the preferred path; if the host has not exposed
          // it yet, show the local providers' own vision models rather than the
          // single door-role model.
          localModels = data.models
            .filter(model => (model.provider === 'ollama' || model.provider === 'lmstudio') && model.vision === true)
            .map(model => ({ name: model.id, vision: true, gb: undefined }))
        }
        return sendJson(res, 200, {
          ok: true,
          config,
          providers: data.providers,
          models: data.models,
          errors: data.errors,
          cache: cache.stats(),
          profiles: [...PROFILES],
          languages: [...LANGUAGES],
          doorScript: DETECTED_DOOR,
          doorLocked: Boolean(DETECTED_DOOR),
          doorModel: DETECTED_DOOR_MODEL,
          localModels,
          localModelsError,
          hasEntry: Boolean(findEntry()),
        })
      }
      if (req.method === 'POST' && route === '/save') {
        const body = await readBody(req)
        validateRawInput(body?.config)
        const next = normalizeConfig(body?.config)
        validateConfig(next)
        await assertRecognizerSeesImages(next.recognizer)
        await assertLocalModelSeesImages(next.recognizer)
        const entry = findEntry()
        const editor = ctx.get?.('configEditor')
        if (!entry || !editor) throw new Error('редактор конфигурации недоступен')
        await editor.edit(entry, () => next)
        return sendJson(res, 200, { ok: true, config: next })
      }
      if (req.method === 'POST' && route === '/test') {
        const body = await readBody(req)
        validateRawInput(body?.config ?? config)
        const cfg = normalizeConfig(body?.config ?? config)
        const recognizer = cfg.recognizer
        validateConfig(cfg)
        const attachments = getAttachments()
        if (!attachments?.saveImage) throw new Error('attachment-сервис недоступен')
        const ref = await attachments.saveImage({
          data: Buffer.from(TEST_PNG, 'base64'),
          mediaType: 'image/png',
          name: 'myvision-test.png',
        })
        const started = Date.now()
        const text = await recognize({
          ref,
          profile: 'freeform',
          question: 'What color is this image? Answer with one word.',
          cfg,
          recognizer,
        })
        return sendJson(res, 200, { ok: true, text, ms: Date.now() - started })
      }
      if (req.method === 'POST' && route === '/cache/clear') {
        await cache.clear()
        return sendJson(res, 200, { ok: true, cache: cache.stats() })
      }
      return sendJson(res, 404, { ok: false, error: 'not found' })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
    }
  }

  try {
    const dispose = ctx.webServer.register({ kind: 'prefix', path: API_PATH, handler: handle })
    disposeRoutes = () => { try { dispose() } catch { /* already gone */ } }
    diag('routes-mounted')
  } catch (error) {
    diag('routes-failed', error?.message ?? error)
    logWarn(ctx, 'маршруты настроек не подняты', error?.message ?? error)
  }

  // ---------------------------------------------------------------- tool

  let unregisterTool
  try {
    unregisterTool = ctx.tools.register({
      name: 'vision_ask',
      description: 'Ask the external vision model a follow-up question about an image already present in this conversation. Pass the attachment_id printed in the image description.',
      parameters: {
        type: 'object',
        properties: {
          attachment_id: { type: 'string', description: 'Attachment id from an [Image description — attachment ...] block' },
          question: { type: 'string', description: 'What to ask about the image' },
          profile: { type: 'string', enum: ['screenshot', 'document', 'freeform'], description: 'How to read the image (default: plugin setting)' },
        },
        required: ['attachment_id', 'question'],
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            text: { type: 'string' },
            error: { type: 'string' },
          },
        },
        render: (_args, value) => [{
          type: 'text',
          text: value?.ok ? String(value.text ?? '') : `vision_ask: ${value?.error ?? 'не удалось'}`,
        }],
      },
      async execute(args) {
        const id = String(args?.attachment_id ?? '').trim()
        const question = String(args?.question ?? '').trim()
        if (!id) return { ok: false, error: 'attachment_id обязателен' }
        if (!question) return { ok: false, error: 'question обязателен' }
        await refs.load()
        const ref = refs.get(id)
        if (!ref) return { ok: false, error: `изображение ${id} не встречалось в этой установке` }
        const profile = PROFILES.has(args?.profile) ? args.profile : undefined
        try {
          const text = await recognize({ ref, profile, question, sample: question })
          return { ok: true, text }
        } catch (error) {
          return { ok: false, error: String(error?.message ?? error) }
        }
      },
    })
    diag('tool-registered', typeof unregisterTool)
  } catch (error) {
    diag('tool-failed', error?.message ?? error)
    logWarn(ctx, 'инструмент vision_ask не зарегистрирован', error?.message ?? error)
  }

  ctx.effect(() => () => {
    try { unregisterTool?.() } catch { /* already disposed */ }
    try { adapterHandle?.() } catch { /* already disposed */ }
    try { disposeRoutes() } catch { /* already disposed */ }
  }, 'myvision: resources')
}

