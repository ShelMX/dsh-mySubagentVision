# Security policy

## How to report

Use a private GitHub security advisory:
https://github.com/ShelMX/dsh-mySubagentVision/security/advisories/new
Do not open a public issue for a vulnerability.

## What counts as a secret

- Tokens, keys, connection strings with a password, private keys.
- Connection field values in the DSH profile: DSH stores them; the plugin sees only
  names and state.
- Image bytes and their descriptions: these are user data, not public content, and
  never enter the repository.

## What we promise

- The plugin stores no secrets and prints none; the repository contains no secrets.
- The description cache holds text only; attachments stay in the attachment store.
- On macOS recognition runs through the gate Host service; on Linux the built-in
  balancer talks only to `127.0.0.1`, and only to unload/load models.
- `vision_ask` accepts only an `attachmentId`; arbitrary paths are rejected.
- CI runs `scripts/repo_secret_scan.py`; any finding fails the build.

## What is not a vulnerability

- Local access to the cache file by the same user.
- Recognition failure when a provider is unavailable or a model is busy: this is a
  documented failure; the thread continues with a placeholder.
