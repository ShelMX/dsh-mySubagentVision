# Agent rules: dsh-mySubagentVision

Product: a DSH plugin that gives external vision to models without `image`. Environment:
Ubuntu 22.04/24.04 or macOS 14+, DSH with a `web` or `desktop` profile, Node.js ≥ 22.15.
Step order — `docs/REPO-STANDARD.md` §6; a step is skipped only with the note
“not applicable because …”.

## 1. Conformance check

| What | Command | Expected |
|---|---|---|
| OS | `lsb_release -ds` or `sw_vers` | Ubuntu 22.04/24.04 or macOS 14+ |
| DSH | `dsh --version` | ≥ 0.2.2-rc.5 |
| Profile | `ls ~/.dsh/profiles/desktop` or `ls ~/.dsh/profiles/web` | the directory exists |
| Node.js | `node --version` | ≥ v22.15 |
| git | `git --version` | ≥ 2.30 |
| Free port | `lsof -nP -iTCP -sTCP:LISTEN | grep <DSH port>` | our DSH process |

If any item fails → **stop**, name the item and what was expected. Do not continue
“to see what happens”.

## 2. Porting

- Another DSH kind: `install.sh` takes the profile directory; Web uses
  `~/.dsh/profiles/web`, Desktop uses `~/.dsh/profiles/desktop`.
- Another OS: macOS uses the `@local/local-models` gate; Linux uses the built-in
  balancer. Only the `balancer` setting changes; the code is the same.
- Verified: macOS 14, Ubuntu 24.04. Not verified: Windows and other profiles —
  treat as unknown.

## 3. Installation

```bash
git clone https://github.com/ShelMX/dsh-mySubagentVision.git
cd dsh-mySubagentVision
./install.sh
# web profile: ./install.sh ~/.dsh/profiles/web
./scripts/verify.sh
```

`install.sh` symlinks the package into the profile's `node_modules`, adds it to
`dsh.profile.bundles`, and appends the `my-subagent-vision` row to `cordis.patch.yml`.
Load check: Plugins → dsh-mySubagentVision; the host answers `{"ok":true}` on
`GET /plugin/myvision/api/state`.

## 4. Dependencies

Only DSH and Node.js are required. `@local/local-models` is needed for local models
on macOS; llama-swap and Ollama are needed for local recognition on Linux.

```bash
ls ~/.dsh/profiles/desktop/node_modules/@local/local-models   # macOS gate, if needed
curl -fsS http://127.0.0.1:11434/api/tags >/dev/null && echo ollama-ok
```

After each step, verify: command → expected answer; otherwise stop.

## 5. Configuration

1. Open Plugins → dsh-mySubagentVision.
2. Add a wrapped model (provider + model) and select its `… · MyVision` variant in
   the model selector.
3. Choose the recognizer: provider + model, or a local model from the gate list.
4. Save; verify with “Test recognition”.
5. Success check: `GET /plugin/myvision/api/state` → `config.recognizer` is filled,
   `/test` returns `{"ok":true}`; a new thread accepts an image without an error.
6. Rollback: remove `my-subagent-vision` from `cordis.patch.yml` and the package from
   `dsh.profile.bundles`; restart the app.

The user enters values; the agent never reads or prints tokens/keys.

## 6. Update and rollback

```bash
git fetch --tags
git checkout v0.1.0        # or a newer tag
./install.sh
./scripts/verify.sh
```

After a client-half update, restart the app; the host is picked up by live reload.
Rollback: `git checkout <previous tag>`, `./install.sh`, verify. A published tag is
never moved; a defect is fixed by the next patch.

## 7. Behaviour rules

- Never read or print secrets: the human enters values.
- Never edit the live profile `~/.dsh/profiles/**` by hand; use `install.sh`.
- Restart DSH only through `bash scripts/restart_gate.sh` in the workspace.
- Before saying “done”: `npm test`, `python3 scripts/repo_secret_scan.py .`,
  `bash scripts/verify.sh`; report the result, not “tests are green”.
- Do not disable other plugins or change their settings.
- Do not extend `vision_ask` to arbitrary paths without the owner's decision.

## 8. What must not change

- Public operation names, config field names and `/api/*` response shape.
- The attachment-store schema and other plugins' settings namespaces.
- The task statement and acceptance criteria.
- Secrets, real addresses and ids in examples; placeholders only.
- A database schema without a migration.

Verified: macOS 14 and Ubuntu 24.04, 2026-12-11, owner.
