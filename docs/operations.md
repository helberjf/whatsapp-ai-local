# Installation and operations

How to run Whats AI with a real WhatsApp account on Windows, where its data lives, and how to diagnose problems. To evaluate the project without pairing a phone, use the [isolated demo](../README.md#try-the-demo).

## Run with your WhatsApp account

### Requirements

- Windows with PowerShell.
- Node.js **22.13 or later** and npm.
- Docker Desktop configured for **Linux containers**.
- Internet access and a WhatsApp account available for linked-device pairing.
- Optional: Python, FFmpeg, and OpenAI Whisper for local audio transcription. Ollama is a separate optional installation for local AI answers.

### First start

```powershell
npm ci
npm start
```

The **Whats AI** desktop shortcut shows a compact progress window while it prepares local credentials, starts Docker and the databases, and opens [Whats AI](http://127.0.0.1:8766/) after the health check succeeds. Docker, Node and PowerShell output stays hidden during normal use. If startup fails, the window remains open with a friendly message; technical details are appended to `data/launcher.log`. Existing configuration and pairing data are preserved.

Whats AI is also an installable PWA. In Chrome or Edge, open the browser menu and choose **Install Whats AI** to add it to the desktop and Start menu with its own icon and standalone window. The application still needs the local launcher and services; private conversations, media, health responses, and API data are never stored in the PWA cache.

In **Conexão WhatsApp**, choose **Conectar WhatsApp**. On the phone, open **Linked devices → Link a device**, then scan the QR code shown on the computer. Pairing survives ordinary restarts while its Docker volumes remain intact.

### Several WhatsApp accounts

Use the account button at the top of the sidebar to see the status of every account, add another one, or switch between them. Each account is its own Evolution instance, paired with its own QR code. The original account keeps its instance and session; its former `data/atendimento.json` state is migrated to PostgreSQL. Updating requires no new pairing.

| Per account | Shared by all accounts |
| --- | --- |
| Conversations, contacts, CRM, quick replies, scheduled messages, triggers, automations, assistant rules and activity, team queue and dashboard, voice flow, human-timing and transcription settings, real-time connector events | Knowledge base, product catalog, AI provider and keys, voices |

Everything a browser tab sends goes through the account that tab is showing; switching reloads the page, and a tab keeps its account. **Desconectar** ends only that account's session and keeps its data. **Remover** deletes that instance from the connector, including its synchronized messages, and exports its local attendance data to `data/contas-arquivadas/`. The last remaining account cannot be removed. If the same number is paired in two accounts, the list shows a warning because automatic replies could be sent twice.

Local integrations with the `X-Integration-Token` header use the first account unless they send `X-WhatsApp-Account` with an account ID. Responses carry the account used in the header of the same name, and an unknown ID returns 404 instead of falling back to another account.

Other entry points:

| Command or launcher | Purpose |
| --- | --- |
| `npm run configure` | Generate missing initial configuration without replacing existing secrets. |
| `npm run serve` | Run only the Node server when configuration and the connector are already available. |
| `npm run shortcut` | Create the visual **Whats AI** desktop shortcut and migrate a previous project-owned shortcut. |
| **Whats AI** desktop shortcut | Start the local stack through a visual progress window, without displaying a command window. |
| `Iniciar WhatsApp Central.cmd` / `npm start` | Start the same local stack in textual diagnostic mode. The launcher opens the browser and restarts an older running build after an update. |
| `Parar WhatsApp Central.cmd` / `npm run stop` | The supported stop command: stop the application and containers while preserving data. |
| `Ativar inicio com Windows.cmd` | Opt into starting the services at Windows sign-in. |
| `Desativar inicio com Windows.cmd` | Remove that sign-in shortcut. |

The desktop shortcut runs `scripts/launcher-ui.cjs`, which records startup details in `data/launcher.log`. `Iniciar WhatsApp Central.cmd` and `Parar WhatsApp Central.cmd` remain the textual diagnostic launchers; they run `scripts/open-central.cjs` and `scripts/stop-central.cjs`. Starting and stopping happen in Node (`scripts/start-central.cjs`), not PowerShell, because an antivirus behavior shield (Avast, IDP.Generic) quarantined the former `start-central.ps1` and `stop.ps1` mid-start. `scripts/windows-ca.ps1` still refreshes the HTTPS chain, but it is optional — if it is blocked, the certificate saved in `data/certs` is reused.

If the launcher reports that Docker did not start, open Docker Desktop and read its error. If the error mentions `docker-secrets-engine\engine.sock`, a socket left by an interrupted shutdown is blocking it: quit Docker Desktop, delete `%LOCALAPPDATA%\docker-secrets-engine\engine.sock` (restart Windows first if it cannot be deleted) and start again.

The application listens on `127.0.0.1:8766`; Evolution API is published on `127.0.0.1:8767`. PostgreSQL and Redis have no published Windows ports. Keep the computer awake, Node running, Docker active, and WhatsApp connected for scheduling and automatic replies to work with the browser closed.

### Local transcription

Install FFmpeg on the Windows `PATH`, then prepare Whisper:

```powershell
python -m pip install openai-whisper
python -c "import whisper; whisper.load_model('base')"
```

The second command downloads the model. Configure model and language in **Transcrição de áudios**; the default is local Whisper `base` in Portuguese. Set `WHATSAPP_WHISPER_PYTHON` or `WHATSAPP_FFMPEG` before launching if the executables are in another location. The application first checks the standard Python 3.10 installation path, then `python.exe` on `PATH`.

Transcription accepts audio up to **10 MB and 10 minutes**. In **Transcrição de áudios** you choose how many audios run at the same time (1 to 4; each local job uses up to 4 CPU cores) and the queue limit (10 to 500, default 100). Temporary audio files are removed after processing.

For faster CPU transcription, install [faster-whisper](https://github.com/SYSTRAN/faster-whisper) and download the model once, then select **faster-whisper** as the local engine. The central only uses models already on disk; it never downloads one during a transcription.

```powershell
python -m pip install faster-whisper
python -c "from faster_whisper import WhisperModel; WhisperModel('base')"
```

Interrupted or failed jobs require an explicit retry; local failures do not automatically send audio to a cloud provider.

## Privacy and persistence

**Where data lives.** In a normal installation, central data lives in a dedicated PostgreSQL database (`whatsapp_central`) inside Docker, next to the connector's own database where Evolution API keeps messages and the WhatsApp session. The tests and the isolated demo use the same store interface on `data/central.sqlite` (Node's built-in SQLite), so they need no Docker. Sharing the central across computers would require a separate persistence, authentication and deployment design; the current attendant labels do not provide those boundaries. Backups are described at the end of this section.

This is a local application without per-person authentication. The HTTP server binds to loopback, validates the host and origin, requires a per-process token for API access, and sets browser security headers. Exposing it through a reverse proxy or changing the bind address requires a separate authentication and deployment design.

Production stores the central's account registry, contact/CRM metadata, scheduling, automation, send reservations, transcription results, AI configuration, products and knowledge text in the dedicated **`whatsapp_central` PostgreSQL database**, using its own non-superuser login. The Evolution connector retains its separate `whatsapp` database and existing paired instances. The application pool connects only through `127.0.0.1:8768`; the port is not published on other host interfaces. State documents use JSONB with row locks for updates, while knowledge text and credentials have separate tables. This preserves the service contracts; it is not a claim that the existing single-process reply workers support running multiple application servers.

AI, transcription, connector and integration credentials are encrypted **before database writes**, using Windows DPAPI for the current Windows user, and stored as BYTEA. Each assistant provider has its own credential, separate from the OpenAI transcription key. Switching providers never reuses another provider's key; removing a key affects only the selected provider. The interface receives only configured/not-configured information, never saved secrets. Copying the database to another computer or user does not make those keys decryptable there. On unsupported platforms, credential protection fails explicitly; there is no plaintext fallback.

At first production start, the application reserves its HTTP port **before migration**, reads the former JSON state and SQLite ciphertext, and imports them in one PostgreSQL transaction. Legacy plaintext AI/connector/integration keys are encrypted and verified before insertion; they never enter the JSONB documents. Knowledge text is imported from the extracted `.txt` files. The transaction verifies imported contents and records a migration marker only after success. A failed import rolls back and stops startup; a later start can retry. Once marked, startup never re-imports stale local files. All original files remain preserved as migration sources; subsequent writes go to PostgreSQL. PostgreSQL failure does not silently switch production back to JSON or SQLite.

The former shared assistant credential is migrated to the configured cloud provider after a verified encrypted write. If the old configuration uses Ollama, its former cloud key has no reliable provider attribution: it is retained in an encrypted, unassigned entry and never sent to another provider. Re-enter the appropriate key when selecting a cloud provider in that case. Model-list requests do not follow redirects or send saved keys to a different API address; paste a key explicitly when querying another address.

The PostgreSQL bootstrap connection is in `data/database.json`. Docker initialization secrets remain in `infra/.env`; the original `data/config.json` is retained as a migration source. These files are excluded from Git, but that exclusion is not encryption. Protect the Windows account and backups; do not share the data directory. The configurator preserves existing connector/container passwords, creates a separate central database password, and the launcher provisions the dedicated login/database before starting the server.

Current persistence locations are:

| Location | Contents |
| --- | --- |
| PostgreSQL `whatsapp_central`, schema `central` | State of the running central: attendance of each account (contacts, CRM, quick replies, scheduling, automations, transcriptions), account registry, archived accounts, knowledge base, catalog, product images, search vectors, provider/model metadata, encrypted credentials and migration markers. |
| `data/trigger-media/` | Immutable media files used by trigger rules, referenced by content hash. |
| `data/database.json`, `infra/.env` | Database connection and Docker initialization secrets. |
| Former JSON files, `data/knowledge/`, `data/product-images/`, `data/embeddings/`, `data/credentials.sqlite` | Preserved sources of the one-time imports; not read again after a successful migration. |
| `data/central.sqlite` | Used only by tests and the demo, with the same stores as PostgreSQL. |
| `data/*.log` | Local diagnostics. |

The central database, connector database and pairing session reside in Docker volumes named under `whatsapp-local`. **Do not remove those volumes or use `docker compose down -v` for an ordinary stop.** Back up `whatsapp_central` with PostgreSQL tools, the connector database/session, referenced media directories, and bootstrap secrets. Backing up former JSON/SQLite files alone does not capture new production writes. A restore must include both database records and their referenced files, and DPAPI ciphertext still requires the original Windows user/machine. The internal Compose name stays stable to retain existing volumes.

`data/`, connector environment files, logs, generated credentials, and dependencies are excluded from version control. The committed demo and test fixtures use fictional contacts. On Windows installations with HTTPS inspection, the optional trust helper exports a public certificate from an already trusted Windows root; it keeps TLS verification enabled and does not export a private key.

## Diagnostics

```powershell
docker compose -f infra/compose.yaml ps
docker compose -f infra/compose.yaml logs --tail=50 evolution
```

Inspect `data/server.err.log` for application startup failures. Keep logs and local data private when sharing an issue.
