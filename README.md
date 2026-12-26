# NOTEit!

## Running on Linux

See [LINUX_SETUP.md](LINUX_SETUP.md) for Linux prerequisites, development commands,
which files can be regenerated, and how to keep your private vault when moving computers.

NOTEit! is a private, single-user place for personal memories and stories. Every saved story is a **NotedOne**; the private collection is **NotedOnes**.
NOTEit! is a **private, local-only desktop application** for personal memories and stories. Every saved story is a **NotedOne**; the private collection is **NotedOnes**.

This V1.1 uses React and Vite in the browser, Express on the local server, SQLite for storage, and the browser Web Crypto API for encryption.
The current version is a **Tauri v2 desktop application**. Memory content is encrypted on your device using AES-256-GCM with a key derived by Argon2id from your password. No server, account, cloud storage, or internet connection is ever needed.

## What is implemented

- First-run password creation and confirmation
- No account, recovery email, cookies, or stored password
- PBKDF2-SHA-256 key derivation with a unique 128-bit salt and 310,000 iterations
- AES-256-GCM encryption in the browser with a new 96-bit IV for every encrypted field
- Encrypted Day’s Name and story storage in SQLite
- Lock-on-refresh and an automatic lock after 10 minutes of inactivity
- A calm writing page with an expanding story area
- A draggable, keyboard-movable **NotedOnes** button whose position is saved locally
- One-time setup of five custom private questions after the main password is unlocked
- PBKDF2-SHA-256 answer verifiers with an individual random salt per answer; plain answers are never stored
- Immediate access to the concealed archive, followed by one randomly selected private question before revealing a chosen NotedOne
- Three-attempt protection with increasing pauses and server-side verification rate limiting
- Concealed archive cards with a gentle shimmer and reduced-motion support
- Local-only decryption and removal of opened story text from React state when hidden or locked
- Changing local welcome lines after two hours or three successful opens, without reading story content
- Express security headers, no-cache responses, request limits, validation, and parameterized SQL
- First-run password creation (min 10 characters) with Argon2id key derivation (Rust)
- AES-256-GCM encryption for every NotedOne, each with a fresh random nonce, stored as an encrypted `.note` file — not in SQLite
- Five custom private questions (PBKDF2-SHA-256 hashed answers, never stored in plaintext) required to open or delete a NotedOne
- Three-attempt lockout with increasing pauses for wrong answers, enforced in Rust
- Auto-lock after 10 minutes of inactivity
- Lock button with unsaved-content warning when writing is in progress
- A calm writing page (date, day name, expanding story area)
- Archive of concealed NotedOne cards — only dates visible until unlocked
- **Delete a NotedOne** — requires answering a private question before permanent removal; file is overwritten with zeros before deletion
- Draggable, keyboard-movable NotedOnes button (position persisted in localStorage)
- Rotation of welcome lines after two hours or three visits
- Automatic one-time migration from V1 Express/SQLite data on first desktop unlock
- Full offline operation — no network calls after installation

## Requirements
## Architecture

- Node.js 20 or later
- A current browser with the Web Crypto API
```
NOTEit! (Tauri v2 desktop)
├── client/         React + Vite frontend (UI only, no crypto)
├── src-tauri/      Rust backend
│   ├── src/lib.rs  All crypto, storage, and security logic
│   └── Cargo.toml  Dependencies: aes-gcm, argon2, rusqlite, zeroize …
├── server/         V1 legacy Express API (kept for migration reference only)
└── backup-v1/      Earlier version snapshot
```

`localhost` is treated as a secure browser context. If you later host NOTEit! anywhere else, use HTTPS or Web Crypto may be unavailable.
**Security model**: The encryption key never leaves Rust. The frontend calls Rust commands via Tauri IPC (`invoke()`). Plaintext memory content is never written to SQLite, logs, or unencrypted files.

## Run locally
**Data location**: `%APPDATA%\com.noteit.desktop\` (Windows)
- `noteit.db` — SQLite metadata (no memory content)
- `vault/` — encrypted `.note` files (AES-256-GCM ciphertext)
- `legacy-v1/notedones.db` — read-only snapshot of V1 data (migration only)

Open two terminals from this folder.
## Requirements

Terminal 1 — API and SQLite:
- Windows with WebView2 (ships with Windows 10/11 or auto-installed)
- For development: Rust toolchain + Node.js 20+

```bash
cd server
npm install
npm run dev
```
## Run in development

Terminal 2 — React application:

```bash
cd client
```powershell
npm install
npm --prefix client install
npm run dev
```

Visit <http://127.0.0.1:5173>.
This starts the Vite dev server and launches the Tauri window with hot reload.

The SQLite file is created automatically at `server/database/notedones.db`. Vite proxies `/api` calls to `http://127.0.0.1:3001` during development.
## Build for distribution

## Windows desktop app

NOTEit! can also run as a lightweight Tauri desktop application. The desktop build does not run an
Express server and does not require Node.js after installation.

```powershell
npm install
npm --prefix client install
npm run desktop:build
npm run build
```

The Windows setup executable is written under `src-tauri/target/release/bundle/nsis/`.
The Windows NSIS installer is written to `src-tauri/target/release/bundle/nsis/`.

Desktop data is stored separately from the executable in the current Windows user's application-data
folder as `vault.noteit`. Day's Names and story bodies remain AES-GCM ciphertext in that file. A shared
installer never includes the creator's vault.

On the first desktop launch from this source tree, NOTEit! looks for the legacy
`server/database/notedones.db`. If found, it opens the database read-only, creates
`legacy-notedones-backup.db` in the desktop application-data folder, and copies every security record,
private question, and NotedOne into the new vault. The original database and its WAL files are not
deleted or overwritten.

### Optional one-command development

From the project root:

```bash
npm install
npm run install:all
npm run dev
```

## Configuration

The defaults work without an environment file. To change them:

```bash
cd server
copy .env.example .env
```

On macOS or Linux, use `cp .env.example .env` instead. Available server settings:

| Setting | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3001` | Express port |
| `CLIENT_ORIGIN` | localhost and `127.0.0.1` on port 5173 | Allowed browser origin; comma-separate multiple origins |
| `DATABASE_PATH` | `./database/notedones.db` | SQLite path, resolved from `server/` |

If the frontend and API are served from different origins, copy `client/.env.example` to `client/.env` and set `VITE_API_URL`.

## Production build

Build the frontend with:

```bash
cd client
npm run build
```

The optimized site is written to `client/dist`. Start the API with:

```bash
cd server
npm start
```

Serve `client/dist` from an HTTPS-capable static host or reverse proxy and route `/api` to the Express server. Set `CLIENT_ORIGIN` to the exact frontend origin.

## Privacy model

The password is used only in browser memory. PBKDF2 derives 512 bits: one half becomes the non-extractable AES-GCM key, and the other half is hashed with a domain label to make the stored verifier. The server receives only the public salt, verifier, iteration count, dates, IVs, and encrypted fields. It never receives the password, AES key, Day’s Name, or story in readable form.

Private-question answers are normalized, salted individually, and verified with PBKDF2-SHA-256 on the local server. Only the question text, random salt, and verifier are stored. Questions are an additional reveal gate and never replace or derive the AES encryption key.

The date is intentionally not encrypted so concealed NotedOnes can be arranged and identified by date. The browser locally decrypts only the NotedOne that the user deliberately opens.

This design protects readable memory content if the SQLite file is casually inspected or copied. It does not claim to be impossible to compromise: malware, a hostile browser extension, modified frontend code, an unlocked device, or a weak password can still expose data. Choose a long, unique password and keep the device secure.

**There is no password reset. If the password is forgotten, the memories cannot be recovered.**

## Backups

To back up NOTEit!, stop the server and copy `server/database/notedones.db` to a safe location. The database contains ciphertext, but keep the backup private. Restore by putting the file back at the same configured database path before starting the server.

## Project map

```text
noteit!/
├── client/
│   ├── src/
│   │   ├── components/
│   │   ├── crypto/crypto.js
│   │   ├── pages/
│   │   ├── services/api.js
│   │   ├── styles/global.css
│   │   └── App.jsx
│   └── vite.config.js
├── server/
│   ├── database/
│   │   ├── db.js
│   │   └── schema.sql
│   ├── middleware/validation.js
│   ├── routes/
│   └── app.js
└── README.md
```

V1.1 intentionally has no editing, deletion, search, tags, analytics, accounts, or recovery flow.
