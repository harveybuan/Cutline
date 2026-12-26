# Security Policy

Cutline is an early public alpha. It runs locally on macOS, embeds YouTube web content in isolated child webviews, bridges AI agents to the editor over a local socket, and can talk to Google/YouTube APIs with user-supplied OAuth credentials. Security reports are taken seriously.

## Supported versions

| Version | Supported |
| --- | --- |
| `0.1.x` (alpha, `main`) | Security fixes are applied to `main` on a best-effort basis |
| Older builds / forks | Not supported |

There are no signed binary releases yet; build from source or verify the commit you are testing.

## Reporting a vulnerability

**Please do not open a public issue for security problems.**

Report privately using GitHub's [private vulnerability reporting](https://github.com/harveybuan/Cutline/security/advisories/new) for this repository. If that is unavailable, contact the maintainer [@harveybuan](https://github.com/harveybuan) through GitHub to arrange a private channel.

Please include:

- A description of the issue and its impact.
- Steps to reproduce or a proof of concept (use a local test project and dummy credentials).
- Affected commit/version and macOS version.
- Any suggested fix or mitigation.

Never send real Google credentials, tokens, Keychain contents, private videos, or other people's data.

## What to expect

- Acknowledgement of your report as soon as practical.
- An initial assessment and follow-up questions if needed.
- Coordinated disclosure: we will agree on a disclosure timeline with you and credit you in the fix notes unless you prefer otherwise.
- This is a volunteer-run alpha project; response times are best-effort and no bug bounty is offered.

## Scope

In scope (examples):

- Bypassing the rule that desktop/Tauri commands are only served to Cutline's `main` webview.
- Escaping the YouTube child-webview restriction (`youtube.com`) or reaching native commands from YouTube content.
- Agent/MCP bridge issues: accessing the `agent.sock` socket from other local users, helper replacement/privilege issues, prompt/content escaping from `mcp__cutline` into other services, or agents able to upload/publish or modify files outside intended boundaries.
- Content-Security-Policy weaknesses, SVG rasterization loading scripts/external resources, local file path traversal in `.cutline` packages, media import or export paths.
- Credential handling: OAuth client secrets/tokens in plaintext outside the macOS Keychain, token leakage in logs/errors, or unsafe OAuth redirect/callback handling.
- Export/import path handling that could overwrite originals or write outside chosen locations.
- Supply-chain issues in repository code or build scripts.

Out of scope:

- Issues that require an attacker to already have full control of your macOS user account or root access.
- YouTube's own site/player behavior, or vulnerabilities in third-party services (report those to the respective vendor).
- Missing security hardening already documented as a known limitation, e.g. the app is ad-hoc signed and not notarized, live upload has not been verified end-to-end, and there is no sandboxed App Store distribution.
- Social engineering or physical attacks.

## Security design notes

- The Tauri invoke handler rejects commands from any webview other than `main`; YouTube views are incognito and restricted to `youtube.com`.
- The MCP helper relays JSON-RPC over a user-private Unix socket (`agent.sock`, mode `0600`) in the app data folder. Agents run as your macOS user — Cutline's tools are a capability boundary for the editor, **not** an OS sandbox for the agent process you choose to launch.
- Claude Code is started with `--strict-mcp-config` and only `mcp__cutline` pre-approved; Codex is configured via command-line MCP flags; OpenCode reads a generated `opencode.json`. The agent has no publish/upload tool.
- Cutline never bundles credentials. If you configure publishing, your Google OAuth client ID/secret and the YouTube grant are stored in the macOS Keychain.
- Never commit secrets; `.env*` and personal agent/build state are git-ignored.

## Safe harbor

Good-faith security research following this policy is welcome. Do not access other users' data, pivot to third-party services, run denial-of-service tests against YouTube/Google, or test against accounts/media you do not own. We will not pursue legal action for accidental, good-faith violations arising from research conducted under this policy.
