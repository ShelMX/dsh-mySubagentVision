# dsh-mySubagentVision

DSH 插件：为不支持图片输入的模型提供外部视觉。会话可以正常接收图片，在同一请求
中收到文字描述，并可通过 `vision_ask` 工具继续追问图片内容。

[![ci](https://github.com/ShelMX/dsh-mySubagentVision/actions/workflows/ci.yml/badge.svg)](https://github.com/ShelMX/dsh-mySubagentVision/actions/workflows/ci.yml)
[![release](https://img.shields.io/github/v/release/ShelMX/dsh-mySubagentVision)](https://github.com/ShelMX/dsh-mySubagentVision/releases)
[![license](https://img.shields.io/badge/license-MIT%20%2F%20CC%20BY%204.0-blue)](LICENSE)

[Русский](README.md) · [English](README.en.md) · 中文

## 状态与支持平台

| 参数 | 值 |
|---|---|
| 状态 | 实验性 |
| 操作系统 | Ubuntu 22.04 / 24.04，macOS 14+ |
| DSH | ≥ 0.2.2-rc.5，`web` 或 `desktop` 配置 |
| 运行时 | Node.js ≥ 22.15 |
| 数据 | JSON 缓存：`~/.dsh/plugin-data/dsh-mySubagentVision/cache.json` |
| 端口 | 无独立端口；页面和 API 使用 DSH 端口 |

已在 macOS 14 和 Ubuntu 24.04 上验证（2026-12-11）；其他系统未验证。

## 功能

| 功能 | 作用 | 限制 |
|---|---|---|
| 影子模型 | 增加 `<提供商> · MyVision`，模型 id 相同，`inputModalities` 含 `image` | 每个提供商只包装第一个模型变体 |
| 图片描述 | 从附件库读取字节，调用识别模型，把 `image` 换成文本 | 第一版只有一个识别模型 |
| `vision_ask` | 按 `attachmentId` 追问，绕过描述缓存 | 只接受附件库中的项目 |
| 缓存 | 键：`sha256 + recognizer + model + 配置 + 语言` | TTL 30 天，200 MB |
| 描述配置 | `screenshot`、`document`、`freeform`，可多选 | 合并为一个请求 |
| 语言 | `en` 或“用户语言” | 优先问题语言，否则界面语言 |
| 本地模型 | macOS 走 `@local/local-models` 门控；Linux 走内置均衡器 | 见 `docs/CONFIG.md` |

## 示意图

- [架构](design/dsh-mySubagentVision.html) — 交互式图。
- [时序](design/dsh-mySubagentVision-sequence.html) — 图片处理流程。

![架构](design/dsh-mySubagentVision.png)

![时序](design/dsh-mySubagentVision-sequence.png)

GitHub 会把 HTML 显示为源码；上面的 PNG 是静态预览，HTML 可在本地打开或
通过“Download”下载。

## 安装

```bash
git clone https://github.com/ShelMX/dsh-mySubagentVision.git
cd dsh-mySubagentVision
./install.sh                      # 默认配置：desktop
# 或：./install.sh ~/.dsh/profiles/web
./scripts/verify.sh
```

安装客户端部分后请重启应用：客户端模块在应用启动时扫描。宿主部分由 Cordis
热重载。完整流程见 [`AGENTS.en.md`](AGENTS.en.md)，参数见 [`docs/CONFIG.md`](docs/CONFIG.md)。

## 配置

| 参数 | 默认值 | 含义 |
|---|---|---|
| `wrapped` | 空 | 获得视觉的 `provider` + `model` 对 |
| `recognizer.kind` | `provider` | `provider` 或 `door`；由 `balancer` 推导 |
| `recognizer.provider` / `model` | 空 | DSH 目录中的识别模型 |
| `defaultProfiles` | `["screenshot"]` | 一个或多个描述配置 |
| `language` | `user` | `en` 或用户语言 |
| `balancer` | `builtin` | Linux 用 `builtin`，macOS 门控用 `custom` |
| `maxTokens` / `timeoutMs` | `1600` / `120000` | 识别模型响应限制 |
| `cache.ttlDays` / `maxBytes` | `30` / `200 MB` | 缓存期限和大小 |

识别模型在插件页面选择；macOS 列表来自 `localModels.models('vision')`，其他平台
来自 DSH 目录。DSH 配置文件里的 “vision” 勾选不参与判断：插件读取模型自身的
元数据。

## 依赖

| 名称 | 用途 | 链接 | 版本 | 许可证 | 必要性 |
|---|---|---|---|---|---|
| DeepSeek Harness | 插件宿主 | https://github.com/deepseek-ai/DeepSeek-Harness | ≥ 0.2.2-rc.5 | MIT | 必需 |
| Node.js | 插件运行时 | https://nodejs.org/ | ≥ 22.15 | MIT | 必需 |
| `@local/local-models` | macOS 本地模型门控 | 配置内本地插件，无公开仓库 | — | — | 可选 |
| llama-swap | Linux 内置均衡器 | https://github.com/mostlygeek/llama-swap | ≥ 0.2 | MIT | 可选 |
| Ollama | 本地识别模型 | https://ollama.com/ | ≥ 0.5 | MIT | 可选 |

插件没有 npm 依赖；测试使用内置 `node:test`。

## 安全

- 仓库中没有密钥；CI 运行 `scripts/repo_secret_scan.py` 检查。
- 插件不存图片字节：缓存只存文字描述，附件仍在 DSH 附件库。
- macOS 通过门控 Host 服务运行；Linux 内置均衡器只访问 `127.0.0.1`，且只做
  模型卸载/加载。
- `vision_ask` 只接受 `attachmentId`；任意宿主路径会被拒绝。
- 漏洞请通过 [`SECURITY.en.md`](SECURITY.en.md) 报告，不要开公开 issue。

## 开发

```bash
npm test
node --check index.js && node --check client.js
python3 scripts/repo_secret_scan.py .
bash scripts/verify.sh
```

发布门禁见项目工作区的“仓库格式标准” `docs/REPO-STANDARD.md` §9。

## 发布

[`CHANGELOG.md`](CHANGELOG.md) 和 [Releases](https://github.com/ShelMX/dsh-mySubagentVision/releases)。

## 限制

- 第一版只有一个识别模型；多模型是下一版。
- Linux 内置均衡器假定 llama-swap（`:8081`）和 Ollama（`:11434`）在本机
  loopback；第一版不可配置。
- 描述缓存只在本机，不跨设备同步。
- `vision_ask` 不接受 URL 或任意路径。
- 除 macOS 14 和 Ubuntu 22.04/24.04 外的系统未验证。

## 许可证

代码 MIT / 文档 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。
完整文本见 [`LICENSE`](LICENSE)。
