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

`npm run test:e2e` expects the local Worker and D1 database to be running. It creates unique synthetic test accounts and reports in the local database; it does not seed or publish reports. The AI-live path requires a user-supplied Gemini API key and is reported separately from fallback-mode results.

### Latest recorded local results

Final local verification (December 2026):

- `npm test`: 4 scoring tests passed.
- `npm run test:e2e`: 18 request-level checks passed with Gemini unconfigured, including registration/login, consent, report ownership, photo validation/privacy, persistent gallery and notifications, related and unrelated reports, and fallback labeling.
- `npm run test:e2e` with an intentionally invalid local Gemini key: 18 checks passed; the live Gemini failure was caught and clearly fell back to the basic matcher. Only synthetic object drawings were used.
- `npm run test:e2e` with the owner's free-tier Gemini key: 19 checks passed in live mode. Gemini analyzed the synthetic earbud illustrations, generated editable item suggestions, and produced a persistent possible-match notification. The unrelated umbrella drawing did not match, and the test resolved its synthetic found reports afterward.
- `npm run test:browser`: passed at 390×844 and 1440×960; checked branding, readable problem/solution/AI content, reduced motion, and login/registration entry point.
- `npm run typecheck` and `npm run build`: passed.
- `npm audit`: zero vulnerabilities.
- Gitleaks v8.30.1 scanned the complete local Git history and found no leaks.
- A free-tier Cloudflare D1 database named `finn` was created in APAC and migration `0001_initial.sql` applied. No Worker has been deployed yet.

Gemini was verified against the real API using only the synthetic test drawings. The public Worker and cross-device workflow remain unverified pending release approval and deployment. Local request-level checks use a local Worker and local D1; they do not establish cross-device behavior on a public deployment.

## Free-tier limits and scope

Cloudflare's published free limits currently include 100,000 Worker requests per day, D1 row-read/write quotas, and 500 MB maximum size per free D1 database. D1 queries can fail after free quotas are reached. Image blobs consume the same limited D1 storage as metadata, so this prototype compresses images and is intended for a shortlisting demonstration. It makes no paid-service calls by design and does not activate a paid plan. Check current limits before a public demo.

There is no real student identity verification, email/OTP, staff review, ownership proof, campus-wide authorization, notification delivery outside the app, or advanced Campus Heroes program. Self-reported roll numbers are not verified. Do not use real student data.

## Deployment setup

The private GitHub repository and free-tier D1 database are prepared. Pushing the source, changing the repository visibility, and deploying the public Worker require the owner's final release approval. The repository is currently empty because the tested commits remain local.

Wrangler uses `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` for account-token authentication. Use a short-lived account-scoped token, store it only in the ignored local `.env`, and never commit it. The current token should not grant billing access. Creating the first Worker requires broader Workers Admin access than editing an existing Worker; add that permission only for the release and revoke or narrow the token afterward. No Pages, R2, Workers Routes, or Billing permissions are needed for this Workers.dev deployment.

After approval, configure `GEMINI_API_KEY` as a Cloudflare Worker secret using `npx wrangler secret put GEMINI_API_KEY`, build with `npm run build`, and deploy with `npx wrangler deploy`. Then verify the public Worker from independent sessions and run the synthetic lost-to-found-to-notification workflow against the shared D1 database. If Cloudflare requests billing activation or paid-plan enrollment, stop before enabling it.

If Cloudflare requests billing activation or paid-plan enrollment for any required step, stop before enabling it. The current prototype uses D1 for photo blobs specifically to avoid R2 billing activation.

## Repository hygiene

`.gitignore` excludes local dependencies, build output, Wrangler state, `.dev.vars`, environment files, private data, and uploads. Only `.env.example` is intended as a credential-free template. Supplied reference decks and PDFs are not added to the source repository because they include unrelated submission material.
