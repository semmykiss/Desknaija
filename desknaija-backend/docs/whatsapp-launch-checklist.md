# WhatsApp launch checklist (outside the code)

Status: **open** — checked 26 December 2026.
These items cannot be completed by code alone and can delay launch. Start them
in parallel with development. Do not paste secrets into chat; add them to
`.env.local` or your secret manager yourself.

## 1. Meta business verification and Tech Provider onboarding

- [ ] Confirm or create the Meta Business portfolio that will own the app and
      WhatsApp Business Accounts. (We are not yet a Tech Provider or Solution
      Partner and have no Meta credentials.)
- [ ] Start Meta business verification for that portfolio and complete any
      document/identity checks requested in Meta Business Suite.
- [ ] Apply for Tech Provider onboarding (or the current Meta programme for
      providers onboarding business customers). Keep the business portfolio,
      app and provider roles aligned.
- [ ] Create/confirm the Meta app in the developer dashboard; record the App ID,
      App Secret, Embedded Signup Facebook Login configuration ID (Phase 6),
      webhook verify token and test business phone number in `.env.local`.
- [ ] Add test recipient numbers to the app allow-list for development.
- [ ] Confirm app permissions, App Review and Business Verification needed for
      `whatsapp_business_messaging` and `whatsapp_business_management` before
      going live.
- [ ] Review Meta's current pricing, messaging-limit and account-model changes
      (Graph API `v27.0`, Embedded Signup `v5`) when credentials arrive; the
      app will pin these versions.
- [ ] Author and submit the message templates the business will use (order
      updates, appointment confirmations, etc.) in Meta WhatsApp Manager; the
      app syncs approved templates with
      `POST /api/manage/whatsapp/templates/sync`. Template approval usually
      takes minutes to days, so start early.
- [ ] Do not assume Business app coexistence works for Nigerian numbers; the
      default plan is a dedicated Cloud API business number.

## 2. Domain and HTTPS

- [ ] Register/choose the public domain (for example `desk.<domain>.ng`) and
      configure DNS.
- [ ] Provision TLS/HTTPS for the Next.js frontend, backend API and worker
      ingress.
- [ ] Set `NEXTAUTH_URL`, `APP_INTERNAL_URL`, `WORKER_ALLOWED_ORIGINS` and the
      public webhook base URL to the real domain.
- [ ] Until the domain is live, use a Cloudflare Tunnel (or equivalent) to
      expose the local webhook endpoint to Meta for testing.
- [ ] Add Meta webhook callback URL + verify token to the app dashboard and
      subscribe to the required fields when live credentials exist.
- [ ] In Phase 6, configure the Embedded Signup redirect/callback URLs to match
      the final domain. The code side is ready: set
      `META_EMBEDDED_SIGNUP_CONFIG_ID` (numeric config id from the Meta app
      dashboard) and add
      `https://<domain>/api/manage/channels/whatsapp/embedded-signup/callback`
      to the app's OAuth redirect URIs. See `docs/whatsapp-deployment.md` §6.
- [ ] Deploy using the prepared assets: backend `Dockerfile`,
      `docker-compose.yml`, `docs/whatsapp-deployment.md` and the security
      review checklist in `docs/whatsapp-production-security.md` (both are
      templates — verify against the chosen platform; Docker was not
      available in the development environment).

## 3. Data protection sign-off (NDPA 2023)

- [ ] Name the DPO / legal owner who must approve the WhatsApp processing.
- [ ] Confirm lawful basis, customer-facing privacy notice update and DPIA for
      WhatsApp message content, media and contact identifiers.
- [ ] Approve default retention: **24 months after ticket resolution**,
      configurable per tenant (Settings -> WhatsApp -> Data retention). The
      Phase 5 sweep already purges inbound WhatsApp media objects and redacts
      message bodies past the cutoff (worker triggers it every 24h by
      default); confirm audit/metadata retention and legal hold exceptions,
      and decide whether full ticket deletion (not just media/body purge)
      should follow once sign-off is recorded.
- [ ] Review the default bot triage menu (1 Sales / 2 Support / 3 Accounts /
      4 Talk to an agent), handover keywords (`4`, `agent`, `human`) and
      2-strike handover limit with the business; they are editable per tenant
      and the bot is on by default.
- [ ] Confirm the consent policy: whole-message `STOP`/`UNSUBSCRIBE`/`OPT
      OUT` blocks business-initiated messages (templates, auto-replies, bot)
      per business number; customer-initiated replies still work. Admins can
      restore consent after re-opt-in (audited). Make sure the customer-facing
      privacy notice describes this.
- [ ] Approve hosting region and any cross-border transfer safeguards (hosting
      region is configurable; production provider pending). Choose the
      production attachment/media storage provider (S3-compatible: AWS S3,
      MinIO, R2, B2, ...) and confirm private-bucket access rules; set
      `ATTACHMENT_STORAGE_DRIVER=s3` and the `STORAGE_S3_*` variables.
- [ ] Approve data-subject export format, deletion workflow and response
      timelines, including deletion of private media objects.
- [ ] Confirm incident-response, breach-notification and audit-log access
      procedures.
- [ ] Treat DPO/legal sign-off as a **launch blocker** until recorded.

## What can proceed before these complete

- Build and test the UI, schema migrations, mock Meta integration, webhook
  signature handling, queues, live-chat worker and tenant isolation locally.
- Use a mock Meta server where credentials are unavailable.
- Phase 2-6 live verification (webhook delivery, real sends, Embedded Signup,
  template sync) waits on the relevant Meta assets and the HTTPS domain.
- Phase 5 bot triage, consent opt-out, reports and the retention sweep are
  implemented and covered by tests; they run locally against the mock Meta
  server and the embedded database.
