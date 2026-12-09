# Kick Lite

A userscript and uBlock Origin filter list that make kick.com lighter, quieter and more convenient. Built for **Helium browser + uBlock Origin**, and it works in any Chromium browser.

| Feature | What it does |
|---|---|
| **Auto highest quality** | Picks the best quality you're allowed to watch on every stream (1080p60 when logged in). Optional max cap (1080/720/480/360). |
| **Auto-claim rewards** | Claims finished **Drops** and **daily / weekly rewards** in the background every few minutes. Also clicks any visible "Claim" button. |
| **Claim history** | The 🎁 button in Kick's top bar shows everything that was claimed, with a red badge for new claims. You can also include failed claims and clear the list. |
| **Static emotes** | Freezes animated emotes on their first frame, in chat and in the emote picker. |
| **Accent color picker** | Replaces Kick's green everywhere (buttons, links, logo, progress bar) with any color you choose. |
| **Lighter pages** | Removes animations, transitions and backdrop blur, and stops autoplay previews on the home, browse and category pages. |
| **Less telemetry** | Blocks Google/Meta/TikTok/Quora/Criteo pixels, Datadog, Mux, Datazoom, Open Measurement, Kick's own event ingest and Stripe.js, inside the page and in uBO. |

Open settings with the ⚙ button in Kick's top bar or with **Alt+K**.

> ⚠️ **Payments break by default.** Stripe is blocked, so buying subs or Kicks will fail. To pay, turn off **Block Stripe** in the settings panel, delete the *Payments* section from the filter list (or add the exception below), then reload.

---

## Setup on Helium

Helium ships with uBlock Origin built in, so you only need a userscript manager.

### 1. Install a userscript manager
Install **[Tampermonkey](https://chromewebstore.google.com/detail/dhdgffkkebhmkfjojejmpbldmpobfkfo)** from the Chrome Web Store. Violentmonkey also works.

Then turn on user scripts, which Chromium-based browsers require:
1. Go to `helium://extensions`.
2. Open **Tampermonkey → Details**.
3. Turn on **Allow User Scripts**. On older builds, turn on **Developer mode** at the top right instead.

### 2. Install the script
Open this link and click **Install**:

**https://raw.githubusercontent.com/__OWNER__/kick-lite/main/kick-lite.user.js**

Tampermonkey checks this URL for updates on its own.

### 3. Add the uBlock Origin filters
1. Click the uBO icon, then the **⚙ Dashboard** icon.
2. Open **Filter lists**, scroll to the bottom and expand **Import…**.
3. Paste this URL and click **Apply changes**:

   ```
   https://raw.githubusercontent.com/__OWNER__/kick-lite/main/filters/kick-lite.txt
   ```

4. Also turn on these built-in lists:
   - **Ads:** EasyList
   - **Privacy:** EasyPrivacy, AdGuard URL Tracking Protection, Peter Lowe's List
   - **Built-in:** all uBlock filters (Ads, Privacy, Quick fixes, Unbreak, Badware)
   - **Annoyances (optional):** EasyList Cookie Notices (hides the OneTrust banner)
5. Click **Update now**.

### uBlock Origin only (no Tampermonkey)
uBO can run the same script as a user scriptlet from `ubo/user-kick-lite.js`:

1. uBO Dashboard → **Settings** → tick **I am an advanced user** → click the ⚙ next to it.
2. Set `userResourcesLocation` to the raw URL of the scriptlet and click **Apply changes**:

   ```
   https://raw.githubusercontent.com/__OWNER__/kick-lite/main/ubo/user-kick-lite.js
   ```

3. In **My filters**, add this line and click **Apply changes**:

   ```
   kick.com##+js(user-kick-lite.js)
   ```

4. Reload kick.com. The ⚙ and 🎁 buttons appear in the top bar.

To pick up a new version, go to **Filter lists** and click **Purge all caches**, then **Update now**.

### 4. Log in to Kick
Auto-claim and 1080p only work while you're logged in. Kick locks 1080p for guests, so the script picks 720p60 when you're logged out.

---

## Filters in short

`filters/kick-lite.txt` blocks these on kick.com:

```
! Google ads/analytics, IMA pre-roll SDK
||googletagmanager.com^$domain=kick.com
||doubleclick.net^$domain=kick.com
||imasdk.googleapis.com^$domain=kick.com
! Social/ad pixels
||connect.facebook.net^$domain=kick.com
||analytics.tiktok.com^$domain=kick.com
||quora.com^$domain=kick.com
||criteo.net^$domain=kick.com
! Player + performance telemetry (big CPU savers)
||datadoghq-browser-agent.com^$domain=kick.com
||litix.io^$domain=kick.com
||kick.com/datazoom/
||kick.com/om/
||on.aws/events$domain=kick.com
*$ping,domain=kick.com
! Payments (breaks purchases)
||js.stripe.com^$domain=kick.com
```

**Left unblocked on purpose:** Cloudflare (`/cdn-cgi/`), Kick's bot protection scripts, `web.kick.com/api`, Pusher websockets (chat) and the IVS player. Blocking any of them breaks login, chat or video.

**To re-enable payments**, add this to uBO's *My filters*:
```
@@||stripe.com^$domain=kick.com
@@||stripe.network^$domain=kick.com
```

---

## How it works

- **Quality:** Kick saves the per-tab choice in `sessionStorage.stream_quality`. The script sets that before the player loads. After the stream starts, it opens the player's Quality menu out of sight and picks the highest option that isn't login-locked. This works with both the desktop dropdown and the narrow-window drawer.
- **Auto-claim:** the script calls the same endpoints Kick's own UI uses, with your existing session:
  - `GET /api/v1/drops/progress` → `POST /api/v1/drops/claim` for every reward at 100% that isn't claimed yet
  - `GET /api/v1/gamification/challenges` → `POST /api/v1/gamification/challenges/{id}/claim` for every challenge with `status: "claimable"`
- **History** is kept in `localStorage` (`kickLite:history`, last 300 entries).
- **Static emotes:** the first frame is decoded with `createImageBitmap` and swapped in as a PNG blob, cached per emote.
- **Accent:** the script finds every green CSS variable in Kick's design tokens and shifts it to your hue, keeping each shade's relative lightness. Text on accent-colored buttons switches between black and white to stay readable.

## Troubleshooting

- **Something on Kick broke:** turn off **Block trackers in-page** in the panel and reload. If it still fails, disable the Kick Lite list in uBO to find out which part is responsible.
- **Auto-claim says "Log in to Kick":** you're logged out, or the `session_token` cookie is missing.
- **Failed claims in history:** set the filter to *Include failures* to see the HTTP status. Kick may have changed its API, so please open an issue.
