# Sanairo — Google Play listing pack (v1.13.2, versionCode 60)

Copy/paste sheet for Play Console. Everything here matches the build in
`Sanairo-Play-1.13.2.aab` (and the same 1.13.2 code on `https://sanairo.com/app`).
Release 1.13.2 enables R8 full mode (`minifyEnabled true`, `shrinkResources true`, `proguard-android-optimize.txt`) so the Play Console DEX optimization scores improve (AAB 8.11 MB -> 4.98 MB, APK 9.11 MB -> 4.02 MB).

## Store listing

- **App name** (max 30): `Sanairo: Social, Not Addictive` → 30 chars. Short fallback: `Sanairo`
- **Short description** (max 80): `Share posts and reels, follow people, and join communities.` (62)
- **Full description** (max 4000):

```
Sanairo is a social app built to be useful, not addictive. Share what you are learning and doing, follow people who interest you, and spend your time well.

WHAT YOU CAN DO

• Feed and Reels — post photos, videos and short reels, add a description, and scroll a feed of people and communities you follow.
• Explore — search people and communities, and discover accounts through mutual connections ("followed by people you follow").
• Communities — join study, tech, fitness, design, books, cooking and business groups. Each community has its own post feed and member chat, and private groups are visible only to their members.
• Stories — share a moment that disappears after 24 hours.
• Messages — talk one-to-one or in groups, send photos and voice notes, and share posts.
• Music on reels — add a trending track from the music picker to your reel.
• Profiles — a clean profile with your posts, reels, followers, following and mutual connections. Private accounts let you approve who follows you.
• Safety controls — report posts, comments and accounts; mute, restrict or block people; and delete your account at any time from Profile → menu → Delete account.

WHY SANAIRO IS DIFFERENT

No streaks, no daily-goal pressure and no slot-machine feed. Sanairo shows real counts and real people, and the tools are there when you want them.

GOOD TO KNOW

• Free to use.
• Sign in with email and password, or continue with Google.
• Photos and videos are stored securely and delivered over HTTPS.

Questions or feedback: contact.sanairo@gmail.com
```

## Categorization

- **App / Game**: App
- **Category**: Social (alternate: Social Networking)
- **Tags**: Social Networking, Community, Messaging
- **Ads**: No, the app does not contain ads
- **In-app purchases**: No
- **Default language**: English (India) or English (United States) — pick one and keep the listing in English

## Contact details

- **Email**: contact.sanairo@gmail.com (same address shown on sanairo.com)
- **Website**: https://sanairo.com
- **Privacy policy URL**: https://sanairo.com/privacy
- **Terms of Service URL**: https://sanairo.com/terms
- **Account deletion URL** (Play Data safety → Data deletion): https://sanairo.com/account-deletion (explains both in-app deletion at Profile → menu → Delete account and email requests)

## App access (for Google review)

All features need an account. Provide these test credentials in Play Console → App access → Add instructions:

- Email: `demo.sanairo@gmail.com`
- Password: `Demo123456!`

The demo account has posts, reels, followers and community data. Note: Play reviewers must be told if any feature needs a second person to interact (likes/messages do; feed, reels, explore, profile and communities can be checked alone).

## Data safety (answers)

Data collected and shared — all encrypted in transit:

| Data type | Collected | Shared | Purpose | Optional? |
|---|---|---|---|---|
| Email address | Yes | No | Account management, authentication | Required |
| Name, username | Yes | No | Account management, social features (shown on profile) | Username required |
| Photos and videos | Yes | No | App functionality (posts, reels, stories, avatars) | Optional |
| Audio (voice notes) | Yes | No | App functionality (messages) | Optional |
| Messages (direct + community chat) | Yes | No | App functionality | Optional |
| Other user-generated content (posts, comments) | Yes | No | App functionality | Optional |
| Device or other IDs (push token) | Yes | Yes (Firebase Cloud Messaging / Google) | App functionality: push notifications | Optional (users can turn off notifications) |
| Crash logs / diagnostics | No | No | — | — |

- Data **not** collected: location, financial info, health, contacts, calendar, web browsing history, app interactions analytics.
- **Data deletion**: users can delete their account in-app (Profile → menu → Delete account → Delete permanently), which erases profile, posts, messages, stories, comments, follows, community memberships and push tokens from live systems; backups and CDN caches purge within 90 days. Public deletion page: https://sanairo.com/account-deletion
- **Consent / acceptance**: sign-up and login require ticking "I agree to Sanairo's Terms of Service and Privacy Policy"; both documents are linked on the auth screen and in Profile → menu, and are reachable without an account.
- **UGC controls**: in-app reporting for posts, comments, messages and accounts; block/mute/restrict; private accounts; automated content-safety checks on media and captions; terms prohibit objectionable content (CSAM, sexual content, hate, harassment, violence, illegal activity, spam, impersonation).
- **Security practices**: data encrypted in transit (HTTPS). No independent security review.

## Content rating questionnaire

- Category: Social networking / Communication
- Violence, sexual content, profanity, drugs, gambling, horror: No
- User-generated content: Yes (users can post and chat)
- Users can interact / share content: Yes
- Location sharing: No
- Digital purchases: No
- Expected rating: Teen / 13+ (social apps with UGC)

## Target audience

- Age groups: 18+ (or 13+ if choosing a lower minimum; the privacy policy says not directed at children under 13)
- Appeals to children? No

## App content declarations

- Ads: No
- Government app: No
- Financial features: No
- Health: No
- News app: No

## Graphics (in `playstore-assets/`)

- `icon-512.png` — 512×512 PNG (copy from `public/icon-512.png`)
- `feature-graphic.png` — 1024×500 (regenerated 30 Dec 2026 from current app screenshots)
- `01-feed.png` … `06-communities.png` — 1080×1920 phone screenshots (fresh, v1.13.0, demo account)

## Release flow (personal Play Console account)

1. Create the app (above), upload `Sanairo-Play-1.13.2.aab` (versionCode 60) to **Closed testing → Alpha**.
2. Add at least **12 testers** (emails or a Google Group). Testers accept the opt-in link, install from Play, and keep the app installed for **14 continuous days** (calendar days; spots do not have to be active users, but all 12 must be opted in — keep a couple of spares in case someone opts out).
3. While testing runs, complete store listing, data safety, content rating and target audience; fix anything testers find.
4. After 14 days with ≥12 testers, apply for **Production access** (Play Console → Dashboard → Apply). Google reviews the application (usually a few days).
5. Release to Production (staged rollout 20% → 50% → 100%).

### After the first Play upload

- Play App Signing re-signs the app. Get the **App signing key certificate SHA-256** from Play Console → App integrity → App signing and add it to `https://sanairo.com/.well-known/assetlinks.json` (the repo file `public/.well-known/assetlinks.json` keeps it). Without it, App Links (shared links opening in the app) fail for Play-installed builds.
- The upload key SHA-256 already in that file is `B3:A1:65:DC:DE:D6:BC:6E:99:8B:42:CE:80:F2:AF:82:3A:76:D0:62:50:32:CD:96:57:02:59:88:EF:0E:50:E4` (sideloaded builds).
- Keep `C:\Users\Abhinav\.secrets\sanairo-android\` (keystore + credentials) safe and backed up. Losing the upload key requires a Play Console upload-key reset.
