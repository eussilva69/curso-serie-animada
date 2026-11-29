# Upsell + AI Story Generator — Design Doc
_2026-11-29_

## Intent

Add a post-purchase upsell (R$19,90, preço configurável) para um Gerador de Histórias/Narrações/Prompts com IA ao checkout PIX existente. O gerador usa OpenAI Responses API exclusivamente pelo backend, com Structured Outputs (JSON Schema). Firebase Auth (magic link) controla acesso; Firestore armazena todo estado persistente. Nenhum JSON file ou SQLite em produção.

## Goals

- Fluxo de compra do curso inalterado
- Upsell exibido imediatamente após pagamento do curso aprovado
- Acesso ao gerador liberado somente após pagamento do upsell confirmado pelo backend
- Créditos com transações atômicas no Firestore protegem orçamento de API
- Painel admin: preço, créditos, kill-switch, métricas de conversão
- Magic link de recuperação de acesso para clientes existentes

## Non-goals

- Cron jobs ou geração automática em background
- Autenticação por senha
- App mobile
- Migração dos pagamentos JSON existentes para Firestore (mantidos como estão)

## Anti-goals

- Quebrar acesso ao curso para compradores anteriores
- Expor chave Claude no frontend
- Depender do filesystem efêmero da Vercel para dados persistentes

## Approach

Firebase Auth email link (passwordless) + Firestore + Firebase Admin SDK no backend Vercel.

**Alternativas descartadas:**
- Token em JSON: sem persistência garantida na Vercel
- SQLite: mesmo problema de filesystem efêmero
- Claude direto no frontend: expõe API key

## Fluxo completo

```
index.html
  → PIX create (curso R$4,99)
  → polling status → approved
  → webhook envia e-mail do curso
  → frontend redireciona para upsell.html?email=<encoded>&pid=<payment_id>

upsell.html
  → aceita: POST /api/upsell/create → PIX upsell R$19,90
  → polling /api/upsell/status → approved
    → backend: cria user doc no Firestore, grava has_generator=true,
               credita créditos iniciais, envia magic link por SMTP
  → rejeita: redireciona para thanks.html (acesso ao curso normal)

magic link → generator.html
  → Firebase client SDK detecta isSignInWithEmailLink
  → completa sign-in, obtém ID token
  → todas as chamadas: Authorization: Bearer <id_token>
  → backend valida com Firebase Admin SDK

generator.html
  → formulário de geração → POST /api/generate/story
  → backend: verifica auth, has_generator, créditos >= custo
  → Firestore transaction: reserva créditos
  → chama Claude API
  → sucesso: confirma consumo, salva episode + generation
  → falha: devolve créditos
```

## Estrutura de arquivos novos

### Frontend
```
upsell.html          — oferta pós-compra
generator.html       — dashboard do gerador (SPA-lite, abas)
access.html          — recuperação de acesso (reenvio de magic link)
thanks.html          — página de conclusão sem upsell
admin.html           — painel administrativo
```

### API Vercel
```
api/upsell/create.js         — cria PIX upsell
api/upsell/status.js         — polling status upsell
api/upsell/webhook.js        — webhook MP para upsell
api/auth/send-link.js        — envia magic link (admin SDK + SMTP)
api/auth/resend-link.js      — reenvio para clientes existentes
api/generate/story.js        — geração Claude (auth required)
api/projects/index.js        — list/create projetos
api/projects/[id]/index.js   — get/put/delete projeto
api/projects/[id]/episodes.js — list/create episódios
api/admin/dashboard.js       — métricas admin
api/admin/config.js          — leitura/escrita admin_config
api/admin/kill-switch.js     — para todas as gerações
api/admin/grant-credits.js   — creditar usuário
api/lib/firebase-admin.js    — singleton Firebase Admin
api/lib/auth-middleware.js   — verifica ID token + has_generator
```

## Firestore: coleções

```
users/{uid}
  email, name, created_at
  has_course, has_generator
  credits (int), credits_reserved (int)
  daily_tokens_used (int), daily_tokens_reset_at (timestamp)

payments/{payment_id}
  type: 'course' | 'upsell'
  status, amount, buyer_email, buyer_name
  uid (string | null)
  processed (bool — idempotência)
  created_at

projects/{project_id}
  uid, title, style, created_at, updated_at
  characters: [{name, description, appearance, voice_style}]
  world: {setting, visual_style, palette, recurring_locations}
  episode_count

episodes/{episode_id}
  project_id, uid, number, title, summary
  narration, animation_prompt
  social_caption, thumbnail_prompt, cta
  duration_seconds, format, aspect_ratio
  generation_id, created_at

generations/{generation_id}
  uid, project_id, episode_id (nullable)
  model, input_tokens, output_tokens, cost_usd_estimated
  credits_used, status: 'pending'|'success'|'failed'
  created_at

credits_ledger/{entry_id}
  uid, delta, balance_after
  reason: 'purchase'|'generation'|'refund'|'admin_grant'
  ref_id, created_at

admin_config (documento único: "settings")
  upsell_price (number)
  upsell_enabled (bool)
  initial_credits (int, default 50)
  credit_packs: [{credits, price_brl}]
  generation_kill_switch (bool)
  max_tokens_per_generation (int, default 4000)
  max_daily_tokens_per_user (int, default 20000)
  claude_model (string)
  system_prompt_base (string)

funnel_events/{event_id}
  type: 'upsell_view'|'upsell_accept'|'upsell_reject'
  pid (course payment_id), created_at
```

## Segurança Firestore (regras)

```
users/{uid}:        read/write somente se request.auth.uid == uid
projects/{id}:      read/write somente se resource.data.uid == request.auth.uid
episodes/{id}:      read/write somente se resource.data.uid == request.auth.uid
generations/{id}:   read somente se resource.data.uid == request.auth.uid; write negado (somente backend)
credits_ledger/{id}: read somente se resource.data.uid == request.auth.uid; write negado
payments/{id}:      write negado no cliente; read negado
admin_config:       read/write negado no cliente (somente Admin SDK)
funnel_events:      write somente authenticated; read negado no cliente
```

## Proteção contra abuso

- Transação Firestore na geração: `runTransaction(ref → read credits → check → write reservation → decrement)`
- Idempotência: geração usa UUID gerado no cliente; `setDoc({merge: false})` falha se doc já existe
- Webhook idempotência: campo `processed` no payment doc; `update` com `precondition`
- Kill-switch: `admin_config.generation_kill_switch = true` → todas as gerações retornam 503
- Limites: `max_tokens_per_generation`, `max_daily_tokens_per_user`, `daily_tokens_used` atualizado atomicamente
- Rate limit básico: Vercel Edge Config ou contador em Firestore (1 geração simultânea por uid via `credits_reserved > 0`)

## Magic link — detalhe técnico

Backend (`api/auth/send-link.js`):
1. `admin.auth().generateSignInWithEmailLink(email, actionCodeSettings)` → gera link
2. `actionCodeSettings.url = "https://lucasvideos.vercel.app/generator.html"`
3. Envia link via SMTP existente (nodemailer)

Frontend (`generator.html`):
1. `firebase.auth().isSignInWithEmailLink(window.location.href)` → true
2. Email de localStorage (ou input se diferente dispositivo)
3. `firebase.auth().signInWithEmailLink(email, href)` → user
4. `user.getIdToken()` → bearer para todas as chamadas

## Segurança adicional (correções)

- Usuários **não podem** alterar `credits`, `has_generator`, `has_course` pelo Firestore client (regras bloqueiam write nesses campos)
- Backend valida `buyer_email` exclusivamente do Firestore payment doc, nunca de URL params
- Limite financeiro global: `admin_config.daily_usd_limit` e `monthly_usd_limit`; contadores `global_daily_usd_used`, `global_monthly_usd_used` atualizados atomicamente
- Input da história: máximo 2000 chars; contexto total (projeto + histórico): truncado a `max_context_tokens`
- Créditos reservados recuperados automaticamente se geração não confirmar em 5 min (campo `reserved_until` no user doc; verificado ao iniciar próxima geração)
- Idempotência real: payment doc criado com `create()` (falha se já existe); generation doc idem usando UUID do cliente
- Admin routes: `verifyAdmin(req)` checa `users/{uid}.is_admin = true`; `ADMIN_UID` apenas seta esse campo no primeiro deploy

## Variáveis de ambiente

```env
# Mercado Pago
MERCADO_PAGO_ACCESS_TOKEN=

# OpenAI
OPENAI_API_KEY=
OPENAI_MODEL=gpt-4o-mini

# Firebase Admin SDK
FIREBASE_PROJECT_ID=personal-859c7
FIREBASE_CLIENT_EMAIL=
FIREBASE_PRIVATE_KEY=

# SMTP (já existente)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_USER=
SMTP_PASS=

# URLs
TUTORIAL_URL=
PDF_URL=
SITE_URL=https://lucasvideos.vercel.app

# Admin
ADMIN_UID=
```

## Configurações manuais no Firebase Console

1. Authentication → Sign-in method → habilitar "Email link (passwordless)"
2. Authentication → Settings → Authorized domains: adicionar `lucasvideos.vercel.app`
3. Project Settings → Service accounts → Generate new private key → extrair `client_email` e `private_key` para env vars
4. Firestore → Criar banco em modo production
5. Firestore → Indexes → criar composite index: `projects` (uid ASC, created_at DESC) e `episodes` (project_id ASC, number ASC)
6. Firestore → Rules → publicar regras da seção acima
7. Mercado Pago → adicionar `https://lucasvideos.vercel.app/api/upsell/webhook` como URL de notificação

## Calls do builder (minhas decisões)

- Email passado via URL param `?email=` de `index.html` para `upsell.html` (email do próprio comprador, não sensível neste contexto)
- OpenAI model padrão: `gpt-4o-mini` (custo baixo, boa escrita criativa); configurável em `admin_config`
- Custo padrão por geração de episódio: 5 créditos; compra inicial: 50 créditos
- `firebase-admin` adicionado ao `package.json`
- `server.py` não alterado (desenvolvimento local sem Firebase Admin)
- `index.html` recebe um bloco JS mínimo de redirecionamento pós-aprovação (< 20 linhas)
- `thanks.html` é página simples estática com links do curso (reutiliza identidade visual)
