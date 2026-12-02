# FINN — Campus Lost & Found Prototype

FINN is a lightweight shortlisting prototype for PromptWars × Narayana 2026. It gives a campus one shared place to file lost-item complaints, report found items, and browse actual found reports. When configured, Gemini analyzes non-sensitive object photos and FINN uses those image-derived attributes alongside report text and location context to create possible-match notifications.

This is an adult-evaluator demo. Use synthetic account details and ordinary, non-sensitive object photos only. It is not approved for real student onboarding or campus-wide use.

## What works

- Registration with name, self-reported roll number, department, and password; login uses roll number and password.
- Persistent lost complaints and found reports stored in a shared Cloudflare D1 database.
- Up to six optimized found-item photos, one optional private lost-item reference photo, and free-text location fields.
- A public gallery of active found reports that hides itself when no reports exist.
- My Reports with active/resolved/cancelled status and persistent possible-match notifications.
- Server-side Gemini photo suggestions and image-assisted matching when a valid API key and quota are available.
- Explicitly labeled basic text matching when Gemini is not configured or unavailable.
- Separate private access for lost reference photos. Public found photos and collection locations are visible in the gallery.

No evaluator data, sample profiles, seeded reports, fake matches, or activity counters are included.

## Architecture

- **Frontend:** React, TypeScript, and Vite. The homepage retains the supplied FINN composition, mascot, NECN logo, responsive layout, and reduced-motion behavior.
- **API:** Cloudflare Worker. It validates requests, stores password hashes, issues HttpOnly session cookies, enforces owner-only access, calls Gemini server-side, and returns public-safe report fields.
- **Database and image storage:** Cloudflare D1. Report metadata, private account/session records, notifications, and bounded image blobs share the same database. Photos are optimized in the browser and limited to 1 MB each; found reports accept up to six. The prototype intentionally does not use R2, so it does not require R2 billing setup.
- **AI:** Gemini `generateContent` vision input returns editable item details and generic visual attributes. FINN caches only the non-sensitive image-derived summary and attributes. It does not send roll numbers, account fields, or report descriptions to Gemini. A possible match is a suggestion, never proof of ownership.

### Match method

When both reports have successful Gemini photo analysis, FINN calculates a transparent heuristic score from image-derived attribute overlap (65%), local report-text overlap (25%), and local location overlap (10%). It creates a possible-match notification at a score of 32 or higher. If Gemini was unavailable for either report, FINN uses local text overlap (85%) plus location overlap (15%), with a threshold of 45. These are prototype heuristics, not accuracy claims. Unrelated reports are not forced into a match.

Google's Gemini free tier may use submitted prompts and responses to improve its products. Before using the AI feature, the adult evaluator must confirm that submitted photos show ordinary objects only and contain no IDs, faces, serial numbers, or personal information. The interface states this before analysis and report submission. The Gemini key stays in a Worker secret and is never included in the browser bundle or repository.

## Run locally

Requirements: Node.js 22 or later and npm.

```powershell
npm ci
npx wrangler d1 migrations apply finn --local
npm run build
```

Run the API and static build in one terminal:

```powershell
npm run worker:dev
```

For Vite hot reload, run this in a second terminal:

```powershell
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api` requests to the local Worker on port 8787. The Worker can also serve the built app at `http://localhost:8787`.

Gemini is optional for local development. With no key, the homepage clearly reports that Gemini is not configured and the working basic matcher is labeled. To use Gemini locally, create an ignored `.dev.vars` file (never commit it) with:

```text
GEMINI_API_KEY=your-key
```

The model name is set as a non-secret Worker variable in `wrangler.jsonc`. Verify model availability and the account's free quota before relying on live AI behavior.

## Tests

```powershell
npm test
npm run test:e2e
npm run build
npm audit --omit=dev
```

`npm run test:e2e` defaults to a local Worker and D1 database. Set `FINN_TEST_URL` to a deployment URL to run against that environment. Set `FINN_GEMINI_MODE=live` only when Gemini is configured and you approve sending the included synthetic object drawings to it; the suite refuses to guess when a configured key is detected.

### Verified production results (December 2, 2026)

Live end-to-end run against [finn.iamsatyeah.workers.dev](https://finn.iamsatyeah.workers.dev) completed with `FINN_GEMINI_MODE=live`: **19 integration checks passed**. The tests used synthetic adult-evaluator accounts and generated object drawings only.

- Registration, duplicate rejection, adult confirmation, wrong-password rejection, and successful login passed.
- Lost complaint creation and persistence passed; the reference photo remained private to its owner.
- Found-item upload with six photos and free-text locations passed; seven photos and an image MIME mismatch were rejected.
- Gemini analyzed the synthetic photo and returned editable suggestions. A related found item produced a Gemini-attributed possible-match notification containing the collection location.
- An unrelated synthetic umbrella produced no notification.
- Notification read state and reports remained available through a separate authenticated session, confirming shared production D1 persistence.
- Public gallery/photo behavior, account privacy, ownership checks, and consent enforcement passed.
- The suite resolved and then removed its synthetic production reports and test accounts from D1 after verification.

The public production endpoint reports Gemini available. These are functional checks, not claims about matching accuracy. The prototype's matching scores remain heuristic. Earlier local browser, unit, build, typecheck, and secret-scan results are historical local checks and are not presented as part of this production run.
## Free-tier limits and scope

Cloudflare's published free limits currently include 100,000 Worker requests per day, D1 row-read/write quotas, and 500 MB maximum size per free D1 database. D1 queries can fail after free quotas are reached. Image blobs consume the same limited D1 storage as metadata, so this prototype compresses images and is intended for a shortlisting demonstration. It makes no paid-service calls by design and does not activate a paid plan. Check current limits before a public demo.

There is no real student identity verification, email/OTP, staff review, ownership proof, campus-wide authorization, notification delivery outside the app, or advanced Campus Heroes program. Self-reported roll numbers are not verified. Do not use real student data.

## Deployment

- Public source: [github.com/daddysatyeah/finn](https://github.com/daddysatyeah/finn)
- Live prototype: [finn.iamsatyeah.workers.dev](https://finn.iamsatyeah.workers.dev)
- Hosting and shared data: Cloudflare Workers and D1 on the free tier. Photos are stored in D1; no R2 or paid-plan activation is required.
- Gemini is configured as a server-side Worker secret. The key is not included in the browser bundle, README, or repository.

For deployment maintenance, keep `GEMINI_API_KEY` in Worker secrets and Cloudflare credentials in ignored local environment files. Never commit either. The project does not require billing permissions or paid services.

## Repository hygiene

`.gitignore` excludes local dependencies, build output, Wrangler state, `.dev.vars`, environment files, private data, and uploads. Only `.env.example` is intended as a credential-free template. Supplied reference decks and PDFs are not added to the source repository because they include unrelated submission material.