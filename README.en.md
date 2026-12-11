# dsh-mySubagentVision

A DSH plugin that gives external vision to models without image input. The thread
accepts an image without an error, receives a text description in the same request,
and can ask follow-up questions about the image through the `vision_ask` tool.

[![ci](https://github.com/ShelMX/dsh-mySubagentVision/actions/workflows/ci.yml/badge.svg)](https://github.com/ShelMX/dsh-mySubagentVision/actions/workflows/ci.yml)
[![release](https://img.shields.io/github/v/release/ShelMX/dsh-mySubagentVision)](https://github.com/ShelMX/dsh-mySubagentVision/releases)
[![license](https://img.shields.io/badge/license-MIT%20%2F%20CC%20BY%204.0-blue)](LICENSE)

[Русский](README.md) · English · [中文](README.zh.md)

## Status and supported platforms

| Parameter | Value |
|---|---|
| State | experimental |
| OS | Ubuntu 22.04 / 24.04, macOS 14+ |
| DSH | ≥ 0.2.2-rc.5, `web` or `desktop` profile |
| Runtime | Node.js ≥ 22.15 |
| Data | JSON cache at `~/.dsh/plugin-data/dsh-mySubagentVision/cache.json` |
| Ports | none of its own; the page and API use the DSH port |

Verified on macOS 14 and Ubuntu 24.04, 2026-12-11. Other OSes were not tested.

## Features

| Feature | What it does | Limit |
|---|---|---|
| Shadow models | adds `<Provider> · MyVision` with the same model ids and `image` in `inputModalities` | only the first model variant of a provider |
| Image description | reads bytes from the attachment store, calls the recognizer, replaces `image` with text | one recognizer in the first version |
| `vision_ask` | asks a follow-up question by `attachmentId`, bypassing the description cache | attachment-store items only |
| Cache | key `sha256 + recognizer + model + profile + language` | 30-day TTL, 200 MB |
| Profiles | `screenshot`, `document`, `freeform`; several can be selected | combined into one request |
| Language | `en` or “user language” | from the question, otherwise the UI language |
| Local models | macOS: through the `@local/local-models` gate; Linux: built-in balancer | see `docs/CONFIG.md` |

## Diagrams

- [Architecture](design/dsh-mySubagentVision.html) — interactive diagram.
- [Sequence](design/dsh-mySubagentVision-sequence.html) — image flow.

![Architecture](design/dsh-mySubagentVision.png)

![Sequence](design/dsh-mySubagentVision-sequence.png)

GitHub renders HTML as source; the PNGs above are static previews, while the HTML
files open locally or after “Download”.

## Installation

```bash
git clone https://github.com/ShelMX/dsh-mySubagentVision.git
cd dsh-mySubagentVision
./install.sh                      # default profile: desktop
# or: ./install.sh ~/.dsh/profiles/web
./scripts/verify.sh
```

Restart the app after installing the client half: client modules are scanned at
startup. The host half is picked up by Cordis live reload. Full protocol —
[`AGENTS.en.md`](AGENTS.en.md); parameters — [`docs/CONFIG.md`](docs/CONFIG.md).

## Configuration

| Parameter | Default | Meaning |
|---|---|---|
| `wrapped` | empty | `provider` + `model` pairs that receive vision |
| `recognizer.kind` | `provider` | `provider` or `door`; derived from `balancer` |
| `recognizer.provider` / `model` | empty | recognition model from the DSH catalog |
| `defaultProfiles` | `["screenshot"]` | one or more description profiles |
| `language` | `user` | `en` or the user language |
| `balancer` | `builtin` | `builtin` on Linux, `custom` for the macOS gate |
| `maxTokens` / `timeoutMs` | `1600` / `120000` | recognizer response limits |
| `cache.ttlDays` / `maxBytes` | `30` / `200 MB` | cache lifetime and size |

The recognition model is selected on the plugin page; on macOS the list comes from
`localModels.models('vision')`, elsewhere from the DSH catalog. The DSH “vision”
flag does not decide this: the plugin reads the model metadata itself.

## Dependencies

| Name | Why | Link | Version | License | Required |
|---|---|---|---|---|---|
| DeepSeek Harness | plugin host | local installation | ≥ 0.2.2-rc.5 | MIT | required |
| Node.js | plugin runtime | https://nodejs.org/ | ≥ 22.15 | MIT | required |
| `@local/local-models` | macOS local-model gate | local profile plugin, no public repository | — | — | optional |
| llama-swap | Linux built-in balancer | https://github.com/mostlygeek/llama-swap | ≥ 0.2 | MIT | optional |
| Ollama | local recognizer | https://ollama.com/ | ≥ 0.5 | MIT | optional |

The plugin has no npm dependencies; tests use the built-in `node:test`.

## Security

- No secrets are stored in the repository; `scripts/repo_secret_scan.py` checks this in CI.
- The plugin keeps no image bytes: only text descriptions are cached; attachments
  remain in the DSH attachment store.
- On macOS recognition runs through the gate Host service; on Linux the built-in
  balancer talks only to `127.0.0.1`, and only to unload/load models.
- `vision_ask` accepts only an `attachmentId`; arbitrary host paths are rejected.
- Report vulnerabilities through [`SECURITY.en.md`](SECURITY.en.md), not a public issue.

## Development

```bash
npm test
node --check index.js && node --check client.js
python3 scripts/repo_secret_scan.py .
bash scripts/verify.sh
```

Release gates — the “Repository formatting standard” in the project workspace,
`docs/REPO-STANDARD.md`, §9.

## Releases

[`CHANGELOG.md`](CHANGELOG.md) and [Releases](https://github.com/ShelMX/dsh-mySubagentVision/releases).

## Limitations

- One recognizer in the first version; multiple recognizers are the next version.
- The Linux built-in balancer assumes loopback ports for llama-swap (`:8081`) and
  Ollama (`:11434`); they are not configurable in the first version.
- The description cache is local and does not sync between devices.
- `vision_ask` does not accept URLs or arbitrary paths.
- OSes other than macOS 14 and Ubuntu 22.04/24.04 were not tested.

## License

MIT (code) / [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (docs).
Full text — [`LICENSE`](LICENSE).
