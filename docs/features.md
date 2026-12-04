# Features in detail

The [README](../README.md) summarizes the project. This page documents each feature, its defaults and its boundaries.

## What it does

- **Conversations:** an expanded conversation column with contact/CRM tools available in a closable details panel. Search and filter by name, phone, labels, unread state, and attendance status; preserve drafts and scroll position during refreshes. Open global search from the sidebar or with **Ctrl+K**.
- **Messaging:** one attachment button for photos, videos, audio, documents, stickers, locations and contact cards; every option works in individual conversations and groups. Microphone recording remains available in individual conversations. **Enter** sends and **Shift+Enter** inserts a line break. Insert quick replies, copy message text, forward supported content, use emoji, create polls, and delete your own messages for everyone when the connector accepts the request.
- **WhatsApp features:** reply to a specific message (quoted), react with emoji, edit your own texts within WhatsApp's 15-minute window, share a location (typed coordinates or the browser's location) or a contact card, and open received locations and contact cards. Pin up to three conversations, mute (8 hours, 1 week, always), archive, mark as unread, block/unblock, star messages, search inside the loaded conversation, and get optional desktop notifications and sound. The contact sees "typing…" and "recording audio…" while you write or record (can be turned off). Edit your own WhatsApp name, about text, photo and privacy settings in **Meu perfil e privacidade**.
- **Media:** record voice messages from the composer, review playback, then explicitly send or discard. Recordings are sent as native WhatsApp voice notes (PTT). Choose **Enviar como texto** to preview and edit the local Whisper transcription, then select **Enviar texto** to send it. Tap **1** while recording or previewing audio, photos or videos to enable WhatsApp view once for that item. Recordings require browser microphone permission and stop at five minutes or the attachment size limit. Load received audio with seek/speed controls, start video with one play action, enlarge supported images, and read PDFs in the app with page/zoom controls. PDF rendering uses locally served [Mozilla PDF.js](https://mozilla.github.io/pdf.js/); documents are not uploaded to another viewer. Transcribe audio with local Whisper or an explicitly selected OpenAI transcription service.
- **Media previews:** received images show an inline preview automatically. Videos display their cover, name and duration when the connector provides those fields; the full video loads only after an explicit play action. Selected photos and videos show a local preview before sending, and removing or replacing the attachment releases its temporary URL.
- **Contacts and CRM:** **Contatos** lists the WhatsApp address book together with conversations (a phone number and a private `@lid` identifier of the same person count once, with the known phone shown), 200 at a time with search and status filters; contacts without a conversation open a new one. Maintain status, labels, private notes, pipeline stage, follow-up information, and per-contact automation preferences. Display profile and business details when WhatsApp makes them available.
- **Scheduled messages:** persist a text message for a future instant, edit or cancel eligible jobs, and show an explicit uncertain state when delivery cannot be confirmed.
- **Automatic triggers:** configure first-contact, keyword, and outside-business-hours replies with optional inactivity filters, delays, and ordered response sequences. Responses can include text, audio, images, video, documents, or polls. Test saved rules without sending a message.
- **Team operation:** an **Aguardando** queue ordered by waiting time with green/yellow/red response deadlines, attendants responsible for conversations (with transfer notes and a **Minhas** filter), bulk actions (close, pending, label, assign, mark read, archive), quick replies with `/` in the editor, and **Equipe e painel** with arrivals per hour, first-response time, the share answered by AI/robots versus people, handoffs and satisfaction. Optional AI triage, queue position notices and a satisfaction poll on closing start disabled. A conversation leaves **Aguardando** when it is answered (also from the other identifier of the same person, phone or `@lid`) or, by default, when it is opened or marked as read in the central; turn this off in the team settings to keep only real replies.
- **Voice flow:** turn on, separately, (1) automatic transcription of received audio, (2) the AI reading those transcriptions as customer messages, and (3) AI replies as text, as voice notes, or in the same format the customer used. Voice replies use an installed Windows voice (local) or OpenAI text-to-speech. **Enviar como áudio** turns the editor text into a voice note manually.
- **AI assistance:** request a draft or opt into automatic answers. Choose classified contacts, all eligible contacts, or genuinely new conversations admitted after activation. Use the catalog, retrieved knowledge, and editable service rules as context.
- **Sales with AI (Vendas com IA):** four switches, all off by default, that only act while automatic AI replies are on. The AI can mark a qualified lead and move it through the CRM, book a meeting in a free slot of the configured agenda (with a reminder sent once before the meeting: 1 day, 2 hours, 1 hour and/or 15 minutes ahead; 1 hour by default), send a static Pix Copia e Cola code, and send a contract file or signing link. The AI only requests an action with a hidden marker; the central checks the slot against the agenda and the Pix amount against a catalog price before sending, and hands the conversation to an operator when a request cannot be honored. Payments are not confirmed automatically: Pix has no bank integration, so an operator checks the receipt. Operators can also send the Pix code or the contract to the open conversation. Trigger audio can be sent as a voice note with "recording audio…" shown for the length of the clip.
- **Knowledge and products:** import supported documents, inspect retrieved passages, manage product and service cards, and review AI-suggested catalog imports before saving.

Disappearing-message timers use native WhatsApp settings through the included connector extension. The interface checks connector capability and reports unavailable or unconfirmed operations; it does not simulate disappearing messages by removing local bubbles.

## Automatic replies and scheduling

Automatic replies start **disabled**. Saving rules, selecting an AI audience, or opening a page does not turn them on. Enable each system's master switch deliberately. The existing keyword automation remains available alongside the richer trigger editor.

Trigger rules are evaluated in list order, and the first matching rule supplies the response sequence. Business hours include selected weekdays and an IANA time zone, with overnight schedules supported. An absence reply is triggered by an incoming message **outside** those hours; it is not a proactive scheduled broadcast. Optional inactivity means elapsed time since the preceding conversation message, not time since opening the interface.

Text responses accept `{name}` or `{nome}` to insert the contact's available display name. If a usable name is unavailable, the Portuguese fallback is “você”; private identifiers are not treated as names.

The suggestion stays in the editor until you send it. While the editor holds it unchanged, the button reads **Nova sugestão**: each click replaces it with a different reply (the AI receives up to five discarded suggestions and more variation), and text you wrote or edited is only replaced after a confirmation. Under **Assistente de IA**, choose **Só rascunho** to keep the AI on without any automatic sending: it prepares a draft for each incoming message, even for contacts marked Automática, and you decide what to send.

**Sugerir com IA** reads up to the latest 14 text messages from both sides of the selected conversation (bounded to 12,000 characters), including conversations where the last message was sent by the operator. The catalog and retrieved knowledge supplement that dialogue. A delayed suggestion is not inserted into a different chat or a draft edited during generation. Manual suggestions remain separate from automatic-reply eligibility.

AI audience options have distinct meanings:

| Audience | Eligibility |
| --- | --- |
| Classified contacts | Follow each contact's explicit draft or automatic classification. |
| All contacts | Include eligible individual contacts, including existing conversations, after opt-in. |
| New conversations | Admit contacts whose first incoming message arrives after activation and has no earlier incoming or outgoing conversation history. Admitted contacts continue to receive help on later messages. Being saved in the address book does not decide eligibility; existing conversations are excluded. |

Explicit **Off**, draft mode, and per-contact automation pauses remain effective. The assistant limits responses per contact, waits at least 20 seconds between answers, and allows at most six responses per hour. Unanswered questions can be handed off to an operator rather than invented. Reply workers coordinate message claims so a trigger, the keyword robot, and the assistant do not all answer the same incoming message. Old messages are not replayed as a catch-up campaign after startup or activation.

Under **Assistente de IA**, choose how the assistant answers. These settings apply to automatic replies and manual suggestions:

| Setting | Options |
| --- | --- |
| Where answers come from | **Base de conhecimento + conversa** (default): recent messages plus knowledge search and the catalog. **Só a conversa**: only recent messages; no knowledge search or catalog is sent to the AI, and anything the conversation does not already say is handed off instead of invented. |
| Recent messages read | 2 to 30, default 14. |
| Tone | **Profissional** (default), or **Natural**: short, warm WhatsApp-style messages without formal phrases such as "Prezado", with at most one emoji. Content limits and the company rules still apply. |

### Many messages at once

Conversations are handled in parallel: up to **4 AI generations** and **6 sends** run at the same time, with at most one task per contact, so one customer's "human" wait and typing indicator no longer hold everyone else. Triggers keep priority over the keyword robot and the assistant: each worker claims messages during its scan, in that order, and only the waiting, generation and sending happen in the background.

An automatic reply must still leave within **15 minutes** of the customer's message. When it cannot (a long AI queue, a slow local model, an AI error, or an audio still waiting for transcription), the conversation becomes **Pendente** with the label **Sem resposta**, and the activity log says why. Nothing is sent late. The **Sem resposta** filter in the conversation list shows these conversations, longest wait first. The label is removed when you (or a later automatic reply) answer the conversation. In draft mode, the AI only logs the problem; you are already answering.

**Synchronization.** The connector's conversation listing scans all stored messages, so the central no longer asks for it on every check. All workers and the browser share one list, refreshed in full every 30 seconds and, in between, only for conversations with recent messages. Checks right before a send query just that conversation. The browser receives only the conversations that changed, and lists above 250 conversations draw only the visible rows. The central also listens to the connector's real-time events over a local WebSocket (`WEBSOCKET_ENABLED` in [`infra/compose.yaml`](../infra/compose.yaml); restart through the launcher once to apply it): each new message starts a cycle immediately, and polling every 15 seconds remains as a fallback (5 seconds without events). The sidebar shows **Tempo real** while events arrive.

<details>
<summary>Previously reported simulation observations</summary>

The following figures are historical development observations. A reproducible fixture command, measurement date and source revision are not recorded alongside them, so they should not be treated as a current benchmark or a production-capacity promise.

In a reported 30-second simulation with 3,000 conversations and the browser open, the connector served 1 full listing instead of 14 (0.8 MB instead of 11.8 MB), and the interface had no blocked frames instead of 1.9 seconds blocked; with 8,000 conversations, 2.3 MB instead of 31.6 MB and no blocking instead of 9.9 seconds.

In a reported simulated burst with the default "parecer humano" settings, 60 simultaneous customers were all answered within 1.5 minutes using a ~4-second cloud model, and within 5.3 minutes using a ~20-second local model; 200 customers within 4.7 minutes with the cloud model. The previous sequential worker answered 49 of 60 (cloud) and 26 of 60 (local), and silently skipped the rest. Real throughput depends on the AI provider, the connector and WhatsApp.

</details>

Scheduled jobs support **text only**. They continue while the browser is closed, but the local services must remain available. A disconnected job can wait up to 15 minutes after its due time; older jobs become missed and require rescheduling. Persisted send reservations reduce duplicate sends. If a process stops during delivery, the result can be **uncertain**: check WhatsApp before creating another send. The application does not promise exactly-once delivery across a remote connector.

## Team operation

Open **Equipe e painel**. Everything that writes to customers starts **off**.

| Tool | What it does |
| --- | --- |
| **Aguardando** | Conversations whose latest message is from the customer, oldest wait first. Each row shows the wait with the deadlines set in the panel (default: attention after 5 minutes, late after 15). A conversation leaves the queue when anyone answers, or when it is closed. Reactions, poll votes and system messages do not open a wait. |
| Attendants | Names for the people sharing this central. Each person picks **Você é** in the sidebar on their browser; **Responsável** in the contact panel assigns a conversation, and a change writes an internal note such as “Transferida de Ana para Bruno por Carla”. **Minhas** lists your open conversations. |
| Bulk actions | The check button above the list selects conversations (up to 200 per action): close, mark pending, add or remove a label, assign, mark as read, archive. |
| Quick replies with `/` | Type `/` at the start of a line in the editor to search the quick replies; Enter or Tab inserts one, and `{nome}` becomes the contact's first name. |
| Dashboard | Today, 7 or 30 days: arrivals (conversations that started waiting), average first-response time and the share within the deadline, answered by AI/robots versus by people, handoffs (AI asked for a person or **Sem resposta**), satisfaction, closed conversations and per-attendant numbers. Arrivals per hour show as a column chart with exact values on hover and an accessible table. People's replies count for the conversation's attendant. |
| AI triage | Classifies who is waiting into the subjects you list and applies the label `Assunto: …`. It sends the customer's latest text messages to the configured AI provider, at most once a day per conversation. |
| Queue notice | After the chosen wait (default 90 seconds), sends “you are number N, estimated time …” once per wait, based on the last 7 days' average response time. It is never sent when the AI will answer by itself, nor to paused or blocked contacts, and it does not count as an answer. |
| Satisfaction poll | When enabled, closing a conversation (manually or in bulk) sends a native WhatsApp poll (Ótimo, Bom, Regular, Ruim). A recorded send within the previous 24 hours prevents another poll for that contact. Votes count toward the dashboard's satisfaction (Ótimo or Bom). |

Numbers start counting from the moment this version runs; conversations that were already waiting appear in the queue without being counted as new arrivals. Daily figures are kept for 90 days with each account's attendance data in the central database (PostgreSQL in production).

## Voice flow

Open **Fluxo de voz (IA)**. Every stage starts **off** and is saved separately:

| Stage | What it does | Where data goes |
| --- | --- | --- |
| 1. Automatic transcription | Incoming audio messages received after activation (and within the last 2 hours) are queued once each, up to five per cycle, using the normal transcription limits. | Local Whisper by default; OpenAI only if selected for this stage. |
| 2. AI reading | Completed transcriptions count as customer speech, marked as `[áudio transcrito]`, for suggestions, drafts and automatic replies. An audio is answered only after its transcription is complete. | The configured assistant provider receives the transcription text, as it does for typed messages. |
| 3. AI reply format | **Texto**, **Áudio** or **Igual ao cliente** (voice note when the customer sent audio, text otherwise). | Windows voice stays local; OpenAI voice receives the reply text. |

Who the AI serves and whether it answers on its own still come from **Assistente de IA**: with the master switch off, the AI only prepares drafts. If voice generation fails before sending, the reply is sent as text and the event is logged in the voice flow activity. Voice replies accept up to 1,500 characters; links are read as "link enviado na conversa" and emojis are not spoken. Text the central sent as audio is kept so the AI can follow the conversation.

## Knowledge retrieval and AI

The knowledge base accepts text-bearing **PDF, DOCX, TXT, Markdown, CSV, and JSON** files up to 10 MB, plus pasted text. Image-only scanned PDFs require OCR outside this application. Documents in [`base-conhecimento/`](../base-conhecimento/) can be synchronized into the knowledge base; [`produtos-iniciais.json`](../produtos-iniciais.json) supplies the initial catalog for a normal installation.

Retrieval splits documents into passages and combines two rankings with Reciprocal Rank Fusion: **BM25** keyword matches after Portuguese-oriented normalization, and **embedding** similarity, which finds passages that share a meaning but no words with the question. Relevance percentages are normalized retrieval scores, not calibrated confidence estimates.

Vectors are generated in the background and saved per document in the central database (PostgreSQL in production; `data/central.sqlite` in tests and the demo), so restarts reuse them and only new or changed documents are processed. Changing the embedding model rebuilds the index.

| Provider | Default embedding model |
| --- | --- |
| OpenAI | `text-embedding-3-small` |
| Google Gemini | `gemini-embedding-001` |
| Ollama | `bge-m3` (install it with `ollama pull bge-m3`) |
| Anthropic | No embedding API: `bge-m3` through local Ollama |
| Compatible endpoint | Set **Modelo de embeddings** in **Assistente de IA** |

Set **Modelo de embeddings** to another model, or to `off` to keep keyword-only retrieval. If the model is missing, a document is still being indexed, or the provider fails, those searches fall back to BM25, the knowledge page shows the reason, and indexing retries after five minutes. A question whose embedding request fails is retried once immediately; if it fails again, that question uses keywords and embedding search resumes after 30 seconds, so one slow request does not disable it for minutes. Without an AI provider, the application can still show the matching source passages.

In **Assistente de IA**, select **Ollama (local)** and click **Ligar IA local** to start the installed runtime in the background and load the chosen model. The status changes to **Pronta para usar** after the model is confirmed in memory. This selects the local provider without changing automatic-reply switches. The button uses loopback only, never downloads missing models automatically, and shows an installation message if Ollama or the model is missing. If the GPU has insufficient memory, select **Usar CPU** and start again. This saves the CPU preference for subsequent Ollama answers; CPU inference may be slower.

When the central depends on the local Ollama server (Ollama chat model, or embeddings through local Ollama, as with Anthropic), it checks `127.0.0.1:11434` every minute. If the server is down, it starts `ollama serve` in the background, at most once every two minutes, without loading or downloading models. While it is down, a banner at the top of the central and the **IA** status in the sidebar say so, because knowledge search falls back to keywords and AI replies stop. When the server answers again, by this restart or any other, the central reports it and resumes embedding search immediately. Remote Ollama addresses and cloud providers are not touched. `GET /api/ai/health` returns this state.

![Local AI startup controls with fictional demo data](screenshots/local-ai.png)

### Answer reliability

Each retrieved passage gets a confidence level. **High** means the passage ranks first in both searches (keywords and embeddings) or, without embeddings, most of the question's words appear in it. **Medium** means a search found it without that agreement. **Low** means a weak keyword match. Choose how much of that reaches the AI in **Base de Conhecimento → Confiabilidade das respostas**. The choice applies to questions on that page, manual suggestions and automatic replies:

| Level | Passages sent to the AI | Behavior |
| --- | --- | --- |
| Rigorosa | Up to 3 (high and medium), only when the first passage is high; otherwise none | Instructs the AI to use explicit context and hand off to an operator when it cannot support an answer. Answers fewer questions. |
| Equilibrada (default) | High and medium, up to 4 | Balances retrieval coverage with the confidence filter. |
| Flexível | All levels, up to 6, with a lower semantic cutoff | Allows greetings and general questions while instructing the AI to ground business facts in the base. |

The answer panel shows the search confidence and the level used. These labels describe retrieval agreement, not a calibrated probability that the answer is correct; prompt instructions do not guarantee factual answers. In the evaluation described in [rag.md](rag.md), the first passage labelled high was the right one in 18 of 21 questions.

Uploading or pasting content that is already in the base under another name is refused, because the copy would take context slots from other documents.

### Output guard

Small models sometimes ignore the instruction to use only the context. Before an AI answer is shown, drafted or sent, the central checks it ([`lib/answer-guard.cjs`](../lib/answer-guard.cjs)): every price, deadline, opening hour, percentage, instalment, phone number, document number and street address in the answer must appear in what was sent to the AI (catalog, retrieved passages, conversation and rules), and the answer must not copy the internal rules or prompt markers. An answer that fails is withheld and handled as a request for an operator; the assistant activity log records why. The guard works on these patterns only: it cannot detect an invented statement that carries no such data, such as a wrong visa requirement.

[`rag.md`](rag.md) describes the retrieval pipeline end to end, the evaluation of 11 November 2026 with its measured results and limits, and how to repeat it.

### Robot suggestions from your business

In **Automações**, **Gerar sugestões com IA** reads the knowledge base and catalog and proposes frequent customer questions with keywords and short answers. Each suggestion shows the passage that supports its answer, or a warning when none was found, and flags keywords that an existing rule already uses. **Adicionar como regra** adds it to the rule list **switched off**; nothing is saved or sent until you review it, mark **Regra ativa** and click **Salvar regras**. With local AI on the CPU, generation can take a few minutes.

### Set up the knowledge base for any business

```powershell
npm run rag:configurar
```

The wizard asks for the business name and type (restaurant, shop, clinic, salon, repair shop, gym, school, services or other), then opening hours, address, payment, products and prices, policies and type-specific topics. It writes `base-conhecimento/00-sobre-o-negocio.md`, creates customer-style test questions in `base-conhecimento/testes/perguntas.txt` (the `testes` folder is not imported into the base), checks the embedding model and offers to download a missing local model with `ollama pull`, then synchronizes the folder and runs retrieval checks. When the app is open it works through the local API; when it is closed it prepares the data folder directly. These commands use the installation's knowledge and data folders, not the isolated demo. `npm run rag:configurar -- --respostas respostas.json` runs without prompts and replaces an existing business-profile file.

```powershell
npm run rag:testar
npm run rag:testar -- --pergunta "Vocês entregam no meu bairro?" --confiabilidade strict
```

`rag:testar` prints, for each question, the confidence, the document and the start of the passage found, plus a summary. Questions with no passage identify topics or wording to investigate. This checks retrieval, not the factual accuracy of generated answers. Both commands can refresh the embedding index and use the configured provider even while the app is closed; see [`scripts/rag-lib.cjs`](../scripts/rag-lib.cjs).

The **Assistente de IA** page offers OpenAI, Anthropic (Claude), Google Gemini, DeepSeek, Groq, Mistral AI, xAI (Grok), OpenRouter, Together AI, Perplexity, Ollama, and custom OpenAI-compatible endpoints. Choose a provider, paste its key, and click **Carregar modelos do provedor** to retrieve the conversation models available to that account (or installed in Ollama). This explicit catalog query uses the pasted or saved key without saving a new key or changing the active assistant. Initial suggestions are not a guarantee of account access. Providers without a model-list endpoint can use the suggestions or **Informar outro modelo…** for an exact model identifier, including private models. Click **Salvar** to persist the configuration and encrypt the key; a blank key preserves the key already saved for that provider. Changing providers clears pasted credentials and the previous API address from the form.

Model availability and credentials depend on the chosen provider. Questions, selected document passages, catalog context, and relevant conversation content may be sent to that configured endpoint when an AI feature runs. Transcription sends audio only when its cloud option is explicitly selected. With a local Ollama endpoint and local Whisper, those AI processing steps can remain on the machine; the WhatsApp connection still uses the network.

## Current limits

- Individual conversations support sending and customer-service tools. Open a group from the inbox's Groups filter or a WhatsApp custom list to see its synced history and send text manually.
- The central does not support bulk campaigns, group management, calls, status/stories, billing, or multi-user permissions.
- Accounts are separate workspaces: forwarding and search stay inside the account in use, and there is no combined inbox. Up to 10 accounts.
- Attendants are names for people sharing this central on this computer; there is no per-person login, and the central is still reachable only through loopback. Using it from several computers needs accounts, HTTPS and a deployment design that this version does not include.
- Evolution 2.3.7 does not keep a chat's archive state, so the bundled connector extension records what WhatsApp reports (including chats archived on the phone and during the initial sync) and the central shows them under **Arquivadas**; the most recent change, from the phone or from the central, wins. Restart through the launcher once so the connector image is rebuilt with it. Chats archived before that rebuild are read once, automatically, from a read-only copy of WhatsApp's own archive state (it never changes the session's sync state); **Arquivadas → Buscar no WhatsApp** reads it again on demand. When WhatsApp's "Keep chats archived" is off, a chat with a message newer than its archive leaves **Arquivadas**, as on the phone. Block, pin and mute state are not read back from the phone: blocking from the central is native, pinning and muting are local to the central. Desktop notifications depend on browser permission and stop when the central is closed.
- Real-time events depend on the connector's WebSocket being enabled and reachable; when it is not, the central keeps working with periodic polling. Conversations whose latest change is not a new message (for example, a read on the phone) refresh with the full listing, at most 30 seconds later.
- Quoting and reacting require the original message to be in the connector's history. Edits follow WhatsApp's 15-minute limit; the connector can still reject an edit.
- History is limited to what the linked device and connector synchronize. Private `@lid` identifiers may lack a public phone number or address-book name; the application does not guess a mapping.
- Media and forwarding are limited to supported types and 10 MB. Forwarding recreates content as a new message; Evolution 2.3.7 does not provide the native forwarded badge through this workflow.
- Scheduling is local and text-only. Sleep, network outages, WhatsApp disconnection, or stopped services affect delivery.
- Native delete, poll, sticker, profile, and disappearing-message operations depend on WhatsApp and connector support. Unsupported or unconfirmed operations return an error instead of fabricated success.
- PostgreSQL holds durable central state; reply workers still assume a single application server process. Duplicate-reply protection relies on that.
- AI answers and imported catalog suggestions require review appropriate to the task. In the evaluation described in [`rag.md`](rag.md), the local model invented business facts and added unsupported statements; the output guard withholds invented prices, deadlines, hours and addresses, not every unsupported sentence. Hybrid retrieval can still miss relevant information; when embeddings are unavailable or disabled, keyword-only fallback is more sensitive to wording.
- AI credentials are bound to the Windows user and machine. Re-enter keys after moving to another account or computer; a database copy alone cannot restore access.
