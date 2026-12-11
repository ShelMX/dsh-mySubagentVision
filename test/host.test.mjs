import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const home = await fs.mkdtemp(path.join(os.tmpdir(), 'myvision-test-'))
process.env.DSH_HOME = home
const { apply } = await import('../index.js')

const REF = {
  attachmentId: 'a'.repeat(64),
  mediaType: 'image/png',
  bytes: 123,
  width: 64,
  height: 64,
  name: 'shot.png',
}

function makeCtx() {
  const state = { adapter: undefined, tools: [], calls: [], recognitions: 0, routes: [], edits: [], gateRuns: [], gateUnloads: 0 }
  const llm = {
    listProviders: () => [{ id: 'source', name: 'Source' }],
    listModels: async () => [{ provider: 'source', id: 'm1', name: 'M1', inputModalities: ['text'] }],
    resolveModelInfo: async (provider, model) => ({
      provider,
      id: model,
      name: 'M1',
      inputModalities: provider === 'vision' ? ['text', 'image'] : ['text'],
      context: { contextWindow: 1000 },
    }),
    registerAdapter: (providers, adapter) => {
      state.adapter = adapter
      state.providers = providers
      const dispose = () => {}
      dispose.replace = () => {}
      return dispose
    },
    stream: options => {
      state.calls.push(options)
      if (options.provider === 'vision') {
        state.recognitions += 1
        return (async function* () {
          yield { type: 'text-delta', index: 0, text: 'A red rectangle with OK.' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      }
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: 'answer' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const editor = {
    entries: () => [{ options: { id: 'my-subagent-vision', name: 'dsh-mySubagentVision' }, config: CONFIG }],
    edit: async (entry, updater) => { state.edits.push(updater(entry)) },
  }
  const localModels = {
    models: async () => ({ ok: true, models: [{ name: 'qwen3.5:2b', vision: true, gb: 2.4 }] }),
    run: async args => {
      state.gateRuns.push(args)
      return { ok: true, text: 'gate red rectangle', model: args.model }
    },
    unload: async () => { state.gateUnloads += 1; return { ok: true } },
  }
  const ctx = {
    llm,
    localModels,
    attachments: {
      saveImage: async () => REF,
      imageHostPath: () => new URL(import.meta.url).pathname,
    },
    webServer: { register: route => { state.routes.push(route); return () => {} } },
    get: name => ({ llm, attachments: {}, configEditor: editor, localModels }[name]),
    inject: () => {},
    effect: fn => { fn(); },
    tools: {
      register: definition => { state.tools.push(definition); return () => {} },
    },
    logger: { warn: () => {} },
  }
  return { ctx, state }
}

const CONFIG = {
  wrapped: [{ provider: 'source', model: 'm1' }],
  recognizer: { kind: 'provider', provider: 'vision', model: 'v1' },
  defaultProfile: 'screenshot',
  defaultProfiles: ['screenshot'],
  language: 'en',
  balancer: 'builtin',
}

function imageMessage(tag) {
  const attachment = {
    ...REF,
    attachmentId: (tag ?? 'default').padEnd(64, '0').slice(0, 64),
  }
  return {
    role: 'user',
    content: [
      { type: 'text', text: 'что тут?' },
      { type: 'image', attachment },
    ],
  }
}

test('shadow provider is registered and advertises image input', async () => {
  const { ctx, state } = makeCtx()
  apply(ctx, CONFIG)
  assert.deepEqual(state.providers, ['myvision-source'])
  const info = await state.adapter.resolveModel('myvision-source', 'm1')
  assert.deepEqual(info.inputModalities, ['text', 'image'])
  assert.equal(info.provider, 'myvision-source')
})

test('image block is replaced by a cached description, request is delegated', async () => {
  const { ctx, state } = makeCtx()
  apply(ctx, CONFIG)
  const chunks = []
  for await (const chunk of state.adapter.stream({
    provider: 'myvision-source', model: 'm1', messages: [imageMessage('test2')],
  })) chunks.push(chunk)
  assert.equal(chunks.at(-1).type, 'finish')

  const delegated = state.calls.find(call => call.provider === 'source')
  assert.ok(delegated, 'delegated to the source provider')
  const blocks = delegated.messages[0].content
  assert.equal(blocks.some(block => block.type === 'image'), false)
  const text = blocks.map(block => block.text ?? '').join('\n')
  assert.match(text, /Image description/)
  assert.match(text, /A red rectangle with OK\./)
  assert.match(text, /test2/)
  assert.match(text, /vision_ask/)

  const recognition = state.calls.find(call => call.provider === 'vision')
  assert.equal(recognition.messages[0].content.some(block => block.type === 'image'), true)
})

test('second request for the same image uses the cache', async () => {
  const { ctx, state } = makeCtx()
  apply(ctx, CONFIG)
  for (let i = 0; i < 2; i += 1) {
    for await (const _ of state.adapter.stream({
      provider: 'myvision-source', model: 'm1', messages: [imageMessage('cache')],
    })) { /* consume */ }
  }
  assert.equal(state.recognitions, 1)
})

test('recognition failure becomes a placeholder and the turn continues', async () => {
  const { ctx, state } = makeCtx()
  const failing = state
  const originalStream = ctx.llm.stream
  ctx.llm = {
    ...ctx.llm,
    stream: options => {
      if (options.provider === 'vision') {
        throw new Error('vision down')
      }
      return originalStream(options)
    },
  }
  apply(ctx, CONFIG)
  const chunks = []
  for await (const chunk of failing.adapter.stream({
    provider: 'myvision-source', model: 'm1', messages: [imageMessage('fail')],
  })) chunks.push(chunk)
  const delegated = failing.calls.find(call => call.provider === 'source')
  const text = delegated.messages[0].content.map(block => block.text ?? '').join('\n')
  assert.match(text, /Image unavailable/)
  assert.match(text, /vision down/)
  assert.equal(chunks.at(-1).type, 'finish')
})

test('vision_ask returns an error for an unknown attachment', async () => {
  const { ctx, state } = makeCtx()
  apply(ctx, CONFIG)
  const tool = state.tools.find(item => item.name === 'vision_ask')
  assert.ok(tool)
  const result = await tool.execute({ attachment_id: 'b'.repeat(64), question: 'what?' })
  assert.equal(result.ok, false)
  assert.match(result.error, /не встречалось/)
})


async function callRoute(route, method, pathname, body) {
  const req = new EventEmitter()
  req.method = method
  req.url = pathname
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name] = value },
    end(chunk) { this.body += chunk ?? '' },
  }
  const pending = route.handler(req, res)
  process.nextTick(() => {
    if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body)))
    req.emit('end')
  })
  await pending
  res.json = res.body ? JSON.parse(res.body) : undefined
  return res
}

test('vision_ask asks a fresh question after the image was described', async () => {
  const { ctx, state } = makeCtx()
  apply(ctx, CONFIG)
  const message = imageMessage('ask')
  for await (const _ of state.adapter.stream({
    provider: 'myvision-source', model: 'm1', messages: [message],
  })) { /* consume */ }
  const tool = state.tools.find(item => item.name === 'vision_ask')
  const result = await tool.execute({
    attachment_id: message.content[1].attachment.attachmentId,
    question: 'What does the button say?',
  })
  assert.equal(result.ok, true)
  assert.match(result.text, /red rectangle/)
  assert.equal(state.recognitions, 2, 'the follow-up question is recognized again')
  const followUp = state.calls.filter(call => call.provider === 'vision').at(-1)
  assert.match(followUp.messages[0].content[0].text, /What does the button say\?/)
})

test('save refuses a recognizer that does not advertise image input', async () => {
  const { ctx, state } = makeCtx()
  apply(ctx, CONFIG)
  const route = state.routes[0]
  assert.ok(route, 'web route is registered')
  const response = await callRoute(route, 'POST', '/plugin/myvision/api/save', {
    config: { ...CONFIG, recognizer: { kind: 'provider', provider: 'source', model: 'm1' } },
  })
  assert.equal(response.statusCode, 400)
  assert.match(response.json.error, /не сообщает поддержку изображений/)
  assert.equal(state.edits.length, 0, 'nothing is written')
})

test('save writes a recognizer whose metadata advertises image input', async () => {
  const { ctx, state } = makeCtx()
  apply(ctx, CONFIG)
  const response = await callRoute(state.routes[0], 'POST', '/plugin/myvision/api/save', {
    config: { ...CONFIG, recognizer: { kind: 'provider', provider: 'vision', model: 'v1' } },
  })
  assert.equal(response.statusCode, 200)
  assert.equal(state.edits.length, 1)
  assert.equal(state.edits[0].recognizer.provider, 'vision')
})


test('save rejects a shadow provider before normalization drops it', async () => {
  const { ctx, state } = makeCtx()
  apply(ctx, CONFIG)
  const response = await callRoute(state.routes[0], 'POST', '/plugin/myvision/api/save', {
    config: { ...CONFIG, wrapped: [{ provider: 'myvision-source', model: 'm1' }] },
  })
  assert.equal(response.statusCode, 400)
  assert.match(response.json.error, /теневой провайдер/)
  assert.equal(state.edits.length, 0)
})

test('save accepts the custom (macOS) balancer with an existing door script', async () => {
  const { ctx, state } = makeCtx()
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'myvision-lock-'))
  const script = path.join(dir, 'door.py')
  await fs.writeFile(script, 'print("{}")', 'utf8')
  apply(ctx, CONFIG)
  const response = await callRoute(state.routes[0], 'POST', '/plugin/myvision/api/save', {
    config: { ...CONFIG, balancer: 'custom', recognizer: { ...CONFIG.recognizer, model: '', doorScript: script } },
  })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json.config.balancer, 'custom')
  assert.equal(response.json.config.recognizer.kind, 'door')
})

test('a cloud recognizer saves without a consent checkbox', async () => {
  const { ctx, state } = makeCtx()
  apply(ctx, CONFIG)
  const response = await callRoute(state.routes[0], 'POST', '/plugin/myvision/api/save', {
    config: { ...CONFIG, recognizer: { kind: 'provider', provider: 'vision', model: 'v1', local: false } },
  })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json.config.recognizer.local, false)
  assert.equal(state.edits.length, 1)
})

test('a truncated recognition stream is rejected, not injected', async () => {
  const { ctx, state } = makeCtx()
  const original = ctx.llm.stream
  ctx.llm.stream = options => {
    state.calls.push(options)
    if (options.provider === 'vision') {
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: 'partial OCR that stops mid-word' }
      })()
    }
    return (async function* () {
      yield { type: 'text-delta', index: 0, text: 'answer without images' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
  }
  apply(ctx, CONFIG)
  const chunks = []
  for await (const chunk of state.adapter.stream({
    provider: 'myvision-source', model: 'm1',
    messages: [{ role: 'user', content: imageMessage().content }],
    tools: [],
  })) chunks.push(chunk)
  ctx.llm.stream = original
  const delegated = JSON.stringify(state.calls.at(-1).messages)
  assert.match(delegated, /Image unavailable/)
  assert.doesNotMatch(delegated, /partial OCR/)
})

test('a recognition cut by maxTokens is rejected, not injected', async () => {
  const { ctx, state } = makeCtx()
  const original = ctx.llm.stream
  ctx.llm.stream = options => {
    state.calls.push(options)
    if (options.provider === 'vision') {
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: 'partial OCR cut by max_tokens' }
        yield { type: 'finish', reason: { kind: 'length' } }
      })()
    }
    return (async function* () {
      yield { type: 'text-delta', index: 0, text: 'plain answer' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
  }
  apply(ctx, CONFIG)
  for await (const _ of state.adapter.stream({
    provider: 'myvision-source', model: 'm1',
    messages: [{ role: 'user', content: imageMessage().content }],
    tools: [],
  })) { /* drain */ }
  ctx.llm.stream = original
  const delegated = JSON.stringify(state.calls.at(-1).messages)
  assert.match(delegated, /Image unavailable/)
  assert.doesNotMatch(delegated, /partial OCR cut/)
})

test('the built-in balancer unloads the wrapped model and then the recognizer', async () => {
  const { ctx, state } = makeCtx()
  const calls = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method, body: init?.body })
    return { ok: true, status: 200 }
  }
  apply(ctx, {
    ...CONFIG,
    balancer: 'builtin',
    wrapped: [
      { provider: 'source', model: 'm1' },
      { provider: 'llamacpp', model: 'qwen4-35b-a3b' },
    ],
    recognizer: { kind: 'provider', provider: 'vision', model: 'v1', local: true },
  })
  const chunks = []
  for await (const chunk of state.adapter.stream({
    provider: 'myvision-llamacpp', model: 'qwen4-35b-a3b',
    messages: [{ role: 'user', content: imageMessage().content }],
    tools: [],
  })) chunks.push(chunk)
  globalThis.fetch = originalFetch
  const delegated = JSON.stringify(state.calls.at(-1).messages)
  assert.equal(calls.length, 1, JSON.stringify(calls))
  assert.match(calls[0].url, /llama-swap|8081/)
  assert.match(calls[0].url, /unload/)
  assert.match(calls[0].url, /qwen4-35b-a3b/)
  assert.doesNotMatch(calls[0].url, /m1/)
  assert.equal(state.gateUnloads, 1)
  assert.match(delegated, /red rectangle/i)
})

test('the built-in balancer falls back to server Ollama when no gate is installed', async () => {
  const { ctx, state } = makeCtx()
  const originalGet = ctx.get
  ctx.get = name => name === 'localModels' ? undefined : originalGet(name)
  const calls = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: init?.body })
    return { ok: true, status: 200 }
  }
  apply(ctx, {
    ...CONFIG,
    balancer: 'builtin',
    wrapped: [{ provider: 'llamacpp', model: 'qwen4-35b-a3b' }],
    recognizer: { kind: 'provider', provider: 'vision', model: 'gemma4:12b', local: true },
  })
  for await (const _chunk of state.adapter.stream({
    provider: 'myvision-llamacpp', model: 'qwen4-35b-a3b',
    messages: [{ role: 'user', content: imageMessage().content }],
    tools: [],
  })) {}
  globalThis.fetch = originalFetch
  assert.equal(calls.length, 2, JSON.stringify(calls))
  assert.match(calls[1].url, /11434/)
  assert.equal(JSON.parse(calls[1].body).keep_alive, 0)
})

test('the custom gate path asks local-models for the chosen model', async () => {
  const { ctx, state } = makeCtx()
  apply(ctx, {
    ...CONFIG,
    balancer: 'custom',
    recognizer: { kind: 'door', model: 'qwen3.5:2b', doorScript: '' },
  })
  const chunks = []
  for await (const chunk of state.adapter.stream({
    provider: 'myvision-source', model: 'm1',
    messages: [{ role: 'user', content: imageMessage().content }],
    tools: [],
  })) chunks.push(chunk)
  assert.equal(state.gateRuns.length, 1)
  assert.equal(state.gateRuns[0].model, 'qwen3.5:2b')
  assert.equal(state.gateRuns[0].images.length, 1)
  assert.match(JSON.stringify(state.calls.at(-1).messages), /gate red rectangle/)
})

test('the custom door path really spawns the script with the macOS lane', async () => {
  const { ctx, state } = makeCtx()
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'myvision-door-'))
  const script = path.join(dir, 'door.py')
  await fs.writeFile(script, [
    'import json, os, sys',
    "open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'args.txt'), 'w').write(' '.join(sys.argv[1:]))",
    "print(json.dumps({'text': 'door ok'}))",
  ].join('\n'), 'utf8')
  apply(ctx, { ...CONFIG, balancer: 'custom', recognizer: { kind: 'door', doorScript: script } })
  const response = await callRoute(state.routes[0], 'POST', '/plugin/myvision/api/test', {})
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json.text, 'door ok')
  const args = await fs.readFile(path.join(dir, 'args.txt'), 'utf8')
  assert.match(args, /--lane mac/)
  assert.match(args, /ask run vision/)
})


test('profiles combine in one prompt and user language samples the thread text', async () => {
  const { ctx, state } = makeCtx()
  apply(ctx, { ...CONFIG, defaultProfiles: ['screenshot', 'document'], language: 'user' })
  const message = {
    role: 'user',
    content: [{ type: 'text', text: 'Опиши скриншот по-русски' }, imageMessage().content[1]],
  }
  for await (const _ of state.adapter.stream({
    provider: 'myvision-source', model: 'm1',
    messages: [message],
    tools: [],
  })) { /* drain */ }
  const recognition = state.calls.find(call => call.provider === 'vision')
  const prompt = recognition.messages[0].content[0].text
  assert.match(prompt, /Transcribe every visible text/)
  assert.match(prompt, /OCR and document-reading/)
  assert.match(prompt, /Опиши скриншот по-русски/)
  assert.match(prompt, /same language as the user's message/)
})

test('/test accepts an unsaved draft config and honors its language', async () => {
  const { ctx, state } = makeCtx()
  apply(ctx, CONFIG)
  const response = await callRoute(state.routes[0], 'POST', '/plugin/myvision/api/test', {
    config: { ...CONFIG, language: 'en', defaultProfiles: ['freeform'] },
  })
  assert.equal(response.statusCode, 200, response.body)
  const recognition = state.calls.find(call => call.provider === 'vision')
  assert.match(recognition.messages[0].content[0].text, /Answer in English/)
})

test('client settings keeps a primary save, a locked macOS door path and test progress', async () => {
  const source = await fs.readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /myvision-button primary/)
  assert.match(source, /readOnly: doorLocked/)
  assert.match(source, /myvision-spinner/)
  assert.match(source, /Несколько профилей объединяются в один запрос/)
})
