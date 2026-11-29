# Upsell + AI Story Generator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a post-purchase upsell page (R$19,90), Firebase Auth magic-link access, and an AI story/narration/Three.js-prompt generator powered by OpenAI Responses API with Structured Outputs, all integrated into the existing Vercel + PIX checkout project.

**Architecture:** Vercel serverless functions handle all sensitive operations (payment, auth, AI generation). Firebase Admin SDK on the backend validates ID tokens and manages Firestore state. Frontend HTML pages use Firebase client SDK for auth only; every data mutation goes through Vercel API routes.

**Tech Stack:** Node.js ES modules (existing), `firebase-admin` ^12, `openai` ^4, `nodemailer` (existing), Firestore, Firebase Auth email-link, OpenAI Responses API + Structured Outputs, Mercado Pago PIX.

**Spec:** `docs/superpowers/specs/2026-11-29-upsell-ai-generator-design.md`

## Global Constraints

- All API routes: ES modules (`import`/`export default`), identical to existing `api/pix/*.js` pattern
- Never read payment email from URL params — always from Firestore payment doc
- Never expose `OPENAI_API_KEY`, `FIREBASE_PRIVATE_KEY`, or `MERCADO_PAGO_ACCESS_TOKEN` to frontend
- Firestore rules: users cannot write `credits`, `has_generator`, `has_course`, `is_admin`, `credits_reserved`, `daily_tokens_used`
- Admin routes require `users/{uid}.is_admin === true` verified server-side
- All new PIX payments persisted in Firestore `payments` collection
- `server.py` unchanged (local dev; Firebase Admin not available there)
- Default OpenAI model: `gpt-4o-mini` (configurable via `admin_config`)
- Initial credits on upsell purchase: 50; cost per episode generation: 5 (configurable)
- Input story idea: max 2000 chars validated server-side
- Magic link `continueUrl`: `https://lucasvideos.vercel.app/generator.html`

## Review Focus

1. **Duplicate webhook delivery** — MP sends the same webhook event multiple times; Firestore `payments/{id}.processed = true` must prevent double credit grants. Test: send same payment_id twice to `api/upsell/webhook`; second call must return 200 without granting credits again.
2. **Concurrent generation requests** — two simultaneous requests from same uid could both pass the credits check before either decrements. Test: Firestore transaction must atomically read-then-decrement; simulate by calling `api/generate/story` twice with the same uid before either completes.
3. **Credit reservation leak** — if generation call times out, `credits_reserved` stays set and blocks future generations. Test: set `reserved_until` to past timestamp; next generation request must clear reservation before proceeding.
4. **Admin route bypass** — non-admin user calling `api/admin/config` must get 403. Test: call with valid non-admin ID token.
5. **Magic link on different device** — user opens link on phone but bought on desktop; email not in localStorage. `generator.html` must render an email-input form before calling `signInWithEmailLink`. Test: visit magic link URL with no localStorage email set.

---

## File Map

### New files
```
api/lib/firebase-admin.js          — Firebase Admin singleton (auth + db)
api/lib/auth-middleware.js         — verifyAuth(), verifyAdmin()
api/lib/openai-client.js           — OpenAI singleton + episode JSON schema
api/lib/admin-config.js            — getAdminConfig() with defaults
api/upsell/create.js               — POST: create upsell PIX payment
api/upsell/status.js               — GET: poll upsell payment status
api/upsell/webhook.js              — POST: MP webhook for upsell
api/auth/send-link.js              — POST: generate + email magic link (new purchase)
api/auth/resend-link.js            — POST: resend magic link (existing user)
api/generate/story.js              — POST: generate episode via OpenAI
api/projects/index.js              — GET/POST: list and create projects
api/projects/[id]/index.js         — GET/PUT/DELETE: single project
api/projects/[id]/episodes.js      — GET/POST: list and add episodes
api/admin/dashboard.js             — GET: metrics (admin only)
api/admin/config.js                — GET/POST: admin_config (admin only)
api/admin/kill-switch.js           — POST: toggle generation_kill_switch
api/admin/grant-credits.js         — POST: grant credits to user
upsell.html                        — post-purchase upsell offer page
generator.html                     — generator dashboard SPA
access.html                        — magic link recovery page
thanks.html                        — course access confirmation (no upsell)
admin.html                         — admin panel
firestore.rules                    — Firestore security rules
.env.example                       — documented env vars
```

### Modified files
```
index.html                         — add redirect to upsell.html after course payment approved
package.json                       — add firebase-admin, openai deps
```

---

### Task 1: Dependencies + Firebase Admin lib

**Files:**
- Modify: `package.json`
- Create: `api/lib/firebase-admin.js`

**Interfaces:**
- Produces: `getFirebaseAdmin() → { auth: admin.auth.Auth, db: admin.firestore.Firestore }`

- [ ] Add to `package.json` dependencies: `"firebase-admin": "^12.0.0"`, `"openai": "^4.0.0"`

- [ ] Create `api/lib/firebase-admin.js`:
  - Import `firebase-admin/app`, `firebase-admin/auth`, `firebase-admin/firestore`
  - If no app initialized: `initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) })` using `process.env.FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n')`
  - Export `getFirebaseAdmin()` returning `{ auth: getAuth(), db: getFirestore() }`
  - Guard against double-init with `getApps().length` check

- [ ] Verify: `node -e "import('./api/lib/firebase-admin.js').then(m => console.log(typeof m.getFirebaseAdmin))"` → `function`

- [ ] Commit: `feat: add firebase-admin and openai deps, firebase-admin singleton`

---

### Task 2: Auth middleware + admin config

**Files:**
- Create: `api/lib/auth-middleware.js`
- Create: `api/lib/admin-config.js`

**Interfaces:**
- Consumes: `getFirebaseAdmin()` from Task 1
- Produces:
  - `verifyAuth(req) → Promise<{ uid, email, hasGenerator, credits }>`  — throws `{status:401}` or `{status:403}`
  - `verifyAdmin(req) → Promise<{ uid }>` — throws `{status:403}` if not admin
  - `getAdminConfig(db) → Promise<AdminConfig>` — returns merged doc + defaults

- [ ] `verifyAuth(req)`:
  - Extract `Authorization: Bearer <token>` header; missing → throw `{ status: 401, message: 'Unauthorized' }`
  - `admin.auth().verifyIdToken(token)` → `decodedToken`
  - Read `db.collection('users').doc(uid).get()` → userDoc
  - If `!userDoc.exists` → throw `{ status: 403, message: 'No access' }`
  - Return `{ uid, email: decodedToken.email, hasGenerator: userDoc.data().has_generator, credits: userDoc.data().credits }`

- [ ] `verifyAdmin(req)`:
  - Call `verifyAuth(req)` → `{ uid }`
  - Read user doc; if `!data.is_admin` → throw `{ status: 403, message: 'Admin only' }`
  - Return `{ uid }`

- [ ] `getAdminConfig(db)`:
  - Read `db.collection('admin_config').doc('settings').get()`
  - Merge with hardcoded defaults: `{ upsell_price: 19.90, upsell_enabled: true, initial_credits: 50, generation_credits_cost: 5, generation_kill_switch: false, max_tokens_per_generation: 4000, max_daily_tokens_per_user: 20000, daily_usd_limit: 10, monthly_usd_limit: 100, openai_model: 'gpt-4o-mini', system_prompt_base: '' }`

- [ ] Commit: `feat: auth middleware and admin config helper`

---

### Task 3: OpenAI client + episode JSON schema

**Files:**
- Create: `api/lib/openai-client.js`

**Interfaces:**
- Produces:
  - `getOpenAI() → OpenAI` — singleton
  - `EPISODE_SCHEMA` — JSON Schema object for Structured Outputs
  - `buildGenerationPrompt({ idea, characters, world, style, durationSeconds, episodeCount, currentEpisode, previousSummary, productPlug, cta }) → string`

- [ ] `getOpenAI()`: `new OpenAI({ apiKey: process.env.OPENAI_API_KEY })`, cached in module-level variable

- [ ] `EPISODE_SCHEMA`: strict JSON Schema with `additionalProperties: false` and all fields in `required`:
  ```json
  {
    "type": "object",
    "properties": {
      "episode_title": { "type": "string" },
      "narration": { "type": "string" },
      "animation_prompt": { "type": "string" },
      "social_caption": { "type": "string" },
      "thumbnail_prompt": { "type": "string" },
      "cta_suggestion": { "type": "string" },
      "summary": { "type": "string" },
      "characters": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "name": { "type": "string" },
            "description": { "type": "string" },
            "appearance": { "type": "string" },
            "voice_style": { "type": "string" }
          },
          "required": ["name", "description", "appearance", "voice_style"],
          "additionalProperties": false
        }
      },
      "world": {
        "type": "object",
        "properties": {
          "setting": { "type": "string" },
          "visual_style": { "type": "string" },
          "palette": { "type": "string" },
          "recurring_locations": { "type": "string" }
        },
        "required": ["setting", "visual_style", "palette", "recurring_locations"],
        "additionalProperties": false
      }
    },
    "required": ["episode_title","narration","animation_prompt","social_caption","thumbnail_prompt","cta_suggestion","summary","characters","world"],
    "additionalProperties": false
  }
  ```

- [ ] `buildGenerationPrompt(params)`: constructs the system + user prompt string incorporating project context, episode number, previous summary, style, duration, product plug, CTA. Narration must NOT contain animation instructions. Animation prompt must reference narration timing. Prompt must specify `1080×1920` vertical format.

- [ ] Commit: `feat: openai client singleton and episode json schema`

---

### Task 4: Upsell PIX flow (create + status + webhook)

**Files:**
- Create: `api/upsell/create.js`
- Create: `api/upsell/status.js`
- Create: `api/upsell/webhook.js`

**Interfaces:**
- Consumes: `getFirebaseAdmin()`, `getAdminConfig(db)`, `verifyAuth(req)` (status only), nodemailer pattern from existing `api/pix/webhook.js`
- POST `/api/upsell/create` body: `{ payment_id: string }` (course payment_id — backend fetches email from Firestore)
- GET `/api/upsell/status?id=<upsell_payment_id>` headers: `Authorization: Bearer <token>`
- POST `/api/upsell/webhook` — MP webhook

- [ ] `api/upsell/create.js`:
  - Validate `payment_id` present in body
  - Read `db.collection('payments').doc(payment_id).get()` → verify `type === 'course'` and `status === 'approved'`; extract `buyer_email`, `buyer_name` from Firestore (never from request body/URL)
  - Read `getAdminConfig(db)` → `upsell_price`, `upsell_enabled`; if `!upsell_enabled` → 503
  - Call MP API to create PIX with `transaction_amount: upsell_price`, `description: 'Gerador de Histórias IA'`, `metadata.buyer_email: buyer_email`, `metadata.buyer_name: buyer_name`, `metadata.course_payment_id: payment_id`
  - Write to Firestore: `db.collection('payments').doc(mp_payment_id).create({ type: 'upsell', status: 'pending', amount: upsell_price, buyer_email, buyer_name, course_payment_id: payment_id, processed: false, uid: null, created_at: FieldValue.serverTimestamp() })` — `create()` throws if doc already exists (idempotence)
  - Return `{ payment_id, qr_code, qr_code_base64, amount }`

- [ ] `api/upsell/status.js`:
  - Require `Authorization` header → `verifyAuth(req)` (uid available but not enforced — polling pre-auth)
  - Actually: status endpoint is called before user is authenticated. Skip auth here; just poll by payment_id.
  - Query MP API for `payment_id`; if `approved` and payment doc `processed === false`:
    - Run Firestore transaction: set `payments/{id}.processed = true`, `payments/{id}.status = 'approved'`
    - Upsert `users/{uid_or_email_hash}.{ email: buyer_email, name: buyer_name, has_generator: true, credits: initial_credits, created_at, has_course: false }` — look up uid by email via `admin.auth().getUserByEmail(email)` if exists, else create with `admin.auth().createUser({ email })`
    - Write `credits_ledger` entry: `{ uid, delta: initial_credits, balance_after: initial_credits, reason: 'purchase', ref_id: payment_id }`
    - Call `api/auth/send-link.js` logic (or inline): generate magic link, send email
  - Return `{ status, email_sent: bool }`

- [ ] `api/upsell/webhook.js`:
  - Same idempotence pattern as `api/pix/webhook.js`
  - Read payment_id from webhook body; fetch from MP API; if `approved` check `payments/{id}.processed`; if false, run same grant-access logic as `status.js`
  - Always return 200

- [ ] Verify: `api/upsell/create.js` returns 503 when `upsell_enabled: false` in Firestore

- [ ] Commit: `feat: upsell PIX create/status/webhook with Firestore persistence`

---

### Task 5: Magic link auth endpoints

**Files:**
- Create: `api/auth/send-link.js`
- Create: `api/auth/resend-link.js`

**Interfaces:**
- Consumes: `getFirebaseAdmin()`, nodemailer config from `getConfig()` pattern
- `api/auth/send-link.js` POST body: `{ uid, email, name }` — called internally by Task 4 (not public endpoint; protected by no-external-call design OR by checking `x-internal-secret` header)
- `api/auth/resend-link.js` POST body: `{ email }` — public; verifies user exists and `has_generator === true`

- [ ] `sendMagicLink(email, name)` function (shared helper):
  - `admin.auth().generateSignInWithEmailLink(email, { url: process.env.SITE_URL + '/generator.html', handleCodeInApp: true })` → link
  - Send via nodemailer with same SMTP config as existing; subject: `"Seu acesso ao Gerador de Histórias IA"`; body includes link prominently

- [ ] `api/auth/send-link.js`: exports handler, calls `sendMagicLink(email, name)`, returns `{ sent: true }`

- [ ] `api/auth/resend-link.js`:
  - Read `email` from body
  - `admin.auth().getUserByEmail(email)` → if throws → 404 `{ error: 'E-mail não encontrado' }`
  - Read `users/{uid}` → if `!has_generator` → 403 `{ error: 'Sem acesso ao gerador' }`
  - Call `sendMagicLink(email, name)`
  - Return `{ sent: true }`

- [ ] Commit: `feat: magic link send and resend endpoints`

---

### Task 6: Story generation endpoint

**Files:**
- Create: `api/generate/story.js`

**Interfaces:**
- Consumes: `verifyAuth()`, `getAdminConfig()`, `getFirebaseAdmin()`, `getOpenAI()`, `EPISODE_SCHEMA`, `buildGenerationPrompt()`
- POST body: `{ idempotency_key: string (UUID), project_id: string, episode_number: int, idea: string (max 2000), style?: string, duration_seconds?: int, episode_count?: int, product_plug?: string, cta?: string }`
- Returns: `{ episode_title, narration, animation_prompt, social_caption, thumbnail_prompt, cta_suggestion, summary, characters, world, credits_remaining, generation_id }`

- [ ] Request validation:
  - `verifyAuth(req)` → `{ uid, hasGenerator, credits }`
  - If `!hasGenerator` → 403
  - If `idea.length > 2000` → 400
  - `idempotency_key` required; check `generations/{idempotency_key}` exists → if `status === 'success'` return cached result; if `status === 'pending'` return 409

- [ ] Kill-switch + global limit check (before reserving credits):
  - `getAdminConfig(db)` → if `generation_kill_switch` → 503
  - Read `admin_config/global_usage`; if `daily_usd_used >= daily_usd_limit` → 429

- [ ] Credit reservation via Firestore transaction:
  ```
  runTransaction:
    read users/{uid}
    if reserved_until > now → 409 (generation in progress)
    if credits < config.generation_credits_cost → 402
    update: credits -= cost, credits_reserved += cost, reserved_until = now + 5min
  ```

- [ ] Create pending generation doc: `generations/{idempotency_key}.create({ uid, project_id, episode_number, status: 'pending', created_at })`

- [ ] Load project context: read `projects/{project_id}` (verify `uid` matches), load last 3 episode summaries from `episodes` collection ordered by `number DESC`

- [ ] Call OpenAI Responses API:
  ```js
  const response = await openai.responses.create({
    model: config.openai_model,
    input: [{ role: 'user', content: buildGenerationPrompt(params) }],
    text: { format: { type: 'json_schema', name: 'episode', schema: EPISODE_SCHEMA, strict: true } },
    max_output_tokens: config.max_tokens_per_generation
  });
  const result = JSON.parse(response.output_text);
  ```

- [ ] On success — Firestore transaction:
  - Decrement `credits_reserved` and confirm deduction; clear `reserved_until`
  - Update `generations/{idempotency_key}`: status=success, input_tokens, output_tokens, cost_usd_estimated
  - Write `episodes/{auto_id}`: all result fields + project_id, uid, generation_id
  - Update `projects/{project_id}`: episode_count++, characters, world (from result)
  - Append `credits_ledger` entry: delta = -cost
  - Increment `admin_config/global_usage.daily_usd_used` and `monthly_usd_used` by cost estimate

- [ ] On failure — restore credits:
  - Transaction: `credits += cost, credits_reserved -= cost`, clear `reserved_until`
  - Update `generations/{idempotency_key}`: status=failed

- [ ] Commit: `feat: story generation endpoint with credit transactions and OpenAI Responses API`

---

### Task 7: Projects CRUD API

**Files:**
- Create: `api/projects/index.js`
- Create: `api/projects/[id]/index.js`
- Create: `api/projects/[id]/episodes.js`

**Interfaces:**
- Consumes: `verifyAuth()`, `getFirebaseAdmin()`
- All routes: `Authorization: Bearer <token>` required

- [ ] `api/projects/index.js`:
  - GET: query `projects` where `uid == auth.uid`, ordered by `updated_at DESC`, limit 50 → return array
  - POST body `{ title, style?, characters?, world? }`: `db.collection('projects').add({ uid, title, style: style||'emocionante', characters: characters||[], world: world||{}, episode_count: 0, created_at: now, updated_at: now })` → return `{ id, ...data }`

- [ ] `api/projects/[id]/index.js`:
  - GET: read doc, verify `uid` matches, return data
  - PUT body partial: update allowed fields (`title`, `style`, `characters`, `world`); set `updated_at`; never allow uid/episode_count override
  - DELETE: soft-delete or hard-delete with batch delete of child episodes (batch max 500); return 204

- [ ] `api/projects/[id]/episodes.js`:
  - GET: query `episodes` where `project_id == id AND uid == auth.uid`, ordered by `number ASC` → return array
  - POST body `{ narration, animation_prompt, ... }` (manual add without generation): write episode doc, increment project episode_count

- [ ] Commit: `feat: projects and episodes CRUD API`

---

### Task 8: Admin API

**Files:**
- Create: `api/admin/dashboard.js`
- Create: `api/admin/config.js`
- Create: `api/admin/kill-switch.js`
- Create: `api/admin/grant-credits.js`

**Interfaces:**
- All routes: `verifyAdmin(req)` required

- [ ] `api/admin/dashboard.js` GET:
  - Read `funnel_events` counts grouped by type (upsell_view, upsell_accept, upsell_reject)
  - Count `users` with `has_generator === true`
  - Sum `generations` by status
  - Read `admin_config/global_usage`
  - Return `{ upsell_views, upsell_accepts, upsell_rejects, conversion_rate, generator_users, total_generations, total_usd_used_today, total_usd_used_month }`

- [ ] `api/admin/config.js`:
  - GET: return current `admin_config/settings` merged with defaults
  - POST body: partial update of allowed fields; `db.collection('admin_config').doc('settings').set(body, { merge: true })`

- [ ] `api/admin/kill-switch.js` POST body `{ enabled: bool }`:
  - `db.collection('admin_config').doc('settings').set({ generation_kill_switch: enabled }, { merge: true })`
  - Return `{ kill_switch: enabled }`

- [ ] `api/admin/grant-credits.js` POST body `{ email, credits, reason }`:
  - `admin.auth().getUserByEmail(email)` → uid
  - Transaction: increment `users/{uid}.credits`, write `credits_ledger` entry

- [ ] Commit: `feat: admin API endpoints`

---

### Task 9: Firestore security rules + .env.example

**Files:**
- Create: `firestore.rules`
- Create: `.env.example`

- [ ] `firestore.rules`:
  ```
  rules_version = '2';
  service cloud.firestore {
    match /databases/{database}/documents {

      match /users/{uid} {
        allow read: if request.auth != null && request.auth.uid == uid;
        // Write allowed only for fields that don't include sensitive ones
        allow update: if request.auth != null && request.auth.uid == uid
          && !('credits' in request.resource.data)
          && !('has_generator' in request.resource.data)
          && !('has_course' in request.resource.data)
          && !('is_admin' in request.resource.data)
          && !('credits_reserved' in request.resource.data)
          && !('daily_tokens_used' in request.resource.data);
        allow create: if false; // only backend creates user docs
      }

      match /projects/{id} {
        allow read, write: if request.auth != null
          && request.auth.uid == resource.data.uid;
        allow create: if request.auth != null
          && request.auth.uid == request.resource.data.uid;
      }

      match /episodes/{id} {
        allow read: if request.auth != null
          && request.auth.uid == resource.data.uid;
        allow create: if false; // backend only
        allow update, delete: if false;
      }

      match /generations/{id} {
        allow read: if request.auth != null
          && request.auth.uid == resource.data.uid;
        allow write: if false;
      }

      match /credits_ledger/{id} {
        allow read: if request.auth != null
          && request.auth.uid == resource.data.uid;
        allow write: if false;
      }

      match /payments/{id} {
        allow read, write: if false;
      }

      match /admin_config/{id} {
        allow read, write: if false;
      }

      match /funnel_events/{id} {
        allow create: if request.auth != null;
        allow read, update, delete: if false;
      }
    }
  }
  ```

- [ ] `.env.example` with all variables from spec + comments:
  ```env
  # Mercado Pago
  MERCADO_PAGO_ACCESS_TOKEN=

  # OpenAI
  OPENAI_API_KEY=
  OPENAI_MODEL=gpt-4o-mini

  # Firebase Admin SDK (from Service Account JSON)
  FIREBASE_PROJECT_ID=personal-859c7
  FIREBASE_CLIENT_EMAIL=
  FIREBASE_PRIVATE_KEY=

  # SMTP
  SMTP_HOST=smtp.gmail.com
  SMTP_PORT=465
  SMTP_USER=
  SMTP_PASS=

  # URLs
  TUTORIAL_URL=
  PDF_URL=
  SITE_URL=https://lucasvideos.vercel.app

  # Admin user (set has_generator + is_admin on first deploy)
  ADMIN_EMAIL=
  ```

- [ ] Commit: `feat: firestore security rules and env example`

---

### Task 10: index.html — post-payment upsell redirect

**Files:**
- Modify: `index.html`

- [ ] Find the section in `index.html` where `status === 'approved'` triggers the success state (currently shows tutorial links or triggers email)

- [ ] After the existing success handling (email trigger, show tutorial links), add:
  ```js
  // Redirect to upsell after 2s delay (allow success message to show)
  if (window._upsellEnabled !== false) {
    setTimeout(() => {
      const enc = encodeURIComponent(email);
      window.location.href = `/upsell.html?pid=${paymentId}&e=${enc}`;
    }, 2000);
  }
  ```
  Store `paymentId` and `email` in already-existing JS scope variables.

- [ ] `window._upsellEnabled` defaults to `true`; set to `false` only if `api/config` returns `upsell_enabled: false`

- [ ] Update `api/config.js` to also return `upsell_enabled` from `admin_config` (read Firestore if admin SDK available; otherwise return `true` as default). Since `api/config.js` runs on Vercel, it has Firebase Admin.

- [ ] Commit: `feat: redirect to upsell page after course payment approved`

---

### Task 11: upsell.html + thanks.html

**Files:**
- Create: `upsell.html`
- Create: `thanks.html`

**Interfaces:**
- `upsell.html` reads `?pid=<course_payment_id>` only to pass to `api/upsell/create`; never trusts `?e=` for email (backend fetches email from Firestore by payment_id)
- `upsell.html` polls `api/upsell/status?id=<upsell_payment_id>` until approved or timeout
- On approval: show "Link enviado! Verifique seu e-mail."
- On reject: `window.location.href = '/thanks.html?pid=' + coursePid`

- [ ] `upsell.html` structure (matches existing visual identity: `--bg: #FFF7F2`, `--cta: #FF5D8F`, `--teal: #20A5A0`, Lilita One + Figtree fonts, border `3px solid var(--ink)`, box-shadow `4px 4px 0 var(--ink)`):
  - Sticky urgency banner
  - Headline from spec verbatim
  - Demo visual (before/after text mockup in a styled card)
  - 6 benefit bullets with icons
  - Price display: ~~R$49,90~~ **R$19,90**
  - Primary CTA button
  - Secondary "No thanks" text link
  - PIX modal (same pattern as index.html: show QR code, copy key button)
  - Funnel event: on page load POST `/api/funnel-event` or write to Firestore via Firebase client SDK; on click CTA → `upsell_accept`; on "no thanks" → `upsell_reject`

- [ ] `thanks.html`: minimal, same identity; shows "Acesso ao curso confirmado!" + tutorial_url and pdf_url links; fetches them from `/api/pix/status?id=<pid>`

- [ ] Commit: `feat: upsell and thanks pages`

---

### Task 12: access.html — magic link recovery

**Files:**
- Create: `access.html`

- [ ] Simple form: email input + submit button; POST to `/api/auth/resend-link`
- [ ] On success: show "Link enviado para seu e-mail"
- [ ] On 404: show "E-mail não encontrado. Certifique-se de usar o e-mail da compra."
- [ ] On 403: show "Este e-mail não possui acesso ao Gerador."
- [ ] Same visual identity

- [ ] Commit: `feat: access recovery page`

---

### Task 13: generator.html — full dashboard

**Files:**
- Create: `generator.html`

**Interfaces:**
- Loads Firebase client SDK (`firebase/app`, `firebase/auth`) from CDN (compat or modular)
- On load: check `isSignInWithEmailLink(location.href)` → complete sign-in → store idToken
- All fetch calls: `Authorization: Bearer ${idToken}` header; refresh token before expiry via `user.getIdToken(true)`
- Tabs: Narração | Prompt Animação | Personagens | Cenas | Publicação

- [ ] Auth flow:
  ```js
  import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.x/firebase-app.js';
  import { getAuth, isSignInWithEmailLink, signInWithEmailLink, onAuthStateChanged } from '...firebase-auth.js';
  const app = initializeApp({ apiKey, authDomain, projectId, ... }); // values from spec
  const auth = getAuth(app);
  if (isSignInWithEmailLink(auth, location.href)) {
    let email = localStorage.getItem('emailForSignIn');
    if (!email) { /* show input */ }
    await signInWithEmailLink(auth, email, location.href);
    localStorage.removeItem('emailForSignIn');
    history.replaceState({}, '', '/generator.html');
  }
  onAuthStateChanged(auth, user => { if (!user) window.location.href = '/access.html'; });
  ```

- [ ] Generation form with all fields from spec (idea required, rest optional); submits to `/api/generate/story`; shows loading state; populates tabs on success

- [ ] Projects sidebar: list from `GET /api/projects`; create new project; select active project

- [ ] Each result tab has individual copy button

- [ ] Credit balance displayed; refreshed after each generation

- [ ] Generation history: list from `GET /api/projects/{id}/episodes`; click to reload into tabs

- [ ] Delete project button (with confirmation)

- [ ] Regenerate / continue story button (auto-fills form with project context)

- [ ] Export to TXT: concatenates all tab content, triggers download

- [ ] Commit: `feat: generator dashboard full SPA`

---

### Task 14: admin.html

**Files:**
- Create: `admin.html`

**Interfaces:**
- Requires Firebase Auth same as generator.html; calls `verifyAdmin` route on load
- Sections: Configurações | Usuários | Gerações | Métricas | Créditos

- [ ] On load: `GET /api/admin/config` → populate form; if 403 show "Acesso negado"
- [ ] Config form: upsell_price, initial_credits, generation_credits_cost, openai_model, max_tokens, kill_switch toggle, daily/monthly USD limits
- [ ] Kill-switch toggle: prominent red button; POST `/api/admin/kill-switch`
- [ ] Metrics section: `GET /api/admin/dashboard` → upsell views, accepts, rejects, conversion rate, total cost
- [ ] Grant credits form: email + amount + reason → POST `/api/admin/grant-credits`

- [ ] Commit: `feat: admin panel`

---

### Task 15: Final audit + wiring

- [ ] Add `api/pix/create.js` to persist course payments to Firestore:
  - After successful MP payment creation: `db.collection('payments').doc(payment_id).create({ type: 'course', status: 'pending', amount: price, buyer_email: email, buyer_name: name, processed: false, uid: null, created_at: now })`
  - On status check in `api/pix/status.js`: update `payments/{id}.status = 'approved'` when approved

- [ ] Add `api/config.js` Firebase Admin call: read `admin_config/settings.upsell_enabled`; return in response

- [ ] Run through full purchase → upsell → generation flow mentally; identify any missing wiring

- [ ] Add `api/funnel-event.js` POST: write to `funnel_events` collection (auth optional — anyone can write, rate-limit by IP not needed at this scale)

- [ ] Security audit checklist:
  - [ ] No API keys in any HTML file
  - [ ] All admin routes return 403 with non-admin token
  - [ ] Firestore rules block user from writing credits
  - [ ] `api/upsell/create.js` fetches email from Firestore, not from request
  - [ ] Generation idempotency key prevents double-spend

- [ ] `npm install` (or `npm ci`) to install new deps

- [ ] Commit: `feat: wire course payments to firestore, final audit`
