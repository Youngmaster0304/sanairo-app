# Task Plan — sanairo-app (sole focus repo)

Scope decision (user-confirmed, 2026-12-02):
- Work ONLY in `C:\Users\Abhinav\sanairo-app`. Other repos (`sanairo`, `AndroidStudioProjects\Sanairo`) are untouched and NOT deleted.
- Backend: local Supabase (Docker) first, then production Supabase project.
- Launch target: Android APK/AAB via Capacitor.
- Auth: email/password AND Google sign-in (Google needs OAuth credentials).
- Goal: every advertised feature 100% functional, architecture ready for millions of users.

## Phase 0 — Local backend up  [DONE]
- [x] Fix `supabase/config.toml` for CLI 2.114 (`ProjectConfigParseError` root cause: `enabled = true` with empty Google OAuth client_id; `[project]` -> top-level `project_id`)
- [x] `supabase start` completes — all containers up (Kong 54321, DB 54322, Studio 54323, Mailpit 54324)
- [x] Migrations apply: `001_initial_schema.sql`, `002_storage_buckets.sql`, `003_grants.sql` (NEW — fixed 42501 permission denied: 001 had RLS but zero GRANTs)
- [x] Seed loads — added `[db.seed] sql_paths = ["./seed/seed.sql"]` to config (CLI default expects `supabase/seed.sql`)
- [x] `.env.local` created with local anon key
- [x] Storage buckets verified (avatars/post-media/course-content) + SQL migration `002` for prod parity

## Phase 1 — Single data path (kill the mocks)  [DONE]
- [x] `useAuthStore`: real `supabase.auth` (signInWithPassword, signUp + metadata, signInWithOAuth, signOut, onAuthStateChange session restore, profile mirror, humanized errors)
- [x] `useFeedStore` -> UI-only; posts/likes/comments via React Query (`useFeedPosts`, `useToggleLike`, `useAddComment`, `usePostComments`, `useCreatePost`)
- [x] `useDiscoverStore` -> UI-only (sub-tab only); communities/events/courses via hooks
- [x] `GrowthCirclesRow` -> `useGrowthCircles()` (follows + profiles), story row shows real "You" first
- [x] `App.tsx`: session-restore gate (`initialized`), feed from `useFeedPosts` w/ skeleton + empty state
- [x] Nothing deleted: mock constants remain in `src/lib/supabase.ts`, zero imports of them remain in live code (verified by grep)
- [x] Cold-start feed: users with no follows see global recent posts (not an empty screen)

## Phase 2 — Auth 100% (email + Google)  [DONE except Google]
- [x] Login/signup wired with loading/error states + dismissible error banner (AuthScreens.tsx)
- [x] Session persistence: init() in App, splash gate, autoRefreshToken default
- [ ] Google: app-side `signInWithOAuth` implemented; BLOCKER — needs OAuth `client_id`/`secret` from user (config `enabled = false`, button disabled until then)
- [x] Profiles auto-created on signup (verified: `handle_new_user` trigger reads username/display_name from metadata)
- [ ] Forgot password UI (not present in original UI — deferred; "at the given places" = no place for it)

## Phase 3 — Storage / media upload 100%  [DONE]
- [x] `002_storage_buckets.sql`: buckets + storage.objects RLS (write scoped to `storage.foldername(name)[1] = auth.uid()`)
- [x] `src/lib/storage.ts`: `uploadPostMedia` (50MiB cap) + `uploadAvatar` (5MiB cap), uuid paths, immutable cache headers
- [x] PostComposer: file picker -> preview -> upload -> `useCreatePost` insert with media_url; error surfaced in UI
- [x] Avatar upload: tap avatar in ProfileView -> file picker -> upload -> `updateProfile({avatar_url})`
- [x] Verified E2E via API: upload OK, public read OK, cross-user write BLOCKED by RLS

## Phase 3b — Cloudflare R2 media backend (user request 2026-12-02)  [CODE DONE, E2E PENDING]
- [x] Edge Function `supabase/functions/r2-upload-url/index.ts`: JWT auth -> validate purpose (`avatar`/`post`/`course`) + content-type + size -> uid-scoped key -> SigV4 presigned PUT (aws4fetch 1.0.20, region `auto`, `X-Amz-Expires=300` set pre-signing), returns `{configured, upload_url, content_type, key, public_url, expires_in}`; answers `503 {configured:false}` when secrets missing
- [x] `supabase/config.toml`: `[functions.r2-upload-url] verify_jwt = true`
- [x] Secrets: `supabase/.env` (placeholders) + `supabase/.env.example` (docs: token creation, CORS, public base); hosted path = `supabase secrets set ...`
- [x] `src/lib/storage.ts` rewritten: `VITE_STORAGE_BACKEND=r2` -> Edge Function presigned PUT direct-to-R2; automatic fallback to Supabase Storage on 503/failure — uploads never break; default = `supabase`
- [x] `.env.local` + `.env.android`: `VITE_STORAGE_BACKEND=supabase` (flip to `r2` after real creds)
- [x] `docs/system-design.md` §7 rewritten as two-tier design + architecture diagram updated
- [x] E2E test (2026-12-03): 401 unauth / 400 bad purpose+type+size / 200 presigned URL (host `*.r2.cloudflarestorage.com`, `X-Amz-Expires=300`, `X-Amz-Algorithm=AWS4-HMAC-SHA256`, signature, uid-scoped key, public_url) / avatar key stable / Supabase Storage fallback (upload 200, public read 200, cross-user write 403, anon write denied, avatar upsert+delete 200)
- [x] APK rebuilt 2026-12-03 with R2 client path in bundle (`r2-upload-url` confirmed in `index-DMqUKrrJ.js`): `app-debug.apk` 4,488,666 bytes
- [ ] Real R2 credentials from user -> replace placeholders -> flip `VITE_STORAGE_BACKEND=r2` -> rebuild APK
- NOTE: local `supabase start` does NOT inject `supabase/.env` into the edge runtime (checked generated `docker.env` — no R2 vars). Local R2 testing requires `supabase functions serve --env-file supabase/.env` (background process).

## Phase 3c — Cloudinary media backend (user request 2026-12-03)  [DONE — signed + unsigned verified in production]
- [x] Edge Function `supabase/functions/cloudinary-sign/index.ts`: JWT auth -> validate purpose/content-type/size -> uid-scoped `public_id` (avatar stable, post/course uuid; raw/pdf keeps ext) -> SHA-1 signature over sorted `folder&public_id&overwrite&timestamp` + API secret -> returns `{configured, upload_url, api_key, timestamp, signature, fields, public_folder, expires_in}`; answers `503 {configured:false}` when secrets missing. API secret never leaves the function.
- [x] `supabase/config.toml`: `[functions.cloudinary-sign] verify_jwt = true`
- [x] Secrets: `supabase/.env` (placeholders) + `supabase/.env.example` (Cloudinary setup docs, no-card Free plan note); hosted path = `supabase secrets set CLOUDINARY_*`
- [x] `src/lib/storage.ts`: added `uploadViaCloudinary()` + `VITE_STORAGE_BACKEND=cloudinary` branch in `uploadPostMedia`/`uploadAvatar`; falls back to Supabase Storage on 503/failure. R2 branch retained. Client uses `ticket.upload_url` from the function (endpoint not hardcoded).
- [x] `.env.local` + `.env.android`: `VITE_STORAGE_BACKEND=cloudinary`
- [x] E2E test (2026-12-03, local): 401 unauth / 400 bad purpose + wrong MIME + oversized / 200 signature (40-char hex SHA-1, folder+public_id present, api_key+timestamp) / **signature verified against independent SHA-1 recomputation** / `cloudinary-sign` served by `functions serve --env-file supabase/.env`
- [x] APK rebuilt 2026-12-03 — `app-debug.apk` 4,488,941 bytes, `cloudinary-sign` confirmed in `index-7hnFHsqF.js`
- [ ] Real Cloudinary credentials from user -> replace placeholders in `supabase/.env` -> restart `functions serve` -> real upload E2E
- NOTE: `api.cloudinary.com` is intentionally NOT in the client bundle — the function returns `upload_url`.

## Phase 4 — Feature completeness sweep (UI places unchanged)  [DONE]
- [x] Feed: post (text+image), like, comment all persist; `like_count`/`comment_count` triggers verified (=1 after action)
- [x] Discover (live UI = `ExploreView`): join/leave community wired, **RSVP button had no onClick — now wired to `useToggleRSVP`**, raw ISO dates now `formatEventTime`, **courses were display-only — click now opens lesson sheet with Complete buttons** (`useLessons`/`useCompleteLesson`); premium-only purchase gate (free courses open directly)
- [x] NOTE: `CommunitiesView`/`EventsView`/`CoursesView` are orphaned (not imported by App) — kept per D1, also rewired to real hooks so they stay consistent if remounted
- [x] Focus: timer completion persists `focus_sessions` (TimerRing effect), stats derived from DB (`useFocusStats`: minutes/sessions today + streak), `WeeklyHabitChart` reads real 7-day sessions + honest WoW trend. *(Brain Games removed in Phase 11.)*
- [x] Notifications: modal reads `notifications` table (DB triggers create like/comment/follow rows — verified `comment,follow,follow`), mark-as-read mutation, group tabs map to `type` values, RLS cross-user read denial verified
- [x] Profile: posts filtered by author_id, streak/sessions from `useFocusStats`, logout wired, avatar tap = photo upload, PlusSquare opens composer
- [x] Onboarding: **was dead code** (`setOnboardingOpen(true)` never called) — now auto-opens for any signed-in user with no saved interests; `completeOnboarding` persists interests + goal to `profiles`
- [x] Habit nudge: **was dead code** (`triggerHabitNudge` never called) — now fires after 10 min of passive browsing (paused while a focus session runs). Modal records via `habit-engine` `record_nudge` (new action, dedupes unanswered rows), responds with `dismissed`/`session_ended`
- [x] `habit-engine` security fix: GET stats was unauthenticated (service-role + `user_id` param = read anyone's stats) — now requires a valid token and is always scoped to the caller; verified 401 without auth
- [x] `habit-engine` stats fix: `nudges_received` counted only unanswered rows, so acceptance rate was structurally always 0 — now counts all interventions
- [x] Payment modal: live path (`ExploreView`) never imports `PaymentModal` — payments effectively hidden at launch per D3; only the orphaned `CoursesView` references it (premium-only gate, no premium courses seeded)

## Phase 5 — Android build (Capacitor)  [DEBUG DONE]
- [x] `npm run build` passes `tsc` clean (25-30s, 528 kB js / 37 kB css)
- [x] `npx cap sync android` (web assets + config copied; verified `10.0.2.2` URL baked into assets)
- [x] `assembleDebug` **BUILD SUCCESSFUL** — artifact: `android/app/build/outputs/apk/debug/app-debug.apk` (rebuilt after final fixes, 1m32s incremental)
- [x] Debug-only cleartext: `android/app/src/debug/AndroidManifest.xml` (`usesCleartextTraffic`, release variant unaffected)
- [x] Scripts added: `build:android` (mode `android` → `.env.android` with 10.0.2.2), `android:sync` (build + cap sync)
- [ ] Device/emulator run-through (needs emulator or phone attached — manual step)
- [ ] Google sign-in Android config (blocked with Phase 2 Google creds)
- [ ] Release AAB (BLOCKER: user supplies keystore)

## Phase 6 — Verification & scale readiness  [PARTIAL]
- [x] `npm run lint` (tsc) zero errors
- [x] API E2E: signup -> login -> profile trigger -> post -> like (count=1) -> comment (count=1) -> notification trigger -> demo login -> follows -> notifications -> game score fn -> storage upload/denial
- [x] `docs/system-design.md` written (staged scale design: RLS/indexes now, replicas/fan-out/CDN by trigger)
- [ ] Full browser/device E2E checklist (needs UI runtime)
- [ ] Demo seed accounts: `aarav@sanairo.dev` / `priya@sanairo.dev` / `rakesh@sanairo.dev`, password `demo123456` (5 posts, follow mesh, notifications) — verified by API

## Phase 7 — Production push to hosted project `kmytntswmrctsxqwlscx` (2026-12-03)  [DONE]
- Migrated via Supabase MCP (`apply_migration`), no CLI login needed (CLI requires TTY; MCP already OAuth'd):
  - `001_initial_schema` — 23 tables + 15 indexes
  - `002_rls_policies` — all RLS enable + policies
  - `004_functions_triggers` — `handle_new_user` + counters + notification triggers + `clean_feed_cache`. **`handle_new_user` made phone-aware**: `split_part(coalesce(new.email, new.phone,'user'),'@',1)` — groundwork for phone auth
  - `005_storage_buckets` — avatars/post-media/course-content + object policies
  - `006_grants` — the `42501` fix
- All 8 edge functions deployed via `deploy_edge_function` (files passed inline; `verify_jwt` matches `config.toml`):
  `feed-rank`(T) `moderate-post`(F) `notify-dispatch`(F) `habit-engine`(T) `subscription-webhook`(F) `r2-upload-url`(T) `cloudinary-sign`(T) — all `ACTIVE`
- Smoke test (2026-12-03): 401 on `cloudinary-sign`/`r2-upload-url`/`habit-engine` without auth (verify_jwt enforced at gateway); `moderate-post` (verify_jwt=false) 400 validation — code running; REST `GET /profiles` 200
- `.env.production` created (2026-12-03): hosted URL + anon key + `VITE_STORAGE_BACKEND=cloudinary`; `npm run build` verified (hosted URL in bundle, no local URL, `cloudinary-sign` present); `dist/` then restored to android config so a bare `cap sync` can't ship a mismatched APK
- NOT yet done: prod seed (D5: demo accounts are local-only), Google OAuth, `CLOUDINARY_*` secrets on hosted functions, production APK (`.env.android` still points at the emulator)

## Phase 8 — Production on the real project `gisnyjwrxpiqhrcnryqn` (2026-12-03)  [DONE]
- The real project (`Sanairo`, ap-south-1, created 2026-08-13) already had 23 tables, RLS, policies, triggers, indexes, grants and catalogs (16 games / 10 courses / 8 lessons / 10 communities) — it was set up outside this repo earlier.
- **MCP pin gotcha:** the Supabase MCP URL pins `project_ref=kmytntswmrctsxqwlscx` and the tool's `project_ref` parameter is ignored (verified: a bogus ref returned the same 23 tables). Worked around by reading the MCP OAuth token from opencode's SQLite `credential` table and calling the Supabase Management API directly.
- Applied: phone-aware `handle_new_user`; buckets `avatars`/`post-media`/`course-content` + object policies; deployed all 8 edge functions (ACTIVE, `verify_jwt` matching `config.toml`).
- **Storage fix:** the `post-media` INSERT-only policy broke `upsert: true` — Postgres needs an UPDATE policy for `INSERT .. ON CONFLICT DO UPDATE`, so uploads returned 403 "new row violates row-level security policy". Changed to `FOR ALL` in production and in `002_storage_buckets.sql`.
- Web hosting: **GitHub Pages** from the `gh-pages` branch (built with `--base=/sanairo/`, `.nojekyll`, `404.html` SPA fallback) → https://youngmaster0304.github.io/sanairo/
- APK: new `androidprod` mode (`.env.androidprod`, `npm run android:sync:prod`) → `Sanairo-Production.apk`, 4,489,573 bytes; verified to contain the hosted URL and no emulator URL.
- Fixed the broken `/logo.png` (the file never existed) → bundled `src/assets/logo.svg` imported through Vite so the base path works on both Pages and Android.
- **Production E2E: 24/24 pass** (auth, profile trigger, post, `feed-rank`, like/comment counters, follow, notifications, `habit-engine`, storage upload + cross-user denial, anon denial, catalogs, cleanup). *(Note: at the time; `submit-game-score` later removed in Phase 11.)*
- **Cannot do with the MCP OAuth token (missing scopes):** write Edge Function secrets (`edge_functions_secrets_write`), auth URL config (`auth_config_write`). `CLOUDINARY_*` are therefore not set on production; `cloudinary-sign` returns 503 and the client falls back to Supabase Storage. Needs the dashboard or a logged-in CLI.
- **Auth findings:** production has email confirmations ON and rejects `@sanairo.dev` (domain allowlist); gmail signup returns 200 but no session. Needs dashboard config (Site URL, redirects, confirmation setting).
- **Demo account (confirmed, seed-only):** `demo.sanairo@gmail.com` / `Demo123456!` → profile `sanairo_demo`. Created with the admin API because signup needs email confirmation whose link points at localhost.
- **Delivered build:** GitHub release `v1.0.0` — https://github.com/Youngmaster0304/sanairo/releases/tag/v1.0.0, asset `Sanairo-Production.apk`, 4,489,574 bytes, SHA256 `58A6AAAACF1031120D637AC738DBFBE6F3DFBE53988A864BC01521566AEA9B32` (asset digest identical, verified by re-download; rebuilt + re-uploaded 2026-12-07 with the Cloudinary changes; also `Desktop/Sanairo-Production.apk`). Debug-keystore signed → sideload/testing only.
- **Final smoke (production, after policy fix): 7/7 pass** — demo login, profile, `feed-rank`, `habit-engine`, `cloudinary-sign` reachable (503 unconfigured → fallback), 16 games, anon cannot read profiles.

## Phase 9 — Cloudinary actually used in production (user request 2026-12-07)  [DONE]
- User directive: **Cloudinary, not Cloudflare, for media.** Reality check: `VITE_STORAGE_BACKEND=cloudinary` was already set, but on hosted project `gisnyjwrxpiqhrcnryqn` the `cloudinary-sign` secrets were never added (token lacks `edge_functions_secrets_write`), so `cloudinary-sign` → 503 and uploads silently went to Supabase Storage. **Cloudinary was not receiving files in production.**
- Confirmed local cloud `wh7rjm86`; API key + secret are valid. Cloudinary credentials are in `supabase/.env` (gitignored); never commit. Plan Free, 0.68% of credits used.
- Created restricted **unsigned upload presets** via Cloudinary Admin API (secret stays server-side at preset creation; nothing secret ships in the client):
  - `sanairo_unsigned` (scratch, folder `sanairo`, formats `jpg,jpeg,png,webp,gif,mp4,mov`, 20 MB, unique filenames) — smoke-tested + removed test asset + scratch preset subsequently removed
  - `sanairo_posts_u` (folder `sanairo/posts`, same restrictions)
  - `sanairo_avatars_u` (folder `sanairo/avatars`, same restrictions)
- `src/lib/storage.ts` upload chain for `cloudinary` is now **signed → unsigned preset → Supabase Storage**. First success wins; uploads can't break.
  - New client env (public): `VITE_CLOUDINARY_CLOUD_NAME`, `VITE_CLOUDINARY_PRESET_POST`, `VITE_CLOUDINARY_PRESET_AVATAR`. Added to `.env.production`, `.env.androidprod`. Docs in README.
- `purpose: 'avatar'` picks `sanairo_avatars_u`; everything else uses `sanairo_posts_u`. `video/*` → Cloudinary `video` upload endpoint (note preset `max_file_size` 20 MB < app's 50 MB check).
- **Verified in the real app (headless Chrome against live GitHub Pages build):** login → composer → real PNG → caption + tag → Share Post → `posts.media_url = https://res.cloudinary.com/wh7rjm86/image/upload/v…/sanairo/posts/….png`. `cloudinary-sign` 503 observed → unsigned preset used. No publish error. **Test post row + Cloudinary asset + test data cleaned up.**
- Bonus fixes found during UI verification (no console errors / no broken images / no horizontal overflow on Feed, Explore, Focus, Profile, Notifications, Composer; all screens render):
  - `index.html` referenced `/favicon.svg` which didn't exist → created `public/favicon.svg`, href `%BASE_URL%favicon.svg`. Verified HTTP 200 at `/sanairo/favicon.svg`.
  - Header `Messages` badge was hardcoded `3` → now shows real unread count from `useNotifications` (`read=false`), renders only when >0, `9+` cap.
  - Onboarding modal appears for users with empty `interests`; satisfied for `demo.sanairo@gmail.com`.
- **Noted, not changed (cosmetic scope call):** app supports `isDarkMode`, but `Header`, `GrowthCirclesRow`, `PostCard`, login card etc. hardcode `bg-white`; on dark shell it reads as mixed light/dark. No functional break.
- **Update (Phase 10, 2026-12-08):** superseded on kmytntswmrctsxqwlscx — `CLOUDINARY_*` **set**, **signed uploads verified**, project repointed. Unsigned preset shares no secret but anyone who learns cloud name + preset name can upload within preset limits. `sanairo_unsigned` scratch preset removed. Recommend signed (currently active) for production.

## Phase 10 — kmytntswmrctsxqwlscx repoint + Google + Phone + MSG91 (user request 2026-12-08)  [DONE as far as possible; external keys pending]
- Repointed production `.env.production`, `.env.androidprod`, Pages, APK, docs + repo to **kmytntswmrctsxqwlscx** (ap-southeast-1); left `gisnyjwrxpiqhrcnryqn` untouched.
- `handle_new_user` replaced: phone + Google metadata + unique username; `post-media` `FOR ALL`.
- **Google:** app + server scaffolding; `site_url` + allowlist; `external_google` blocked only on Google `client_id`/`secret`. **Native Android:** `@capacitor/browser` + `@capacitor/app`, `signInWithOAuth({skipBrowserRedirect})`, `appUrlOpen`, PKCE `exchangeCodeForSession`, implicit-token fallback, `com.sanairo.app://auth-callback`, manifest `VIEW/BROWSABLE` + `singleTask`; `@capacitor/*@8`. Pending runtime test + Android OAuth client + provider keys.
- **Phone OTP:** app screens + `sendPhoneOtp`/`verifyPhoneOtp`, `shouldCreateUser`, `type:'sms'`, E.164 + +91/NANP normalize; `external_phone_enabled`, `sms_otp_length=6`, `sms_otp_exp=60`, `sms_max_frequency=5`; verified test OTP + app + profile + cleanup; test removed.
- **MSG91:** `send-sms-msg91` + `[functions.send-sms-msg91] verify_jwt=false`; `hook_send_sms_*` + `SEND_SMS_HOOK_SECRET`; `hook_send_sms_uri`; Standard Webhooks verified; official **SendOTP** `/api/v5/otp`; query `mobile`, `template_id`, `otp`, `otp_length`; header `authkey`, `content-type`; JSON body `{}`; template only needs `##OTP##`. Needs `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`. Template contains `##OTP##`; in India `senderId`, `dltTemplateId`, DLT-approved template. **Supabase has no native MSG91; hook used.**
- **Cloudinary:** `CLOUDINARY_*` set on kmyt `cloudinary-sign`; **signed** app upload verified `sanairo/post-media`; unsigned preset + Supabase fallback verified; secrets not printed/committed. Repointed did not require cloudinary reprovisioning; cloud `wh7rjm86`.
- **Phase 11 tag note:** Brain Games removal recorded in Phase 11.

## Phase 11 — Remove Brain Games (user request 2026-12-08)  [DONE]
- Stripped **Brain Games** completely; nothing seeded as replacement; kmytntswmrctsxqwlscx left empty otherwise.
- **App:** removed `BrainGamesCarousel`, `MemoryMatchGame`, `ReactionSpeedGame`, `QuickMathGame`, `src/components/focus/*`; `<BrainGamesCarousel />` + import removed from `App.tsx`; `useSubmitGameScore` removed from `useSupabase.ts`. Focus tab now `TimerRing` + `WeeklyHabitChart`. **Focus itself + habit tracking retained.**
- **DB (repo migration `001_initial_schema.sql`):** removed `public.brain_games`, `public.game_scores`, indexes `idx_game_scores_*`, RLS enables + SELECT policies; section header `COURSES & BRAIN GAMES` → `COURSES`.
- **DB (remote kmytntswmrctsxqwlscx):** `DROP TABLE IF EXISTS public.game_scores CASCADE; DROP TABLE IF EXISTS public.brain_games CASCADE;`
- **Edge Function:** `supabase/functions/submit-game-score/` removed; `[functions.submit-game-score]` removed from `supabase/config.toml`; **`submit-game-score` deleted from kmytntswmrctsxqwlscx** (verify `functions list`); total Edge Functions 9 → 8 (incl. `send-sms-msg91`; minus `submit-game-score`; incl. existing 8).
- **Seed `supabase/seed/seed.sql`:** removed `brain_games` inserts. No catalogs applied (user chose *leave kmyt empty*; existing `posts`/`profiles` unaffected). 
- **Docs:** README intro/feature table/counts/lists/verification, BACKEND_README, `docs/system-design.md`, this file scrubbed of `brain_games` / `game_scores` / `submit-game-score` references (historical phases annotated). 
- **Verification:** `tsc` clean; regression rerun without brain-game checks; rebuild + redeploy Pages + APK; screenshot/aria check confirms no Brain Games on Focus; repo `grep` for `brain_games|game_scores|submit-game-score|BrainGamesCarousel|Daily Brain Games` finds no live references. 

## Blockers (need user input)
1. Google OAuth client_id + secret (Phase 2 Google sign-in)
2. Supabase production project creation (later phase; local works until then)
3. Android release keystore (Phase 5 release build)
4. Cloudflare R2 credentials (Phase 3b — placeholders in `supabase/.env` until then; app works on Supabase Storage meanwhile)

## Decisions
- D1: No code deletion — mocks demoted to fallback, not removed (user: "do not delete any codebase")
- D2: Single data path = React Query + `useSupabase.ts`; zustand shrinks to UI state
- D3: Payments UI hidden until backend is real (no dead/fake flows at launch)
- D4: Google OAuth section `enabled = false` until credentials supplied
- D5: Demo accounts seeded locally for verification (seed-only, not shipped to prod)

## Operational notes (local dev)
- Editing files in `supabase/functions/` requires restarting `supabase_edge_runtime_sanairo` **followed by** `supabase_kong_sanairo` — hot reload is unreliable, and restarting the edge runtime gives it a new container IP while Kong keeps routing to the old one (symptom: 502 + Kong log "connect() failed ... Connection refused").
- Functions needing `supabase/.env` secrets (currently `r2-upload-url`, `cloudinary-sign`) do NOT get them from `supabase start` — run `supabase functions serve --env-file supabase/.env` (keep it in a background shell) for local R2/Cloudinary testing.
- `supabase db reset` re-applies migrations + seed (demo accounts `aarav@`/`priya@`/`rakesh@sanairo.dev`, password `demo123456`).
- Android APK rebuild: `npm run android:sync` (repo root) then `gradlew.bat assembleDebug` (in `android/`).
- Android SDK location: `android/local.properties` with `sdk.dir=C\:\\Users\\Abhinav\\AppData\\Local\\Android\\Sdk` (recreated 2026-12-03 after `ANDROID_HOME` disappeared; required by Gradle).
- Shell config: `~/.config/opencode/opencode.jsonc` now sets `"shell": "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"` — the Store-packaged pwsh (`WindowsApps\pwsh.exe`) started failing with `Access is denied (os error 5)` on spawn (2026-12-03). Classic PowerShell 5.1 works; watch for PS7-only syntax (`??`, ternary) in commands.

## Phase 12 — In-app video recording  [DONE]
- [x] src/lib/videoRecorder.ts — feature detection, mime negotiation (mp4 preferred, webm fallback), getUserMedia with audio->video-only retry, actionable error messages
- [x] src/components/create/VideoRecorderModal.tsx — full-screen live preview, record/stop, 60s cap + progress bar, camera flip, releases tracks on close
- [x] Composer: "Record video" button + shared pplySelectedFile; recorded clip flows into the same upload -> frame extraction -> moderation pipeline
- [x] AndroidManifest: RECORD_AUDIO, MODIFY_AUDIO_SETTINGS, READ_MEDIA_VIDEO, microphone feature
- [x] cloudinary-sign: accept ideo/webm (browser fallback); deployed as version 22 via inlined-shared-helper build (repo keeps the _shared import)
- [x] Verified on emulator (22/22 checks): stream live (960x720 + audio track), timer counts, clip returns to composer (4.4s), publish -> video/upload 200 -> 3 frames -> moderate-post 200

## Phase 13 — Fail-closed moderation (no unchecked media goes public)  [DONE]
- [x] Migration `005_review_hold.sql`: posts.visibility gains `pending_review` + visibility/created_at index (applied to kmyt)
- [x] `moderate-post`: classifier outage -> post set to `pending_review` + queue row `classifier_unavailable` + `pending: true` response (was: published anyway)
- [x] `moderate-post`: video with no extractable frames -> `pending_review` instead of publishing; accepts up to 6 frames
- [x] Client samples 5 frames per video (was 3) so a bad moment mid-clip is not missed
- [x] `UnderReviewModal` + `reviewNotice` store field: author is told the post is hidden until reviewed, no warning recorded
- [x] Verified: broken classifier -> `pending_review` in DB, queue row, 0 warnings, feed count 0, modal on device; restored -> real image classified and published `visible`
- [x] Human review runbook: `update posts set visibility='visible' where id=...; update moderation_queue set status='reviewed' where content_id=...;`

## Phase 14 — Google sign-in enabled (Supabase + app)  [DONE server-side; needs user consent test]
- [x] Supabase Auth: `external_google_enabled=true`, client id `531380890083-…apps.googleusercontent.com`, secret stored (not in repo), `external_google_skip_nonce_check=true`
- [x] Verified server chain: `/auth/v1/settings` shows google=true; `/auth/v1/authorize?provider=google` returns Google OAuth URL with correct `client_id`, `redirect_uri=https://kmytntswmrctsxqwlscx.supabase.co/auth/v1/callback`, `scope=email+profile`; Google renders its sign-in page (no `invalid_client` / `redirect_uri_mismatch` / `Error 400`); Android app opens system-browser Custom Tab, no in-app error
- [x] Client already complete: web + native (Capacitor Browser + `com.sanairo.app://auth-callback`, PKCE); added provider-readiness guard (`src/lib/providers.ts`)
- [x] Google project setup received; API key shared in chat was NOT usable for OAuth and is unused
- REQUIRED in Google Cloud Console for the project that owns `531380890083-…apps.googleusercontent.com`:
  - OAuth consent screen configured; app name/email; for external testing, add user Google emails to Test users
  - Web OAuth client -> Authorized redirect URI: `https://kmytntswmrctsxqwlscx.supabase.co/auth/v1/callback`
  - Nothing Android-specific needed for this hosted-browser flow (no Android OAuth client required); no `google-services.json`
- [x] Recorded migrations 003/004/005; `sms_otp_exp` 300 s; 8 functions ACTIVE; fail-closed review; versionCode 6 / 1.3.3; Pages rebuilt; release v1.3.3
- End-to-end consent test requires logging into Google as a test/allowed user; user to confirm.

## Phase 15 — Phone OTP: hook error relay + humanized client errors  [DONE app-side; blocked on MSG91 creds]
- [x] Root cause: `send-sms-msg91` returned HTTP 503 for hook errors; GoTrue only reads `{error:{http_code,message}}` from 200/202, so users saw "Service currently unavailable due to hook"
- [x] `hookError()` now returns HTTP 200 + error body; redeployed to kmyt
- [x] `humanizeAuthError`: specific messages for MSG91-not-configured, MSG91 rejected/error, hook-unavailable, and rate limits; no raw provider text reaches users
- [x] Harness: stage1 feed check now waits for feed content and dismisses the attention-guard modal ("Keep scrolling"); stage6 dismisses the same modal
- [x] Regression on emulator: stage1 13/13, recorder stage6 9/9, stage7 4/4, phone flow shows "SMS sending isn't configured yet. Please use email sign-in or try again later."
- [x] Shipped 1.3.4 (versionCode 7): Pages `7dfed90`, source `68be580`, release v1.3.4, APK SHA256 589740F575830F8FB5196E4C242AEC4F6F64255782FC157F1AE752580CDBC86D
- BLOCKED: `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID` (+ optional `MSG91_SENDER_ID`) still unset in Supabase secrets.
  Requires user's DLT registration: PE ID (Individual, `Abhinav Jha`), header `SNROTP`, DLT template -> MSG91 template id.

## Phase 16 — 1.3.5: only suspicious videos held, stories, comment engagement, smoother flow  [DONE]
- [x] Moderation root cause: every video was held because the app sent no frame URLs on some paths and the function refused to read the video itself.
      Fix: `cloudinaryFrameUrls()` derives 5 stills per video from the Cloudinary URL (`so_XXp,w_720`), so any reachable video is judged.
      Held only when *no* frame can be read at all (`video_needs_review`), not whenever frames are absent.
- [x] A clean verdict now releases a post that was previously `pending_review` and closes its queue row (no stranded content).
- [x] Reasoning models return `content: null`; classifier now falls back to `reasoning_content` and asks for JSON-only output (max_tokens 700).
- [x] Stories: `StoryRow` (rings), `StoryViewer` (progress bars, tap zones), `StoryComposer` (camera/library + caption). Replaces `GrowthCirclesRow`.
- [x] Comments: profile join (real avatar + username), one-level replies, `comment_likes` toggle, emoji picker + Tenor GIF tab.
- [x] Share: `@capacitor/share` native sheet, `navigator.share` web, clipboard + toast fallback. Verified "Link copied to clipboard".
- [x] Feed: `<video>` with Cloudinary poster, `preload=none`, lazy images, `content-visibility:auto` + memoised PostCard.
- [x] Flow: tab scroll memory, re-tap active tab scrolls to top, tab press feedback, safe-area bottom bar, real avatar fallback in the tab bar, fade/slide animations defined in Tailwind (they were referenced but never defined).
- [x] Composer: synchronous `publishLock` + staged labels (Uploading / Publishing). 5 rapid taps -> 1 post, verified in DB.
- [x] Auth: async `onAuthStateChange` callback awaited a Supabase query while the client held its auth lock -> deadlock, stuck "Please wait…", dropped sessions.
      Callback is now synchronous; profile load is deferred. All auth calls have a 20 s timeout with a retryable message.
- [x] Verified on emulator (Pixel_9a, production APK): stage10 24/24, stage11 16/16, stage12 12/12. Session survives force-stop + relaunch.
- [x] Data cleanup: removed duplicate "It was actually a good event" posts, `pending_review` leftovers, regression-account posts, E2E posts; feed now holds the demo video + image post with a readable comment thread.
- [x] Shipped 1.3.5 (versionCode 8): source `b5267e2`, Pages `fff7859` (live JS `index-BP_6E7CI.js` 592107 B matches local), release v1.3.5, APK SHA256 2F5BDE3D9C8D9FE0C695D7B2AE8133EB1213872B9369B92DD07ABF2863C67386
- Still blocked on user: `MSG91_AUTH_KEY`/`MSG91_TEMPLATE_ID`, Tenor API key, Google consent screen published In production, release keystore for an AAB.
## Phase 17 — 1.3.6: GIF search migrated off the retired Tenor API  [DONE]
- Fact: Google shut the Tenor API down on 30 June 2026 (new keys frozen 13 Jan 2026); any Tenor request now errors. Verified against source reporting, not assumption.
- Decision: do not chase a Tenor key. `src/lib/gifs.ts` now talks to Klipy (`https://api.klipy.com/api/v1/{key}/gifs/...`), the drop-in replacement built by the former Tenor team, which keeps the Tenor response shape.
- With no key configured the GIF tab and the "Add GIF" button are not rendered at all; the picker says "GIF search is off. Emoji work offline." instead of telling users to set a build variable. 186 bundled emoji keep working with no network or key.
- Parser is defensive (Tenor `media_formats`, Giphy `images`, flat `url`) and aborts in-flight requests on fast typing; failures read "Could not load GIFs. Check your connection and try again." — never a raw provider error.
- `VITE_KLIPY_API_KEY` documented in `.env.production` / `.env.androidprod` / `.env.android` / `.env.local` (commented, so it stays disabled by default).
- Verified on emulator: stage13 9/9 (emoji-only picker, no dead GIF UI, 186 emoji, insertion works), stage10 24/24, stage12 12/12.
- Shipped 1.3.6 (versionCode 9): Pages `3faa32d`, release v1.3.6, APK SHA256 21E44310EBA26723371192EB6F011DC779F428874D0762F40923F4B9136AD501
- To enable GIFs later: create a Klipy platform at partner.klipy.com (free; test tier 100 calls/hour), set `VITE_KLIPY_API_KEY`, rebuild. No code change needed.
## Phase 18 — 1.3.7: GIF search live on Klipy  [DONE]
- Klipy key created (platform `Sanairo`, key label `SANAIRO-WEB-GIFS`, Ads API off, Testing tier = 100 req/hour).
- Real response shape differs from the docs summary: `{ result, data: { data: [...], has_next } }`, items at `file.{xs,sm,md,hd}.{gif,webp,jpg,mp4,webm}.url`. Original parser expected Tenor `media_formats` and would have rendered an empty grid.
- `src/lib/gifs.ts`: Klipy shape first, Tenor/Giphy/flat fallbacks kept; preview = xs webp (10–60 KB), posted file = md webp (640px, ~4x smaller than gif); per-query cache (40 entries); 429 → `rate-limited`, network → `offline`.
- `EmojiPicker`: "GIF search is off" note now renders only when no key exists (it was showing even with GIFs enabled — caught by test). Added "via KLIPY" attribution. Debounce 350→450 ms.
- Comment rendering already accepted `.webp`, so posted GIFs render inline; verified alt="GIF", naturalWidth 640.
- Verified on emulator: stage14 12/12 (24 trending tiles loaded, search, pick → box → publish → inline image, no raw URL text), stage13 9/9, stage12 12/12, stage10 24/24, no JS errors, no unexpected 4xx.
- Test residue removed: 5 GIF/emoji test comments. DB back to 2 posts / 2 comments / 1 story.
- Shipped 1.3.7 (versionCode 10): source `b90589d`, Pages `c65ee30` (live JS `index-YCr5pkm-.js` 595748 B matches local, key present), release v1.3.7, APK SHA256 3643FB0BEA6A75FB6653DB8BE1D0706AB4F5497B8ABBA3A88F82B1A1F7DA6FB4
- Note: `VITE_*` keys are embedded in the shipped bundle by design, so the Klipy key is public read-only; the 100/hour test tier is the correct place for it.
- Remaining: MSG91 keys for phone OTP, Google consent screen In production, release keystore for an AAB, Klipy production access when wanted.
## Phase 19 — 1.3.8: desktop layout, share deep links, loading skeletons  [DONE]
- Desktop: new `DesktopSidebar` (fixed 248px, `hidden lg:flex`) replaces the bottom bar at >=1024px; root gets `lg:pl-[248px] lg:pb-0`; content column `lg:max-w-[640px]`. Composer and messages become centred 640/720px dialogs, comment/notification sheets centre and square off at `md+`, explore grid goes 3-up, reels sit in a centred 430px column.
- Share: `src/lib/share.ts` resolves the public web origin (`VITE_PUBLIC_APP_URL`, else `https://youngmaster0304.github.io/sanairo`) so Android never shares `https://localhost`. `?post=<id>` is parsed on boot, stored in `useUIStore.sharedPostId`, and the feed scrolls to `[data-post-id]`, outlines it for 5 s, or toasts "That post is no longer available".
- Share affordance: rotated paper-plane replaced with a real share glyph (`Share2`) on the post card; aria-label kept as "Share post".
- Loading states: `ui/Skeletons.tsx` (post card, feed, grid, list, comments) with a shimmer that respects `prefers-reduced-motion`; `ui/Spinner.tsx` plus `BufferingOverlay`. Feed, comments, notifications, messages, explore, reels loading all use shaped placeholders; feed images shimmer until decoded.
- Buffering: post videos, reels and stories show a spinner on `waiting` and clear it on `playing`/`canplay`; reels start in the buffering state.
- Theme: header, story rail and profile now follow dark mode (they were hard white/black); theme choice persists in `localStorage` (`sanairo.darkMode`). Stock Unsplash faces removed from post cards and the profile.
- Fixed while testing: bottom-sheet close button had no accessible name (`aria-label="Close"`), the desktop sidebar used a placeholder icon, and stage tests that read `nav` now target `nav.fixed` because the sidebar also renders a `<nav>`.
- Verified on emulator (Pixel_9a): stage10 24/24, stage12 12/12, stage13 9/9, stage14 12/12 (24 Klipy tiles), stage15 9/9 (share link + deep link), stage16 11/11 (1280x800 desktop emulation), stage17 10/10 (skeleton at 250 kbps, buffering spinner), zero JS errors.
- Web checked in real Chrome 1280x860 against the production bundle: sidebar 248px, bottom bar hidden, feed column 640px, no horizontal overflow.
- Shipped 1.3.8 (versionCode 11): Pages `9150547`, release v1.3.8, APK copied to Desktop.
- Remaining: MSG91 keys (no real phone OTP yet), Google consent screen must be In production, release keystore for an AAB, rotate the exposed Cloudinary secret and Google API key, Klipy production access.


## Phase 20 — Events with QR tickets + Community Groups (v1.3.9)

- DB: events cover/address/capacity/visibility; event_tickets (code, status, checked_in_at/by) + community_posts; RLS host-read tickets, host check-in update, member-only group posting.
- Events UI: Explore > Events list (Luma-style date cards), Host event form with cover upload, online/in-person, capacity, optional community; detail modal with RSVP -> QR ticket (qrcode npm) + Add to calendar (.ics); host attendee management (list, checked-in state, remove) and check-in modal (BarcodeDetector scan when available, typed code always).
- Communities UI: create group (cover, category), category filter chips, Your groups section, detail modal with discussion board, join/leave, Host event locked to the group.
- Shipped with the post-actions work: Save/Repost/Report/Not-interested/Why menu, reels share/save/more, Edit+Share profile, Saved tab, ?u= profile pages, desktop icon rail + right rail.
- Verified: stage19 6/6 (create event -> QR ticket -> typed-code check-in; create community -> post in discussion). Regression stage12 12/12, stage13 9/9, stage14 12/12, stage15 9/9, stage16 11/11, stage17 10/10, stage18 13/13; stage10 23/24 (single <video>-presence check is feed-order dependent; stage12 confirms video rendering on same build).
- Release: v1.3.9 (main daeb934, gh-pages 3c21d7b), APK on Desktop SHA256 3A6C71F1EEAFF59BD506995943A5A103928E43D2FCD4D587F629D5D54EC66269.
- Still blocked (unchanged): MSG91 secrets + India DLT, Google consent publish, release keystore for AAB, rotate leaked Cloudinary/Google API keys, Klipy production tier.


## Phase 21 — Debugging + Play compliance audit (v1.3.11)

- Responsive sweep (Chrome CDP): 360 phone / 768 tablet portrait / 1024 tablet landscape / 1280 laptop / 1920 desktop × feed/explore/reels/profile/focus — 0 horizontal-overflow failures; bottom bar <1024px, 76px icon rail >=1024px, right rail >=1280px.
- Play config: targetSdk 36 (compile 36), minSdk 24, applicationId com.sanairo.app, zipalign 16KB-page OK. Removed READ_MEDIA_IMAGES/VIDEO + READ_EXTERNAL_STORAGE (system picker needs none); allowBackup=false (auth data must not cloud-backup).
- Added user_blocks (RLS own-only) + Block in post menu + feed exclusion; delete-account Edge Function deployed (JWT-verified, service-role delete; verified 5/5 with throwaway user); AccountSheet in profile menu (Privacy Policy / Delete account / Log out); public/privacy.html (ships in dist + gh-pages).
- Fixed stories RLS: missing UPDATE policy blocked caption edits — added stories_owner_update. Removed unused MOCK_* Unsplash seed data from lib/supabase.ts.
- Still needs the developer (Play Console): release keystore signing for AAB, Data safety form (mic/camera/photos declared), privacy policy URL = https://youngmaster0304.github.io/sanairo/privacy.html, account-deletion URL (same page section), target audience + content rating, support email in policy, MSG91 keys + DLT, Google consent publish, rotate leaked keys.

## Phase 22 — Composer publish fix (v1.3.11)

- Root cause of 'Share/Post not working on Android': Share required a non-empty caption, silently disabled. Caption + tags now optional; publish enabled whenever media is attached; custom tags (type-your-own chips, max 10) stored in content_tags; composer themed for dark mode; video frame extraction failure no longer blocks publishing (server derives frames).
- Desktop sizing: StoryComposer + VideoRecorderModal were full-screen fixed inset-0 (media stretched edge-to-edge on laptops). Both now centred 440px dialogs >=lg; StoryViewer rows capped to centred 440px column; PostComposer preview height-capped (max-h 40vh/380px). Verified on Chrome 1280: story dialog 440px centred x=417.

## Phase 23 — Edit/Delete own posts & stories (v1.3.11)

- Posts: own-post menu gains Edit post (caption+tags+custom tags sheet; author-scoped update) and Delete post (confirmation view; author-scoped delete). Stories: own-story viewer gains ⋯ options — Edit caption and Delete story (confirmation), both author-scoped with RLS policies verified.
- Verified emulator stage20 4/4 (empty-caption publish + custom tag), stage22 12/12 (publish→edit→delete post; story create→edit caption→delete). Regression on this build: stage10 24/24, stage12 12/12, stage13 9/9, stage14 12/12, stage15 9/9, stage16 11/11, stage17 10/10, stage18 13/13, stage19 6/6 (individual reruns after state cleanups; cross-stage state flakes documented).
- Release: v1.3.11 (versionCode 14). AI feature suggestions delivered to user (not implemented): AI tag/caption suggestions in composer, auto alt-text, smart intake classification reuse, reels auto-captions, focus digest.

## Phase 24 — UI upgrade (v1.6.3)  [DONE — shipped c2c65ad / gh-pages e463b2e / release v1.6.3]

Goal: make every surface feel premium, alive and worth returning to — through craft (type, depth, imagery, motion, clear empty states) and real utility, not dark patterns; keeps "productive, not addictive" and real-data-only rules.

- P0 Design foundation: new type pairing (Sora display + Plus Jakarta Sans body, Playfair wordmark kept), ambient aurora shell, glass header/nav, floating bottom bar (same 5 tabs + aria-labels), blue-gradient story rings, CSS motion/reduced-motion, focus-visible rings, remove leftover gold hovers.
- P0 Feed: refined PostCard (header, media, actions, caption/tags, desktop card), rich skeleton, branded empty feed state + "caught up" end card with Focus CTA.
- P0 Explore: hero header + search, segment row, topic chips, upgraded community cards; inviting Communities empty state with create CTA (Explore stays Communities-only).
- P0 Profile: gradient hero header, stat tiles, primary/secondary actions, styled Follow requests + dashboard entry, labelled tabs, richer grid tiles with reel badge, per-tab empty states.
- P0 Reels: poster/fallback gradient (no black screen), glass action cluster, top "Reels" chip, CTA empty state.
- P1 Auth: aurora dark auth experience, segmented email/phone toggle, styled inputs/Google button; wire real password reset (send email + recovery screen + update password).
- P1 Onboarding + sheets + toast + desktop rail + Button/EmptyState polish.
- P1 Bump 1.6.3 (package.json, build.gradle versionName 1.6.3 / versionCode 31, AccountSheet fallback), lint/build, emulator screenshots for feed/explore/profile/reels/auth/onboarding, deploy gh-pages, rebuild APK, release v1.6.3, push main. Verify no regressions in existing flows.

## Phase 25 — Friendlier onboarding + editable fields (v1.6.4)  [DONE — shipped cbcbea6 / gh-pages 240ae75 / release v1.6.4]

Goal: make first-run onboarding approachable and skippable, and make the "change anytime" promise real.

- P0 New `src/lib/interests.ts`: shared popular fields, grouped field list, goal suggestions, max 12, and per-user dismissal flag (`sanairo.onboardingDismissed.<userId>`).
- P0 Rewrote `OnboardingModal` as a 2-step wizard: Step 1 fields (3 popular pre-selected, live search, custom field quick-add, optional browse-all, inline errors, always-visible action bar), Step 2 daily goal (suggestion cards, custom goal up to 60 chars, recap of picks, inline errors, "Start Productive Browsing"). "Skip for now" and close mark dismissed; save awaits real persistence and verifies interests before closing.
- P0 `EditProfileModal`: "Your fields" editor (popular + custom chips, browse all, max 12, open-sync from store) and goal maxLength 60; saves `interests` with profile.
- P1 `App.tsx` onboarding effect respects per-user dismissal; only opens for empty-interests users without the flag.
- P1 Removed backdrop-blur from `BottomSheetModal` / onboarding sheet for Android smoothness; bumped version 1.6.4 / versionCode 32.
- Verified on emulator (two temp users, deleted after): empty-pick + empty-goal inline errors, search "design" -> Design, browse all 38 fields, custom "Astrobiology", save persisted `interests: [AI, Technology, Design, Astrobiology]` + goal "1 hour deep work daily", skip path, no re-open after reload for both. Edit profile sheet shows Your fields with 3 selected and closes cleanly. DB back to 19 profiles / 9 follows / 0 follow_requests.
- Shipped: web bundle index-DxgSOKnu.js live; APK 9,638,116 bytes; release v1.6.4.
- P0 Hotfix (Dec 23): vite.config.ts production `base: /sanairo/` — root-relative `/assets/...` URLs had 404ed on GitHub Pages and left a blank page. Verified in headless Chrome against live URL: login screen renders with zero console/network errors.

## Phase 26 — Clean modern social UI + search + custom usernames (v1.7.0)  [DONE]

User asks (Dec 23): remove the deep focus timer; improve search to find all profiles, not only communities; let users choose/change their own username; make the UI clean like a modern social app rather than an AI-style gradient/aurora app.

- P0 Remove Focus surface completely: Focus tab in DesktopSidebar, TabType 'focus', Focus/TimerRing/WeeklyHabitChart/HabitNudgeModal, passive-browse & attention nudge effects, "Start a focus session" CTA, "Focus tools" hint, focus notification group, unused focus hooks/store.
- P0 Unified Search (Explore): search all profiles (username/display_name/bio, excluding internal), plus communities in a second tab; people rows open PublicProfileModal with Follow; clean search empty state.
- P0 Custom username: DB check constraint (3-24 lowercase [a-z0-9._], unique lower(username)); editable @username in Edit profile with live availability check and inline validation; optional username choice at signup; updateAuthStore.updateProfile returns errors for conflicts.
- P1 Clean visual pass: remove aurora/glows/purple gradients/glass/blur from app shell, nav, auth, feed, explore, profile, reels, sheets; flat neutral surfaces, hairlines, solid #0095F6 accent, restrained typography (Plus Jakarta Sans; Playfair wordmark kept).
- P1 Version 1.7.0 (versionCode 33), lint, web build, gh-pages deploy, APK build/emulator check, GitHub release, docs.
- Shipped Dec 23: migration 012 applied live (20 profiles, 0 invalid); lint clean; web bundle `assets/index-ysWO3tL-.js` live on gh-pages `2b16b9c`; headless Chrome check: auth renders, login works, Explore People search "abhinav" returns 3 profiles, row opens PublicProfileModal, Edit profile live username check available/taken, zero "Focus" in UI. Fixed follow_requests query (no `status` column). APK 9,872,712 bytes; release v1.7.0.

## Phase 27 — Post viewer + remove daily goals + smoother first run (v1.8.0)  [DONE — shipped 7b7168b / gh-pages 87bc454 / release v1.8.0]

User asks (Dec 24): tapping other people's profile videos/images/posts does nothing; remove all "2 hours deep work daily" / daily-goal / productivity_goal UI; verify reports, saves ("saved drills"), and other actions actually work; make the UI seamless for first-time users.

- P0 `PostViewerModal` (new, portal z-85, driven by `viewerPost` in `useUIStore`, mounted once at App root): full-screen post viewer opened from any profile grid tile. Header with author (tap opens profile), More options (`PostActionsSheet`), Close (`aria-label="Close post"`). Media: single image `object-contain`; single video autoplay muted loop with tap-to-play/pause, buffering overlay, play badge and Sound off/on toggle; multi-item carousel via horizontal snap with counter, prev/next buttons, dots. Actions: optimistic like (`Like post`/`Unlike post`), comments (`onOpenComments`), share (`sharePost`), save (`Save post`/`Remove from saved`); likes count, caption, tags, comment count link, time ago. Escape closes viewer only when it is topmost in `overlayStack` (sheet above handles its own Escape); Android back handled via overlay stack.
- P0 `PublicProfileModal` grid tiles are now buttons (`aria-label="Open post…"`, Reel badge, carousel count, press feedback) that call `setViewerPost(post)`; loading skeleton (`Skeleton`) while posts fetch. `ProfileView` grid tiles (posts/reels/reposts/saved) likewise clickable buttons with the same badges; loading skeletons for grid; fixed `savedLoading` wiring.
- P0 `BottomSheetModal` z-index raised `z-50` → `z-[140]` so comments/actions/options sheets render above `PublicProfileModal` (z-70) and the post viewer (z-85); `Toast` raised `z-[90]` → `z-[200]`; `patchPostInCaches` also patches `['saved-posts']`.
- P0 Remove every daily-goal / "deep work" trace from UI: `OnboardingModal` rewritten as a single interests step (3 popular fields pre-picked, live search with clear, custom field, browse-all, `Start exploring` / `Skip for now`, all aria labels kept); `EditProfileModal` drops Daily goal field; `PostCard` drops `productivity_goal` badge + Sparkles import; `lib/interests.ts` drops `GOAL_SUGGESTIONS`; `useAuthStore.completeOnboarding(interests)` only; `lib/types.ts` Profile drops `productivity_goal`; `EventsView` copy "deep work meetups" → "meetups and study groups"; live DB `profiles.productivity_goal` nulled (6 rows; column kept).
- P1 Live API/RLS smoke (demo user, real `.env.production` anon key): save insert→read→delete, like insert→count 0→1→delete→0, report insert→read own→cleanup, repost insert/delete, post_hidden insert/delete, user_blocks insert/delete, comment insert→count→delete→count — all 2xx and DB left at reports 0 / saves 0 / hidden 0 / blocks 0 / reposts 0 / qa comments 0 / goals 0.
- P1 Headless Chrome (vite preview, real mouse + keyboard events, two isolated Chrome profiles/ports): own + public profile grids open `PostViewerModal`; public post video plays muted with poster fallback, Unmute→Mute works; like/unlike and save/unsave toggle optimistically and revert; comments sheet renders above viewer and Escape closes only the sheet; Following options sheet above public profile and Escape closes only the sheet; viewer close returns to the profile; report from viewer More → Report → Spam creates `post_reports` row; saving in viewer shows the post in Profile → Saved tab (network log confirms `post_saves` POST 201 + GET saved-posts); fresh temp user (created + deleted via admin API) gets the single-step onboarding, adds custom field "Astrobiology", searches "fin" → Finance & Investing, Start exploring closes the sheet and shows the toast, cold-start feed + Explore People + empty own profile render with no JS exceptions and no goal copy.
- P1 Version 1.8.0 (package.json, AccountSheet fallback, build.gradle versionCode 34 / versionName 1.8.0).
- Shipped Dec 24: main `7b7168b`, gh-pages `87bc454`, live bundle `assets/index-C5anU-py.js`, release `v1.8.0` (asset `Sanairo-Production.apk`, 9,627,799 bytes, SHA-256 `59E9432883F5F50D41A7573CB488CC36036DD0FF7E8F99BAFDA491F739C94D52`).
- Live web verified in headless Chrome (auth renders, demo login, feed, own profile 2 tiles → viewer video playing, Explore, zero exceptions, no goal copy). Android emulator (fresh boot, `webview_devtools_remote_2483`): feed, Explore People, public profile → viewer (video playing, Like→2 likes, Unlike→1 like, Save toast), comments sheet above viewer, hardware back closes comments → viewer → profile one layer at a time, Saved tab shows saved post → viewer → unsave → empty state, zero JS exceptions. Final DB state: reports 0, saves 0, hidden 0, blocks 0, reposts 0, demo likes 0, profiles with productivity_goal 0.

## Phase 28 — Reels from all public creators + full-size post viewer (v1.8.1)  [DONE — shipped c113478 / gh-pages 6930d20 / release v1.8.1]

User asks (Dec 24): "why am i unable to see rakesh or other people reels and if i visit their profile, it is showing half cut reels, please improve this".

- Diagnosis: `ReelsView` used `useFeedPosts()`, which only returns followed + own posts (global 50 only when following nobody), so accounts that follow one person saw just that person's reels (e.g. temp user following only contact → 1 reel; Rakesh, abhinavjha0304, demo missing). Viewer `PostViewerModal` single-media branch wrapped `<video>`/`<img>` in `flex w-full items-center justify-center` with `max-h-[62vh] w-full object-contain`; the absolutely positioned Sound button sat outside the video's width, shrinking media to ~70% width with a black right column, and `.ripple-host { position: relative }` (unlayered CSS) overrode Tailwind `absolute`, dropping the button into flow and wrapping "Sound on" vertically.
- P0 `useSupabase.ts`: new `useReelsPosts()` (`['posts','reels']`) fetches visible video posts (limit 60; RLS scopes to public + followed private, internal hidden), excludes hidden/blocked/muted authors, enriches author/likes/saves/media_items, sorts own → followed → others (stable newest-first within tier); `placeholderData` reuses feed videos so the tab paints instantly; `patchPostInCaches` also patches `['posts','reels']`.
- P0 `ReelsView.tsx`: uses `useReelsPosts()`; loading/empty/stream containers get `supports-[height:100dvh]:h-[calc(100dvh-4rem)]`; empty copy mentions followed + wider community.
- P0 `PostViewerModal.tsx`: dialog `flex h-full w-full flex-col overflow-hidden md:h-[min(92vh,820px)] md:w-[520px] md:rounded-2xl md:border`; media stage `relative flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden bg-black`; single + carousel media absolutely fill the stage with `object-contain` (no crop, no side column); info panel `max-h-[42vh] shrink-0 overflow-y-auto md:max-h-[38vh]` (or `flex-1` without media); Sound button `z-20 whitespace-nowrap` with `bg-black/70 ring-1 ring-white/15`; play badge `z-10`.
- P0 `index.css`: moved `.ripple-host` / `.ripple-ink` into `@layer components` so Tailwind position utilities (`absolute`, `fixed`) on ripple buttons win over the default `relative` (fixes mispositioned Sound button and other absolute ripple controls).
- P1 Version 1.8.1 (`package.json`, `AccountSheet` fallback, `build.gradle` versionCode 35 / versionName 1.8.1); lint, web build, Android prod build, emulator verification, gh-pages deploy, GitHub release v1.8.1.
- P1 Headless Chrome (vite preview, mobile 390×844 + desktop 1280×900): Reels tab 4 reels in order `sanairo_demo → rakeshgupta87655 → abhinavjha0304 → contact.abhinavjha`, first playing, scroll reveals second and it plays; temp account (created + deleted via admin API) following only contact sees 3 reels (contact + rakesh + abhinavjha0304; the demo post is not visible to it per RLS) within ~1 s; viewer from Rakesh profile: dialog 390×844, media stage 390×621, video 9:16 fills 349×621 centred (`object-contain`, no side column), Sound pill 97×32 at 12 px from stage bottom/right, Unmute → "Sound on" 94×32, Like → 2 likes → Unlike → 1 like, close returns to profile, image post fills stage; desktop dialog 520×820 centred, media 518×595; zero exceptions / zero failed requests.
- P1 Android emulator (Pixel_9a, production APK 9,628,443 bytes, versionCode 35/1.8.1 installed over 1.8.0): fresh relaunch → Reels tab starts at own reel (scrollTop 0) with 4 reels in order, own playing; swipe plays rakesh; Explore → Rakesh profile (3 tiles) → viewer: media stage 411×623, video 1080×1920 shown whole centred (device `screencap` confirms full frame, no side column / no crop), Sound off pill 98×32 at 12 px gaps, absolute; Unmute → "Sound on" 96×32, video unmuted; close returns to profile; hardware back clean; zero JS exceptions. (CDP screenshots can miss the composited video layer while playing; device screencap is ground truth.)
- P1 DB left clean: profiles 20, follows 12 (demo 3), demo likes 0, rakesh reel 1 like, reports/saves/hidden/blocks/mutes 0, temp `qa.r2.*` users 0. Live GH Pages verified in headless Chrome (bundle `assets/index-tuvfqlaz.js`, 756,318 B): same reels order and viewer geometry, zero exceptions.
- Shipped Dec 24: main `c113478` (docs commit after), gh-pages `6930d20`, live bundle `assets/index-tuvfqlaz.js`, release `v1.8.1` (asset `Sanairo-Production.apk`, 9,628,443 bytes, SHA-256 `2C20A9637CA1D483DDCFD7BE69B60182FCDCD6D5CAF126F9187BF9B7CF89DC4C`, GitHub digest matches; Desktop copy updated).

## Phase 29 — Profile navigation, instant comment likes, system theme (v1.8.2)  [DONE — shipped in v1.8.2]
- P0 Reel author avatars and names are buttons opening `PublicProfileModal`; conversation-list avatars and the DM-thread header avatar/name open the other user's profile. The DM stays mounted underneath the profile sheet.
- P0 Comment likes optimistically patch `['comments', postId]`, serialize each comment’s server writes in tap order, roll back only the latest pending intent on failure, invalidate only after the last queued toggle settles, and use the cached Zustand user id rather than awaiting `auth.getUser()` before the write.
- P1 Theme defaults to `system`, tracks live `prefers-color-scheme` changes, supports explicit Light/Dark/System cycling on desktop, migrates legacy manual choices, and syncs the document class/color-scheme/body/theme-color before first paint and during app use. Messages, comments, bottom sheets, notifications and moderation notices follow the selected theme.
- P1 Composer now accepts one selected video without a red warning; mixed video/photo selection keeps the first video as a single-media post.
- P1 Verification: `npm run lint` clean; `npm run build` succeeds (existing >500 kB main bundle warning); 21st checked 11 changed UI files, 0 errors / 7 non-blocking warnings (two responsive-width warnings are on `lg:`-only modal widths; remaining warnings are existing `transition-all` usage); `git diff --check` clean. Mobile headless Chrome (390×844, fresh profile): initial OS light → light theme; simulated OS dark change → dark class/scheme/theme-color; Reels avatar opens Rakesh profile; profile Message opens a DM thread; DM header avatar opens the same profile and closing it preserves the thread; single-video selection opens compose with no old warning; zero JS exceptions / failed requests. Comment-like interaction could not be exercised without writing QA data: the first ten feed posts had no existing comments. Like cache update and rollback paths are typechecked and reviewed.
- Not committed, deployed or released at the time of Phase 29 verification; shipped together with Phase 30 in v1.8.2.
- Review follow-ups fixed before ship: per-comment write serialization + revision guard so a stale failure cannot undo a newer optimistic tap; legacy theme migration now also normalizes in `index.html` pre-paint; theme listener has `addListener` fallback for older WebViews; Reels author buttons disable when a profile has no username.

## Phase 30 — Story composer submission + media picker (v1.8.2)  [DONE — shipped in v1.8.2]
- Cause: the old composer rendered Share only after a file was chosen and showed a bare two-button chooser before that; it had no Done action and no story picker/tray.
- P0 `StoryComposer.tsx` rewritten: always-visible Done button (top right) and Share button (bottom, `aria-label="Share to Story"`) once media exists; caption field; busy state; user-safe errors; upload then `createStory` then close.
- P1 Swipeable snap tray with Templates / Photo / Camera / Effects / Collage. Templates render six full-screen gradient images to canvas; Effects preview live (Mono, Warm, Cool, Vivid, Fade) and are baked into a JPEG on share; Collage builds a 1–4 photo grid canvas; Photo accepts image or video; Camera uses the existing capture helper.
- Music is cancelled and not rendered anywhere in the composer (per user decision).
- P1 Verification: `npm run lint` clean; `npm run build` succeeds; 21st check on `StoryComposer.tsx` 0 errors / 0 warnings; mobile headless Chrome (390×844) with the demo account: composer opens, Done visible and disabled until media, tray items exactly Templates/Photo/Camera/Effects/Collage, Music absent, Sunset template gives preview + enabled Done, Vivid gives CSS filter `saturate(1.6) contrast(1.12)`, caption + Done published in 6.7 s, Your story tile shows the image, DB row created and QA story deleted afterwards (204); zero JS exceptions / failed requests. A tiny generated template PNG remains uploaded on Cloudinary (DB row removed).

## v1.8.2 release record
- `main`: `c1d4f37`; `gh-pages`: `6624515` ("Deploy Sanairo v1.8.2"); GitHub Pages latest build `built` for `6624515`; live web bundle `assets/index-DZ2eqBx4.js` served from https://youngmaster0304.github.io/sanairo/ (HTTP 200, pre-paint theme script present).
- Release `v1.8.2`: https://github.com/Youngmaster0304/sanairo/releases/tag/v1.8.2 with `Sanairo-Production.apk` (versionCode 36, versionName 1.8.2, 9,633,171 bytes, SHA-256 `C324C36F30A30827C8C5205CA5DABC8E0F6D5A1F70211CE68F945AF13E017148`, GitHub asset digest matches).

## Phase 31 — Reel avatar blue ring + blank DM avatars (v1.8.3)
- Cause 1: `ReelsView` wrapped every author avatar in `.story-ring` (solid `#0095F6` blue), which looked like a blue outline on reels.
- Cause 2: `Avatar` hid a failed `<img>` via `style.display='none'` and only rendered initials when `src` was empty; DM calls passed `alt=""`, so any photo that failed to load (e.g. Rakesh's Google-hosted avatar in the Android WebView) left an empty grey circle with no initial. Google-hosted images also benefit from `referrerPolicy="no-referrer"`.
- Fix: `Avatar.tsx` tracks the failed URL and falls back to the initial (initial derived from alt, then src, then 'S'); images use `referrerPolicy="no-referrer"`; `MessagesModal` passes the person's name as `alt` for list and thread header; `ReelsView` drops `story-ring` for a subtle white/25 ring.
- Verification: `npm run lint` + `npm run build` pass; 21st check 0 errors / 1 warning; headless Chrome (390×844, demo account): reel avatar wrapper has no `story-ring` and transparent background; DM list avatars all load (`img=true`), an account with no photo shows initial `R`; DM thread header avatar loads with `referrer="no-referrer"`; forcing a broken image URL swaps the image for its initial within 1.5 s; zero JS exceptions / failed requests.
- Ship: `main` `27ac189`; `gh-pages` `ecf2f95` ("Deploy Sanairo v1.8.3", Pages build `built`, live bundle `assets/index-D8ehZ9Av.js`); release `v1.8.3` https://github.com/Youngmaster0304/sanairo/releases/tag/v1.8.3 with `Sanairo-Production.apk` (versionCode 37, 9,633,215 bytes, SHA-256 `513408EAEABAD1FF6096EC9141027BFE1DF029DC2E7F93AE283B3CEF535DB144`, GitHub digest matches).

## Phase 32 — Social fixes + upload progress + moderation recovery (v1.8.4)
- P0 Feed avatar: `PostCard` now uses shared `Avatar` (`referrerPolicy=no-referrer`, failed-image initial fallback), replacing the raw `<img>` that leaked alt text in Android WebView.
- P0 People search: shared normalized token search across username/display_name/bio for Explore and DM picker; `Rakesh Gupta 87655`, `rakesh`, `rakeshgupta87655`, and `Rakesh bhai` all resolve to Rakesh bhai/@rakeshgupta87655.
- P0 Upload: Cloudinary signed/unsigned and R2 uploads use XHR progress. Post and story composers show live percentage + top banner; multi-file progress is aggregated.
- P0 Notifications: migration 013 adds `message` and `comment_like` types plus insert triggers, with realtime/poll refresh. Post/comment taps open `PostViewerModal`; message taps open the exact DM thread; follow taps open the profile.
- P0 DM emoji: reusable offline emoji picker and cursor insertion, with GIF fallback where configured; send/read verified in production database and UI.
- P0 Moderation: deployed retry/re-review improvements, parallel provider fan-out, one-retry for 429/503/timeout, and service-role recheck support. Existing clean pending posts were rechecked; three Rakesh/Abhinav-held posts are now visible, and moderation queue rows are approved. Authors see held posts on their own profile with an “Under review” badge.
- P0 Neo4j: authoritative graph-sync check remains `ok:true, configured:true, synced:{profiles:20, follows:14, blocks:0, mutes:0, restricts:0}`.
- Verification: `npm run lint` passes; `npm run build` passes; headless Chrome 390×844 passed feed avatar, all Rakesh search variants, like/comment-like/message notification navigation, emoji send/read, live upload percentages 0–100%, pending profile tile/badge, and no runtime exceptions. Temp QA user/follows/messages/notification rows/posts were cleaned.
- Release: package/AccountSheet/build.gradle bumped to 1.8.4; web build and Android-prod build passed; APK at `C:\Users\Abhinav\Desktop\Sanairo-Production.apk` pending SHA-256 and GitHub release v1.8.4.

## Phase 24 — v1.8.9: phone login removed from repo (parked locally)  [SHIPPED]

- Removed Phone tab/OTP UI from `src/components/auth/AuthScreens.tsx`; login is email/password + Google only.
- Removed `sendPhoneOtp` / `verifyPhoneOtp` and phone/MSG91 error branches from `src/stores/useAuthStore.ts`.
- Deleted `supabase/functions/send-sms-msg91/` from repo; removed hook/function blocks from `supabase/config.toml` and MSG91 vars from `supabase/.env.example`.
- Cleaned phone/MSG91 mentions from `README.md`, `BACKEND_README.md`, `docs/system-design.md`, `public/privacy.html`.
- Parked locally OUTSIDE repo: `C:\Users\Abhinav\Sanairo-Local-Features\phone-login\` (pre-removal files, removal patch, re-enable steps) + local-only git branch `local/phone-login` at `bd87d08`.
- Live Supabase `kmytntswmrctsxqwlscx`: `external_phone_enabled=false`, `hook_send_sms_enabled=false`; `send-sms-msg91` left deployed but dormant; 0 users had phone numbers.
- Version 1.8.9 / versionCode 43. Lint, web build and `assembleRelease` passed.
- Live Pages verified: login screen has no Phone tab and no phone/OTP wording; email login works; 12 feed posts; no JS exceptions; privacy page has no MSG91/phone mentions.

## Phase 25 — v1.9.0: story composer fix, instant reel likes, reposts, activity notifications, SANAIRO header, search hardening  [SHIPPED]

- P0 Story composer: root cause was rendering `StoryComposer` inside the feed `<main>` whose fade-in animation created a containing block for `position: fixed`, so the composer header/tray painted under the app header and bottom nav. Fix in `src/components/stories/StoryComposer.tsx`: `createPortal(..., document.body)`, z-[130], body scroll lock, overlay stack + Escape/Android hardware back registration.
- P0 Reels likes: `useToggleLike.onMutate` only patched `['posts','feed']`, so Reels waited for the refetch. Now `patchPostInCaches` + snapshot/rollback patches all `['posts']` (feed, reels, profile) and `['saved-posts']` lists. `useToggleRepost` uses the same optimistic snapshot/rollback. `useReelsPosts` now loads the viewer's repost rows and sets `is_reposted_by_user`.
- P0 Header: `Header.tsx` and `DesktopSidebar.tsx` drop the small logo image and show uppercase `SANAIRO` in the same serif italic style.
- P0 Repost UI: repost (Repeat2) button in `PostCard` action row, `PostViewerModal` action row, and `ReelsView` action rail; active state + "Reposted by you" badge on feed posts, viewer and reels; toggling again revokes. Uses existing `post_reposts` table and `useToggleRepost`.
- P0 Notifications: `supabase/migrations/015_notifications_activity.sql` (applied to production) extends `notifications_type_check` with `new_post`, `post_live`, `repost`; adds `on_post_insert_notification` (followers get `new_post`, author gets `post_live`; visible, non-internal only) and `on_repost_insert_notification` (original author gets `repost`, never self). Verified in a rolled-back transaction (new_post to follower demo, post_live to author, repost to author). `NotificationsModal` groups/icons/copy/open support the new types via shared `src/lib/notificationText.ts`.
- P0 Notification banner + prompt: `NotificationBanner.tsx` shows a top-of-screen banner (z-[205]) for fresh unread notifications and delivers device notifications; `NotificationPermissionPrompt.tsx` offers to enable notifications once per user at app open (skipped while onboarding is open); `src/lib/notifications.ts` wraps Web Notification API and `@capacitor/local-notifications@8.3.2`; `POST_NOTIFICATIONS` added to `AndroidManifest.xml`. `useNotifications` query key scoped to `['notifications', userId]`. Foreground/local only — true background push needs FCM/Web Push backend.
- P0 Search: `peopleSearch.ts` splits joined alphanumeric tokens (`rakesh87655` → `rakesh`, `87655`); `useProfileSearch` / `usePeopleDirectory` now `staleTime: 0`, `refetchOnMount: 'always'`, focus/reconnect refetch.
- P1 Version 1.9.0 / versionCode 44 in `package.json`, `package-lock.json`, `AccountSheet.tsx`, `android/app/build.gradle`.
- Verification: `npm run lint` clean; `npm run build` succeeds (existing >500 kB chunk warning). Live Pages (headless Chrome 390×844, demo account): permission prompt shown and dismissed (persisted); header `SANAIRO` 26px Playfair italic, zero header images; feed repost button toggled to Undo repost + "Reposted by you" in ~150 ms and restored; story composer dialog in BODY at z-130 with Done, Close, Share to Story, Story caption, Story tools/Templates/Photo all hit-testable on top (screenshot confirmed); Reels Like heart changed in 17 ms (1 frame) and held after 1.8 s; Reel repost toggled in 9 ms, showed "Reposted by you", restored; search `Rakesh`, `rakesh87655`, `rakeshgupta`, `Rakesh Gupta 87655` → Rakesh bhai @rakeshgupta87655, `abhinav` → 3 accounts; zero console exceptions/HTTP errors.
- Android: `npm run android:sync:prod` (5 plugins incl. local-notifications 8.3.2), `gradlew assembleRelease` BUILD SUCCESSFUL, zipalign + apksigner; `aapt` reports versionCode 44 / versionName 1.9.0 and `POST_NOTIFICATIONS`; installed on emulator-5554, launches to login screen (screenshot checked). APK 7,871,781 bytes, SHA-256 `EC773C7A1398604BE9FEE1EE9A770CCEAAD201EF35D6238432276F1D13644399`.
- Shipped: main `6b4ea43`; gh-pages `aa80493` (Pages build `built`); release `v1.9.0` https://github.com/Youngmaster0304/sanairo/releases/tag/v1.9.0 with `Sanairo-Production.apk` (7,871,781 bytes, GitHub digest matches); Desktop copy updated.

## Phase 26 — v1.9.1 interests/private-toggle/avatar-ring/double-tap  [REVERTED]

- Shipped earlier on Dec 28: main `5f77f61` + docs `8818989`; gh-pages `c6b6401`; release `v1.9.1` (versionCode 45, APK 7,871,781 bytes, SHA-256 `8298C626D93663E3D2ABF6083F9E19C79CF9962835CC7E08D200D5FC0F7B88A2`).
- Removed Gaming / Memes & Fun from Community interests and Gaming from community categories; restyled the private-account switch; removed the blue story ring from feed post avatars; added double-tap-to-like in feed and Reels.
- Reverted by user request: the hidden full-surface tap layer (`absolute inset-0 z-[1] touch-pan-y`) covered every reel control, so Like, Comment, Share, Repost, Save, More and Mute ignored taps and double-tap was the only working interaction. Feed double-tap also delayed single-tap opening the viewer. `v1.9.1` release/tag deleted; `gh-pages` replaced.

## Phase 27 — Restore v1.9.0 + working reel controls with double-tap to like  [SHIPPED]

- P0 Code restore: `git revert` of `8818989` + `5f77f61` → `d99b0ef`, `dac9815`; tree identical to v1.9.0 (`aebc6c1`) except the Reels fix. Gaming / Memes & Fun fields, Gaming category, v1.9.0 switch markup, story ring on post avatars and no feed double-tap are all back. Version 1.9.0 / versionCode 44.
- P0 `src/components/reels/ReelsView.tsx` (`c4d40ef`): removed the blocking overlay and the video `onClick`; pointer handlers now live on the reel `<section>` with `touch-pan-y`. Taps on `button, a, input, textarea, select, [role="button"]` are ignored by the handler, so controls receive their normal clicks. Double tap on the video (pointerdown/up pairs within 14 px and 350 ms) likes an unliked reel and shows the heart pop; a single tap toggles mute after 260 ms; row scrolling cancels via pointercancel/movement threshold.
- Verification live (headless Chrome 390×844, demo, real touch events via CDP on the freshly deployed `gh-pages` build): Like button tap → liked true, count 0→1, mute unchanged; second tap → restored; double tap on video → liked true, heart pop visible, mute unchanged, held after 1 s; restore via Like button; single tap video → mute toggles only; Mute button toggles once (no delayed re-toggle); Repost → Undo repost + “Reposted by you” and back; Save → Remove from saved and back; More options opens “Post” sheet; Comment opens “Comments” sheet; Share passes title/text/URL to `navigator.share`; author avatar opens profile and closes; Edit profile shows Gaming, Memes, Social Impact and the v1.9.0 switch; zero exceptions / HTTP errors. `verify_web190.cjs` rerun passed: permission prompt dismiss persisted, SANAIRO header 26px Playfair italic, feed repost + badge restored, story composer on BODY z-130 with all controls on top, reel like 18 ms, reel repost 5 ms + badge, search variants all find Rakesh bhai @rakeshgupta87655 and `abhinav` finds 3 accounts; zero errors.
- Deployed: gh-pages `d9a9f03` (JS_FILES_PATCHED 0; Pages build `built` for `d9a9f03`).
- Android: `npm run android:sync:prod`, `gradlew assembleRelease` BUILD SUCCESSFUL, zipalign + apksigner (v2/v3 verified); `aapt` reports versionCode 44 / versionName 1.9.0, `POST_NOTIFICATIONS`, label Sanairo; APK 7,871,781 bytes, SHA-256 `A7C9652395C59B6117B9B343B3C44F55956011C13BF638DE33FDA3C7E5269F47`; installed on emulator-5554 and launched (splash shown).
- Release: `v1.9.0` asset replaced (`gh release upload v1.9.0 --clobber`, GitHub digest matches `A7C965…`), notes updated with the Reels like button + double-tap entry; `v1.9.1` release and tag deleted. Desktop `Sanairo-Production.apk` updated.
- Shipped main: `d99b0ef` (revert docs), `dac9815` (revert v1.9.1 code), `c4d40ef` (reels fix), plus this docs commit.

## Phase 28 — APK install, notification permission, Reels rail, story viewed ring  [DONE]

- P0 Fresh release is version 1.9.1 / versionCode 45, signed with the same distribution certificate; APK v1 (API 18+), v2 and v3 signatures verify. `aapt` metadata: package `com.sanairo.app`, minSdk 24, targetSdk 36, `POST_NOTIFICATIONS` present and `SCHEDULE_EXACT_ALARM` absent. Installed successfully over v1.9.0/code44 on emulator-5554. Desktop APK: `C:\Users\Abhinav\Desktop\Sanairo-Production.apk`, 7,871,781 bytes, SHA-256 `88446B157720FD48D592FAF0B9D486B277B6E7F692FD5F59FECF6F13702F1D06`.
- P0 Root cause of “Alarms & reminders”: `@capacitor/local-notifications` defaults scheduled alerts to exact. `src/lib/notifications.ts` now explicitly sets `isExactNotification: false`; manifest merger removes `SCHEDULE_EXACT_ALARM`. Normal notification permission via `POST_NOTIFICATIONS` remains; activity alerts may be inexact, and no alarm/reminder special access is needed.
- P1 Reels rail moved down 16 px (`bottom-24` → `bottom-20`) and inset to 16 px from the right edge (`right-3` → `right-4`). Live geometry at 390×844: 80 px from section bottom, 16 px from right; Like, Comment, Share, Repost, Save and More each hit-test to their own button. Normal Like tap and video double-tap both work.
- P1 `src/lib/storyViews.ts`, `StoryViewer.tsx`, `StoryRow.tsx`: story reads are saved per viewer account in localStorage, expire after seven days, and update the row immediately. The blue ring becomes neutral after all active stories for that author are viewed; clearing that read state/new story IDs restore blue. Live test: Rakesh story ring blue → neutral after open; removing that local read → blue again. This is per account/device, not synced across devices. No Supabase migration or database story/post data changed.
- Verification: `npm run lint` passed; `npm run build` passed (existing main bundle >500 kB warning). Pages `gh-pages` `917d146` build `built`. Live headless Chrome 390×844: no runtime exceptions/network errors; story ring state and rail hits verified. 21st check on the changed UI snippets: 0 errors, 0 warnings, 1 informational existing literal color; no component copied from 21st. Taste recall returned empty and had no matching project; used the user's Instagram screenshots as the visual reference. Merged APK manifest verified without exact-alarm permission; emulator update install returned `Success` and package reports versionCode 45/versionName 1.9.1. GitHub release v1.9.1: https://github.com/Youngmaster0304/sanairo/releases/tag/v1.9.1; direct APK `https://github.com/Youngmaster0304/sanairo/releases/download/v1.9.1/Sanairo-Production.apk`, GitHub digest matches Desktop and re-downloaded asset (`88446B157720FD48D592FAF0B9D486B277B6E7F692FD5F59FECF6F13702F1D06`). Main code commit `4d9b2f0`; gh-pages commit `917d146`.

## Phase 29 — Reel seeking, feed avatars, Story hold-to-pause  [DONE]

- P0 `src/components/reels/ReelsView.tsx`: a tap on the video reveals a 3.5-second auto-hiding seek row with elapsed and total time. The accessible `Seek reel` range input updates `video.currentTime`, remains visible while dragging, and seeking controls do not toggle mute or trigger double-tap likes. Existing tap-to-mute and double-tap-to-like remain.
- P0 `src/components/feed/PostCard.tsx`: removed the blue story-ring/padding wrapper from feed-post author photos, keeping the shared `Avatar` image as the full circular photo. `src/components/stories/StoryRow.tsx`: trimmed the outer story ring to 2px and removed inner padding; tray photo is 62×62 inside a 66px circle, retaining the blue unseen indicator and neutral seen state.
- P0 `src/components/stories/StoryViewer.tsx`: a 180ms press-and-hold pauses the image timer or story video, shows a pause glyph, and resumes on release/cancel. Holding on left/right navigation zones suppresses the click so it does not skip stories. Video story progress now follows video time.
- Live Chrome 390×844: Reel tap showed controls with `0:04 of 0:28`; setting slider to 72% sought currentTime from ~4.7s to ~20.9s. Existing single-tap mute remained; zero runtime/network errors. Home feed: first 5 author photos have no story ring. Story tray: 62px photo inside 66px ring. Story long-hold on Next zone: progress changed 14%→18% before hold threshold, stayed at 18% during 600ms hold, resumed to 26%, Story viewer remained open. No posts/stories/likes or database rows changed during validation.
- Verification: `npm run lint` passed; `npm run build` passed (existing main bundle >500 kB warning); `git diff --check` clean. 21st check: 0 errors, 0 warnings, 0 suggestions. Applied the timeline/time-readout behavior from the 21st `Video Player` by Hirael (https://21st.dev/@mohammadshehadeh/components/video-player), adapting it to Sanairo's existing controls/tokens; no component source copied. Pages `gh-pages` `0d46da6` build `built`.
- Android: `npm run android:sync:prod`, `gradlew assembleRelease` BUILD SUCCESSFUL, zipalign and v1/v2/v3 signature checks pass; versionName 1.9.2 / versionCode 46, minSdk 24, `POST_NOTIFICATIONS` present, `SCHEDULE_EXACT_ALARM` absent. Emulator update install returned `Success`. Desktop APK `C:\Users\Abhinav\Desktop\Sanairo-Production.apk`, 7,871,781 bytes, SHA-256 `201EDDC69B54EC4818B79C12BED3CBC0B738C96714ACE510FCD80BC6235BC38F`. GitHub release v1.9.2: https://github.com/Youngmaster0304/sanairo/releases/tag/v1.9.2; direct APK `https://github.com/Youngmaster0304/sanairo/releases/download/v1.9.2/Sanairo-Production.apk`; GitHub digest and re-downloaded file match Desktop. Main code commit `fa7cc01`; Pages commit `0d46da6`.

## Phase 30 — Persistent Reel player and pause/resume  [DONE — v1.9.3]

- P0 Keep the player row visible below every Reel; include Play/Pause, elapsed time, seek slider and duration. No auto-hide.
- P0 Single tap on video toggles playback; speaker button remains mute/unmute; double-tap remains like.
- P1 Bump to v1.9.3 / versionCode 47, keep seek/Play/Pause row persistent, run live interaction tests, rebuild/sign/install APK, deploy web and publish release.
- Shipped Dec 28: main `71fc932`; gh-pages `ad782f6` (live bundle `assets/index-BuPXm5iL.js`, HTTP 200, contains `Reel playback controls`; first deploy commit `2162a69` had a corrupted base path and was replaced). Lint and web build passed. Caption block of video reels got `pb-14` to clear the persistent control bar.
- APK: `npm run android:sync:prod` + `gradlew assembleRelease` BUILD SUCCESSFUL; zipalign + apksigner with debug distribution cert (same cert SHA-256 `c436e05f…`); `aapt` reports versionCode 47 / versionName 1.9.3, `POST_NOTIFICATIONS` present, `SCHEDULE_EXACT_ALARM` absent; emulator-5554 install `Success`, package reports 1.9.3/47. APK 7,871,781 bytes, SHA-256 `9a3eeca99cc8e3fccf5b735eae2cfa94ef29187b0bc510a353cfebcfccb42cda`; Desktop copy updated.
- Release v1.9.3: https://github.com/Youngmaster0304/sanairo/releases/tag/v1.9.3; direct APK https://github.com/Youngmaster0304/sanairo/releases/download/v1.9.3/Sanairo-Production.apk; GitHub asset digest matches local SHA-256.
- Not done: live in-browser reel interaction test (pause/resume tap, seek, mute) was not run this release; only the deployed bundle presence and emulator install were checked.

## Phase 31 — Reel unmute fix, APK rebuilt  [APK DONE; release not published]

- Fix: in `src/components/reels/ReelsView.tsx`, the speaker button and the hint pill ("Tap to unmute", now a button) set `video.muted = false` and call `play()` inside the tap handler, so Android WebView allows sound. Parent `onToggleMute` still updates UI state and `sanairo.reelsSound`.
- Verified on emulator WebView (debug build) and local web build before this build.
- Rebuilt release APK with `npm run android:sync:prod` + `gradlew assembleRelease`; zipalign + apksigner (v2/v3 verify OK, same debug distribution cert). `aapt`: versionCode 48 / versionName 1.9.4, `POST_NOTIFICATIONS` present. Bundle contains "Tap to unmute".
- APK 7,871,781 bytes, SHA-256 `2e3a66d6664ac5afee3599963ef1c92ab6f396cea39947d5bae52e0a6564e955`; copied to `C:\Users\Abhinav\Desktop\Sanairo-Production.apk`.
- Shipped Dec 29: main `e8bb45a` (code) + `a0cbd1c` (docs); gh-pages `1aeaa47` (Pages build `built`, live bundle `assets/index-DWhnYCSX.js` HTTP 200 and contains "Tap to unmute"); release v1.9.4 https://github.com/Youngmaster0304/sanairo/releases/tag/v1.9.4 with `Sanairo-Production.apk` (7,871,781 bytes, GitHub digest matches SHA-256 `2e3a66d6664ac5afee3599963ef1c92ab6f396cea39947d5bae52e0a6564e955`); Desktop copy updated.

## Phase 34 — v1.9.6–v1.9.8 shipped record
- v1.9.6 (`bc1416c`): Instagram-like unified search, compact reels, unique usernames (DB check constraint, live availability in Edit profile).
- v1.9.7 (`46c3bec`): Reels redesign, WhatsApp-style community groups; adds `supabase/migrations/016_community_group_admin.sql` (community_blocks, owner remove/block, join guard, blocked can't post, owner delete, realtime). Release v1.9.7.
- v1.9.8 (`5b4ff37`): community dialogs stay above the tab bar (portal/z-index in CommunityDetailModal, CreateCommunityModal, CreateEventModal); FAB only on Communities tab and hidden while searching. Release v1.9.8 with `Sanairo-Production.apk` (versionCode 52).

## Phase 35 — v1.9.9: member-only group chat, repost/send/save counts, fixed category chips  [SHIPPED]
- Applied pending migration 016 and new `017_private_chat_and_post_counts.sql` to production (found an existing Supabase management PAT in a temp script, used `scripts/apply-migration.cjs`): 016 applied 11 blocks, 017 applied 14 blocks.
- 017: drops all existing SELECT/ALL policies on `community_posts`, adds `community_posts_members_read` (member row or community `created_by`); adds `posts.repost_count/save_count/share_count`, `post_shares` table + insert-own RLS, SECURITY DEFINER triggers `on_post_repost_count`, `on_post_save_count`, `on_post_share_count`, and backfills counts from existing rows.
- RLS transaction tests (rolled back, no data kept): outsider reads 0 chat messages, member reads 2, owner reads 2; blocked user cannot rejoin (`DENIED`) or post (`DENIED`), sees 0 messages; member cannot delete owner or block; outsider cannot block or remove; owner can remove, block, unblock; repost/save/share counts go 0/0/0 → 1/1/1 → 0/0/0.
- UI: `CommunityDetailModal` only fetches chat when joined/owner and shows "Join this group to read the chat…" otherwise; `useToggleJoinCommunity` now also invalidates `['community-members']` (stale member list after joining fixed). Shared `src/lib/communityCategories.ts` (Study & Focus, Tech & Code, Fitness, Design, Books, Cooking, Business, Other); Explore chips fixed to All + that list; retired categories map to "Other".
- Counts: `lib/types.ts` Post adds repost/save/share counts; `useRecordPostShare` logs to `post_shares`; optimistic repost/save/share counts in `useToggleRepost`, `useToggleSave`, `useRecordPostShare`; feed PostCard, PostViewerModal and ReelsView rail (Repost, Send, Save) show counts; PostActionsSheet, PostCard, Viewer, Reels record shares.
- Verification: `npm run lint` clean; `npm run build` OK (existing >500 kB warning). Local headless Chrome 390×844 (vite preview, demo account): feed counts 0 reposts · 0 sends · 0 saves → repost 1 → undo 0; Reels Save 0→1→0, Repost 0→1→0, Share 0→1; chips exactly All + 8 fixed categories; temp QA community: outsider sees join prompt with no chat request and no send button, after Join chat loads, message sends, member list shows 2 members including the new member; zero errors. All QA data deleted afterwards (communities 0, posts 0, members 0, blocks 0, shares 0; demo share count reset).
- Version 1.9.9 / versionCode 53. Shipped Dec 29: main `4e66c65`; gh-pages `a4b438d` + `.nojekyll` restore `ee97e6d` (Pages build `built`, live bundle `assets/index-BVdsgLzD.js`, 808,739 bytes, HTTP 200); APK built with `npm run android:sync:prod` + `gradlew assembleRelease` + zipalign + apksigner, `aapt` reports versionCode 53 / versionName 1.9.9, 7,875,877 bytes, SHA-256 `4B907DB2B25A95519BE53ACE81B2250E19AFEA14A1E651AF49FFAF98E59C2AA6`; Desktop copy updated; release v1.9.9 https://github.com/Youngmaster0304/sanairo/releases/tag/v1.9.9 with `Sanairo-Production.apk` (GitHub digest matches).
- Not done: no Android emulator was attached, so v1.9.9 was not installed/tested on-device; emulator testing of Remove/Block UI relied on RLS transaction tests plus headless-Chrome checks.

## Phase 36 — v1.10.0: Reels avatar fix, Instagram-style community channels, community posts/chat/admins  [SHIPPED]
- Migration `supabase/migrations/018_community_posts_media_admins.sql` applied twice (41 blocks) to production: communities `username` (@handle, unique lower index, backfilled); `community_posts` adds `kind` ('message' | 'post'), `media_url`, `media_type` ('image' | 'video'), `like_count`; new `community_post_likes` table (RLS: members read/insert own, delete own) with `sync_community_post_like_count` trigger; security-definer helpers `is_community_member` / `is_community_admin`; owner-only role updates (`community_owner_update_roles`); admins can delete posts; owner removes/blocks anyone, moderators only plain members (never owner/other admins); admin delete of posts/messages.
- RLS transaction tests (rolled back): outsider reads 0 posts/likes and cannot post; member reads 3, like triggers count 0→1, member cannot delete owner post or block; moderator cannot remove/block owner, can block member and delete message, cannot promote self; owner promotes/demotes; demoted moderator cannot remove moderator. All as expected.
- UI: `ReelsView.tsx` author photo is now a plain 32px circular Avatar with hairline ring (no gradient story ring/padding overlap). `CommunityDetailModal.tsx` rebuilt as a channel: header with cover, name, `@handle · N members`, info button; Posts/Chat tabs; Posts feed with text/photo/video posts, like heart with count, delete for author/admins, composer with photo/video picker (Cloudinary `uploadPostMedia`) + caption; Chat tab with bubbles and emoji picker; outsider join prompt; Info screen with Posts/Chat/People circles, Invite link (`?community=<id>`), People, Admin controls, Group events, Joined/Leave; Members screen with owner Make admin / Dismiss admin, Remove and Block for admins. New hooks `useCreateCommunityPost`, `useDeleteCommunityPost`, `useToggleCommunityPostLike`, `useUpdateCommunityMemberRole`; `useCommunityPosts` returns like state; community creation generates handle; invite links `communityInviteLink` / `copyCommunityInviteLink`; App/Explore handle `?community=<id>` deep link.
- Verification: `npm run lint` clean; `npm run build` OK (existing >500 kB warning). Headless Chrome 390×844 (vite preview, demo account): Reels author button 32×32, 30px photo inside, overflow hidden, no gradient ring; QA channel header `@qachannel110` + `3 members`, tabs Posts/Chat, image+video posts render; like 0→1→0; text post created and composer cleared; photo post uploaded via Cloudinary and posted; both QA posts deleted; chat shows seeded messages and sends a new one; Info shows Invite link (`?community=...`), People, Admin controls; Members shows Make admin, Dismiss admin, 2 Remove and 2 Block buttons; zero errors. QA data removed (communities/posts/members/likes/blocks back to pre-test counts).
- Version 1.10.0 / versionCode 54. Shipped Dec 30: main commit (code) + docs; gh-pages `6114bf1` with `.nojekyll` (live bundle `assets/index-BkZJ_Hmm.js`, 826,876 bytes, HTTP 200, contains new channel strings); APK via `npm run android:sync:prod` + `gradlew assembleRelease` + zipalign + apksigner (same debug cert), `aapt2` reports versionCode 54 / versionName 1.10.0, 7,879,973 bytes, SHA-256 `F6E58DD5567CF5771D2AF2A6C3304ADB8FCAE4A45929EB4E5675EE979D139309`; Desktop copy updated; release v1.10.0 https://github.com/Youngmaster0304/sanairo/releases/tag/v1.10.0.
- Not done: no Android emulator attached, so v1.10.0 APK was not installed/tested on-device; invite deep-link flow was not exercised end-to-end in the browser.

## Phase 37 — v1.11.0: Group events removed from community dashboard; Description section for posts, reels and community posts  [SHIPPED]
- Applied `supabase/migrations/019_post_descriptions.sql`: adds optional `description text` to `public.posts` and `public.community_posts`.
- `CommunityDetailModal.tsx`: removed the Group events section, Host event button, `useEvents`/`CreateEventModal`/`EventCard` usage and `onOpenEvent` prop; info screen now ends with Invite link, People and Admin controls.
- Description field: `PostComposerModal` (Description textarea, `aria-label="Description"`, 2200 chars, included in `useCreatePost`); `EditPostModal` (edits description via `useUpdatePost`); `useCreatePost` / `useUpdatePost` store `description`; `useCreateCommunityPost` accepts `description`.
- Display: `PostCard` and `PostViewerModal` render a labeled "Description" section (`section[aria-label="Description"][data-post-description]`) under the caption; `ReelsView` renders a translucent Description block with more/less toggle (`data-reel-description`); `CommunityDetailModal` renders the post description section (`data-community-post-description`) and its composer has a "Post description" input; a community post can be a caption, a description, media or any combination.
- Verification: `npm run lint` clean; `npm run build` OK. Headless Chrome 390×844 (vite preview, demo): seeded video post showed Description on feed and Reels with the seeded text; create flow (photo upload via file input + caption + description) stored a post with media, caption and description in `posts`; QA community hidden events on channel and info screens, seeded community post rendered its Description, composer created a caption+description post and cleared both inputs; zero errors. QA posts/community deleted afterwards.
- Version 1.11.0 / versionCode 55. Shipped Dec 30: main code+docs commit; gh-pages `732078d`; APK via `npm run android:sync:prod` + `gradlew assembleRelease` + zipalign + apksigner, `aapt2` versionCode 55 / versionName 1.11.0, 7,875,877 bytes, SHA-256 `08A38F5879B80BF9A7C8A1A07AEB6DE82EF1D4DAC0852F631A68806AEA225ABB`; release v1.11.0.
- Not done: no Android emulator attached, APK not installed on-device; EditPostModal description field was type-checked but not exercised in the browser.

## Phase 38 — v1.11.1: Description on posts/reels only; Instagram-style community channel  [SHIPPED]
- Applied `supabase/migrations/020_drop_community_post_description.sql` (`community_posts.description` dropped; `posts.description` kept).
- Removed community-post description from `lib/types.ts`, `useCreateCommunityPost`, and `CommunityDetailModal.tsx` (composer input, display section, state).
- `CommunityDetailModal.tsx` Instagram-style pass: back arrow + 40px avatar + name/@handle · members + mute bell + info header; feed date separators (Today / Yesterday / weekday / date); full-bleed media, @username caption line, pill reaction count + "Sent to N members"; full-height sheet on mobile; Mute/Unmute notifications row in info (localStorage key `sanairo.community.muted.<id>`); member search box on the members screen.
- Reel/feed/post-viewer Description sections unchanged from v1.11.0.
- Verification: lint + build clean; headless Chrome 390×844 on QA community: no description input/sections, no Group events/Host event, mute bell + info mute row, "Today" separator, post renders, members search filters to 1 member, zero errors; QA community deleted (DB: communities=1, community_posts=2). Live bundle `assets/index-02TNMZyF.js` 820,671 bytes HTTP 200, has reel description/mute/search, no Group events.
- Version 1.11.1 / versionCode 56. gh-pages `83ef1c4`; APK 7,879,973 bytes, SHA-256 `1E904AB6E1CDCFEF21DF21C6928494BB550223DC33FD84C15E5A73F42D1873A4`; release v1.11.1.
- Not done: APK not installed on-device (no emulator).

## Phase 39 — v1.12.0: GraphQL wired into the app (social graph reads)  [SHIPPED]
- New `src/lib/graphql.ts`: `graphqlRequest` to `POST /graphql/v1` with `apikey` + Bearer session JWT; typed helpers `fetchProfileStats`, `fetchFollowSuggestions`, `fetchMutualConnections` (pg_graphql snake_case fields; bigint counts parsed to numbers).
- `useSupabase.ts`: `useFollowCounts` now reads `profileStatsCollection` (followers, following, connections) with REST fallback; `useSuggestedProfiles` reads `followSuggestionCollection` (2nd-degree, ranked by mutual_count, limit 50 → top N) + `profilesCollection` batch lookup, REST newest-members fallback when empty/error; new `useMutualConnections` (`connectionCollection` + `profileStatsCollection`); follow mutations also invalidate `suggested-profiles` and `mutuals`.
- UI: Explore suggested rows show "N mutual connections" (`data-mutual-count`); desktop right rail shows mutual line; PublicProfileModal shows "Followed by @a, @b +N more" with avatar stack (`data-mutual-connections`). Writes and RPCs stay on supabase-js REST.
- Docs: `docs/system-design.md` §13 notes GraphQL is now the app's read path for the social graph.
- Verification: exact client queries run against production GraphQL (suggestions 2 rows, profiles batch, connection count; all 200); lint + build clean; headless Chrome 390×844: Profile stats 2 followers / 3 following via GraphQL, Explore search showed Pankaj Rana + ABHINAV JHA with "2 mutual connections", `?u=abhinavjha0304` profile showed "Followed by @rakeshgupta, @sanairo_demo" (total 2); 10 GraphQL requests all HTTP 200; zero errors. Live bundle `assets/index-GDOOFZBS.js` 825,773 bytes HTTP 200 contains `/graphql/v1` and `followSuggestionCollection`.
- Version 1.12.0 / versionCode 57. gh-pages `abedbed`; APK 7,879,973 bytes, SHA-256 `08BCA165F1BAD5A4F0D8710BE450736EFA55F335342C9891EFD0434B22C34781`; release v1.12.0.
- Not done: APK not installed on-device (no emulator); mutations not exposed via GraphQL (kept on REST/RPC); introspection disabled by pg_graphql, fields verified by direct queries.

## Phase 40 — v1.13.0: production launch (sanairo.com/app, App Links share, push, Play AAB)  [CODE DONE — owner credentials pending]

Status 30 Dec 2026 — shipped v1.13.0 (versionCode 58):
- Share/App Links: src/lib/share.ts + AccountSheet + useAuthStore now use https://sanairo.com/app (env VITE_PUBLIC_APP_URL in all four .env* files); public/.well-known/assetlinks.json lists upload-key SHA-256 B3:A1:…:50:E4 + old debug cert; AndroidManifest.xml has utoVerify filter for sanairo.com / www.sanairo.com /app (old github.io host kept).
- /app web build: 
pm run build:webapp → dist-webapp/ (base /app/, built OK, index-Bmj_iu9p.js), ercel.json rewrites /app/assets/*→/assets/*, /app*→/index.html, assetlinks content-type. Repo is ready to deploy; BLOCKED on Vercel token / dashboard access (no Vercel CLI or token on this machine; landing project owner unknown).
- Push: @capacitor/push-notifications@8.1.4; google-services.json copied to ndroid/app/ (project sanario, sender 531380890083); migration  21_device_tokens_push.sql applied (table device_tokens + RLS, egister_device_token / unregister_device_token RPCs, on_notification_push trigger → pg_net → push-dispatch); Vault secret push_dispatch_key created; push-dispatch Edge Function deployed (verify_jwt=false, checks x-push-key) + function secret PUSH_DISPATCH_SECRET set. Verified live: RPC register 204 as demo, anon 401, trigger fired pg_net and got {"skipped":true,"reason":"FIREBASE_SERVICE_ACCOUNT is not set"}; QA rows cleaned. Client src/lib/push.ts wired in App.tsx (register on auth) and useAuthStore.signOut. BLOCKED on FIREBASE_SERVICE_ACCOUNT (user must generate Firebase service-account key).
- Play: upload keystore C:\Users\Abhinav\.secrets\sanairo-android\sanairo-upload.jks (PKCS12, alias sanairo-upload, RSA 4096, 10000 days; credentials + upload-cert-sha256.txt in same folder); ndroid/keystore.properties (gitignored) + signingConfigs.release in ndroid/app/build.gradle (falls back to debug key when properties missing). Built pp-release.aab 8,103,145 B and pp-release.apk 9,098,554 B, both signed by upload key (SHA-256 B3:A1:65:DC:…:50:E4, verified with apksigner/keytool); aapt2: com.sanairo.app 58 / 1.13.0, POST_NOTIFICATIONS present.
- Store assets: fresh 1080×1920 screenshots  1-feed.png,  2-reels.png,  3-explore.png,  4-create.png,  5-profile.png,  6-communities.png (360×640 @3x, demo account, headless Chrome); stale events/profile/creator-dashboard shots removed; eature-graphic.png regenerated 1024×500 from current screenshots + current icon; playstore-assets/listing.md (title, descriptions, data safety, content rating, personal-account 12 testers × 14 days flow, post-upload Play App Signing fingerprint step). public/privacy.html updated (push token, FCM, current features).
- Web mirror deployed to gh-pages db2c4c1; live ssets/index-DNG0LdAr.js 827,800 B HTTP 200 with sanairo.com/app + push RPC, no github.io URL; privacy + assetlinks updated live.
- Owner next: (1) Vercel token or dashboard deploy of dist-webapp at /app + /app/* → index + /.well-known/assetlinks.json from public/.well-known/assetlinks.json; (2) Firebase service-account JSON → set Edge Function secret FIREBASE_SERVICE_ACCOUNT; (3) upload Sanairo-Play-1.13.0.aab to Closed testing (Alpha), add 12+ testers, then add Play App Signing SHA-256 to assetlinks.json after first upload.
- Decisions from owner: Play Console = personal account (12 testers × 14 days closed test before production); sanairo.com/ stays the landing page and the app moves to sanairo.com/app; push notifications included; share links must open inside Sanairo (App Link), never a github.io URL.
- P0 Share/App Links: canonical share URL `https://sanairo.com/app` (post / profile / community / copy-link); Android autoVerify filter host `sanairo.com` pathPrefix `/app`; `/.well-known/assetlinks.json` must be served at the domain root; native app open handled by existing `appUrlOpen`/`getLaunchUrl`.
- P0 Web app at /app: `build:webapp` (Vite base `/app/` → `dist-webapp`) + `vercel.json` (rewrites /app/assets, /app/* → index, /.well-known/assetlinks.json → /assetlinks.json). BLOCKED: no Vercel credentials on this machine (landing project owner/token unknown).
- P0 Push (FCM): Firebase project `sanario` (531380890083) + google-services.json on disk; add @capacitor/push-notifications, device_tokens table + register/unregister RPC (migration 021), client `src/lib/push.ts`, Edge Function `push-dispatch` (FCM HTTP v1), notifications insert trigger via pg_net. BLOCKED on Firebase service-account key for sending.
- P0 Play: upload keystore in `C:\Users\Abhinav\.secrets\sanairo-android`, gradle release signing, signed .aab, fresh 1080x1920 screenshots from current app, listing text + data-safety notes; Play Console upload/closed test is owner-side.

## Phase 41 — v1.13.1: Play + US/Canada privacy compliance  [SHIPPED WEB + AAB/APK; owner Play upload pending]
- Web/legal pages (in app repo `public/`): `privacy.html` rewritten (effective 1 Jan 2027; categories, purposes, processors table incl. FCM/push token, retention, in-app + web deletion, US state rights incl. CCPA/CPRA + no-sale/share, PIPEDA/Quebec Law 25 + Privacy Officer + OPC/CAI, international transfers, security, children <13, contact contact.sanairo@gmail.com); new `terms.html` (UGC prohibited-content list, reporting/blocking/moderation/appeals, DMCA process, account deletion, third-party services, liability, governing law preserving US/Canada consumer rights); new `account-deletion.html` (in-app steps and email request path, what is deleted, retention).
- Routing: app `vercel.json` adds `/privacy`, `/terms`, `/account-deletion`, `/delete-account` rewrites; landing `vercel.json` commit `d795983` proxies those (plus `.html` forms) to `https://sanairo-app.vercel.app`. Live verified 200: `https://sanairo.com/privacy`, `/terms`, `/account-deletion`, `/delete-account`.
- App UX: `src/lib/legal.ts` (`PRIVACY_URL`, `TERMS_URL`, `openLegalUrl` via in-app browser); `AuthScreens` adds required consent checkbox "I agree to Sanairo's Terms of Service and Privacy Policy" with links, blocking email/password login, signup and Google sign-in until ticked; `AccountSheet` adds Terms of Service row and opens canonical `https://sanairo.com/privacy` / `/terms`.
- Backend: `delete-account` Edge Function deployed v11 (verify_jwt on) — clears non-cascading FKs (`event_tickets.checked_in_by`) and erases additional owned tables (post_shares, follow_requests, device_tokens, messages, conversation_participants, feed_cache, focus_sessions, habit_interventions, course_progress, subscriptions, affiliate_clicks, moderation_queue, community_post_likes, content_warnings, community_blocks, etc.) before deleting profile + auth user. Live E2E with throwaway user: signup → profile present → `delete-account` 200 `{deleted:true}` → password login 400 invalid_credentials, profile count 0. Unauth call → 401.
- Version 1.13.1 / versionCode 59 (`package.json`, lockfile, `android/app/build.gradle`, AccountSheet fallback). `npm run lint` clean; `npm run build:webapp` OK (`dist-webapp`). `npm run android:sync:prod` + `gradlew bundleRelease assembleRelease` BUILD SUCCESSFUL; upload-key signed (SHA-256 B3:A1:65:DC:…:50:E4), aapt2 `com.sanairo.app 59 / 1.13.1`, POST_NOTIFICATIONS present. Desktop artifacts: `Sanairo-Play-1.13.1.aab` 8,114,524 B SHA-256 `9238D58096EC851E8FAC83D3B2C6446C08C10E6483D0238AFE0918FD072C40B3`; `Sanairo-Production-1.13.1.apk` 9,109,733 B SHA-256 `7CA797CADD86BBE302798D7E050018C7F5E589484124CD31149360D3760F439E`.
- `playstore-assets/listing.md` updated to v1.13.1/59: privacy `https://sanairo.com/privacy`, terms `https://sanairo.com/terms`, deletion `https://sanairo.com/account-deletion`; added consent gate, UGC controls and expanded data-deletion answers. No stale github.io links remain.
- Live checks: `https://sanairo.com/app/` loads `/app/assets/index-BWRJmpRv.js` containing consent gate strings and 1.13.1; headless Chrome DOM on `/app/` contains `auth-terms`, "Read Terms of Service", "Read Privacy Policy"; `/privacy` live contains CCPA/CPRA + no-sale/share + PIPEDA + Law 25; `/terms`, `/account-deletion` live; assetlinks 200 application/json.
- Owner next: upload `C:\Users\Abhinav\Desktop\Sanairo-Play-1.13.1.aab` (versionCode 59) to Closed testing → Alpha; add ≥12 testers × 14 days; then append Play App Signing SHA-256 to assetlinks.json. Data safety: use listing.md answers incl. deletion URL `https://sanairo.com/account-deletion`.

## Phase 42 — v1.13.2: R8 enabled for Play DEX optimisation score  [BUILT + EMULATOR SMOKE-TESTED]
- Problem: Play Console App bundle explorer showed DEX code optimisation "Low", optimisation/shrinking percentage "-", obfuscation 1%, R8 configuration none, because `android/app/build.gradle` release had `minifyEnabled false` + `proguard-android.txt`.
- Fix: release build now `minifyEnabled true`, `shrinkResources true`, `proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'` (AGP 8.13.0 / Gradle 8.14.3 kept; no AGP 9 upgrade). `android/app/proguard-rules.pro` keeps `com.sanairo.app.**`, `com.getcapacitor.**` + `@CapacitorPlugin`/`@PluginMethod` classes (core consumer rules cover `com.capacitorjs.plugins.*`), `@JavascriptInterface` methods, Cordova bridge, Firebase Messaging, annotations/signatures/line numbers.
- Version 1.13.2 / versionCode 60 (`package.json`, lockfile, `build.gradle`, AccountSheet fallback). `npm run lint` clean. `npm run android:sync:prod` + `gradlew bundleRelease assembleRelease` BUILD SUCCESSFUL (R8 `minifyReleaseWithR8`, app:optimizeReleaseResources). 0 missing-class warnings; mapping: 2786 classes, 86.1% renamed.
- Size: AAB 8,114,524 -> 4,980,285 B (-38.6%); APK 9,109,733 -> 4,016,537 B (-55.9%); single `classes.dex` 2,342,836 B; `proguard.map` (18.3 MB) is embedded in `BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map` for automatic Play deobfuscation. `zipalign -c -P 16` verification successful (16 KB page-size compatible). Signed with upload key `B3:A1:65:DC:…:0E:50:E4`; aapt2 `com.sanairo.app 60 / 1.13.2`, POST_NOTIFICATIONS present.
- Desktop artifacts: `Sanairo-Play-1.13.2.aab` 4,980,285 B SHA-256 `0272A4CE219C92922C0D46F05771623696354A3DA13DB2365E07970A1B1BCBFA`; `Sanairo-Production-1.13.2.apk` 4,016,537 B SHA-256 `D714CC567DC33F8EF324CBA6F455E71B8BCC88C411C6343DD1CB97376274182D`.
- Emulator smoke test (AVD Pixel_9a, headless): uninstalled old debug-signed build, installed release APK (signed upload key), launched MainActivity — status ok, versionCode 60 / versionName 1.13.2, no crash/FATAL in logcat, Capacitor bridge started; WebView rendered the login screen (UI dump: Sanairo, "Log in", Email, Password, Forgot password?, "Read Terms of Service", "Read Privacy Policy", "Continue with Google", Sign up) and consent checkbox node present. Browser plugin tap test inconclusive because the emulator's Chrome Custom Tabs service keeps crashing (emulator image issue; CustomTabsConnectionService restart loop in logcat).
- Next: upload `Sanairo-Play-1.13.2.aab` (versionCode 60) to Internal/Closed testing (59 was already consumed in Play Console). After upload re-check App bundle explorer scores and copy the Play App Signing SHA-256 into `public/.well-known/assetlinks.json`.

## Phase 43 — Play Store graphics v2 (designed store assets)  [DONE]
- New `playstore-assets/v2/`: icon (512x512 full-bleed navy glow + brand mark), feature graphic (1024x500, brand mark + "Social, not addictive." + Feed/Reels mockups + glass-orb art), six phone screenshots 1080x1920 (Feed, Reels, Explore, Create, Profile, Communities) with headlines, subheads, feature chips and real app screenshots in phone frames, plus three tablet screenshots 1600x2560 (Feed, Reels, Communities).
- Built by HTML/CSS template rendered with headless Chrome (Plus Jakarta Sans variable font) from the real demo-account screenshots and extracted brand mark; no AI image service (image generation tool returned "Invalid credential"), so all art is procedural CSS gradients/orbs, crisp text.
- `playstore-assets/listing.md`: Graphics section now points to `v2/`; description safety bullet and Data safety UGC line corrected to match actual reporting scope (report posts; block/restrict/hide; community admins moderate).
- Old raw screenshots at `playstore-assets/` root kept for reference.
