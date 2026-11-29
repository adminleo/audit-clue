# Audit Clue desktop (macOS, bring your own keys)

The full workbench on your Mac: your own Gemini key, your own optional challenge token, your data in your own folder.
Nothing runs on our server. A native window ([Tauri](https://tauri.app)) starts the same Bun backend the server image runs,
on `127.0.0.1` only, and shows the web app.

## Install (unsigned build)

The DMG is not signed or notarized yet, so macOS asks once before opening it.

1. Download the DMG for your Mac from the draft release: `macos-arm64` (Apple silicon) or `macos-x64` (Intel). Check it against `SHA256SUMS.txt` if you like: `shasum -a 256 Audit-Clue-*.dmg`.
2. Open the DMG and drag **Audit Clue** into **Applications**.
3. First start: in Finder, Control-click **Audit Clue** → **Open** → **Open**. (macOS 15+: if it says the app "cannot be opened", go to System Settings → Privacy & Security → **Open Anyway**.)
   Terminal alternative: `xattr -dr com.apple.quarantine "/Applications/Audit Clue.app"`.
4. The app opens on an invented sample company (`local-sample`). Open **Settings** from your profile menu (top right).

Data folder: `~/Library/Application Support/Audit Clue/` (`data/`, `cache/`, `state/`, `logs/`, `settings.json`). Uninstall: delete the app, that folder, and the two Keychain items named "Audit Clue".

## Keys (Settings)

| Setting          | Stored in                    | Without it                                                                     |
| ---------------- | ---------------------------- | ------------------------------------------------------------------------------ |
| Gemini API key   | macOS Keychain, "Audit Clue" | Plain, non-AI texts; detection, proof check and release never depend on it.    |
| Challenge token  | macOS Keychain, "Audit Clue" | No document requests to the Audit Clue API. Local datasets never need it.      |
| ClickHouse Cloud | macOS Keychain, "Audit Clue" | Processed results stay on this Mac only.                                       |
| Dry run, budget  | `settings.json`              | Dry run is on by default; budgets work exactly as in the server (`PbcClient`). |

Key values go from the Settings form to the Keychain through the native shell, and from the Keychain into the backend's
environment when it starts. They are never written to a file, a log or the page; the backend reports only yes/no.
Every save restarts the backend (a few seconds). After an app update macOS may ask once whether Audit Clue may read
its Keychain items: choose **Always Allow**.

## Open models instead of Gemini

Settings → **AI model** → **Open model**: any OpenAI-compatible endpoint on your machine, so case data never leaves it.
With [Ollama](https://ollama.com): `ollama pull qwen3:8b`, then endpoint `http://127.0.0.1:11434/v1` and model
`qwen3:8b` (LM Studio: `http://127.0.0.1:1234/v1`). An endpoint key is optional and goes to the Keychain too. The model
only explains and drafts, exactly like Gemini; Ask needs a model with tool calling. On the server the same switch is
`LLM_PROVIDER=openai-compatible`, `LLM_BASE_URL`, `LLM_MODEL` (`apps/server/src/llm/README.md`).

## Data

Datasets are folders in `data/` (Settings → Data → **Show in Finder**), then pick one under **Open dataset**:

```
data/local-acme/raw/ledger.csv(.gz)    a company of your own, same columns as the Practice ledger
data/local-acme/raw/records.zip        or an unpacked data/local-acme/records/ folder
data/local-acme/pbc/<entry>/*          documents behind an entry (PDF, HTML, CSV, images)
data/practice/raw/{ledger.csv.gz,records.zip}   downloaded Practice files (Final: data/final/raw/)
```

Requests on a local dataset read its `pbc/` folder with the same cache, log, repeat and budget rules as the API.

## How it works

- `desktop/src-tauri/` — the shell (Rust). Picks a free port, starts `payload/runtime/bun --no-env-file payload/server/server.js` with a clean environment (Keychain keys, `settings.json`, `AUDIT_CLUE_HOME`), waits for `/api/health` and opens `/desktop/enter` with a per-launch token. The window stays on that origin; other links open in your browser.
- `apps/server/src/desktop/` — desktop mode of the backend: one local admin, no Vonage or passkeys, session through the launch token. Only `desktop/main.ts` turns it on; the server image starts `index.ts` and can never reach it (`desktop.test.ts` checks the Dockerfile and `deploy/`). The release of an accusation keeps its proof gate ("proven" only), the explicit "Freigeben" and a step-up, which runs on the local mock (approve or reject in the window) because there is no phone. Sending is not built, in the server or here.
- The bundled backend is `apps/server/src/desktop/main.ts` built with `Bun.build`. chDB is not bundled: its 350 MB native library ships as a package next to the bundle, one per architecture (no universal build, it would double the download).

## Build

```bash
bun install
bun run desktop:build          # web app → payload → .app + .dmg for this Mac's architecture
```

Needs Rust (`rustup`), Node 22 (for `vp`) and the Bun version from the Dockerfile (it is copied into the app). The DMG
lands in `desktop/src-tauri/target/release/bundle/dmg/`. `bun run desktop:build -- --stage-only` only stages
`desktop/build/payload/` (then `cd desktop/src-tauri && cargo tauri dev`).

CI: tag `desktop-vX.Y.Z` (not `vX.Y.Z`, that deploys the server) → `.github/workflows/desktop.yml` builds arm64 and x64
DMGs and attaches them to a draft release.

## Not done yet

- Signing and notarization: needs an Apple Developer ID certificate as CI secrets (`APPLE_CERTIFICATE`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`); Tauri signs and notarizes when they are set. Until then the app is ad-hoc signed and needs the first-start step above.
- Auto-update.
