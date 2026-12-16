# Little Merchant

Booth booking and cashless payments for the market.

- **`/` Booth map**: zone switcher with free-booth counts, square booth markers on each floor plan (green free, amber waiting, grey taken), booth search, zoom, hover details, and a three-step booking (stall, login, check) with a live username check, password strength and a confirmation ticket.
- **`/booth.html` My booth**: sellers log in, type a price on a keypad (or pick a quick amount), and show a QR code. The screen counts down the 15-minute expiry, keeps the phone awake, has a full-screen customer view and a cancel button, and chimes when the payment is confirmed. Totals and recent sales sit alongside.
- **`/analysis.html` Analysis** (organisers): money taken, paid sales, average sale and how many QR codes got paid; money by hour, what happened to each QR code, money by zone, booths booked per zone, top booths and sale sizes, for today or all time. Each chart has a table view.
- **`/admin.html` Organisers**: counts of waiting, approved and free booths plus money taken; search and filters; approve, reject or reset a seller's password (a one-time temporary password is shown); download everything as CSV.

Runs free on **Cloudflare Workers (with static assets) + D1** (SQLite). Every push to `main` redeploys automatically through Cloudflare Workers Builds.

## How a payment works (and why it's safe)

1. A student enters a price. The **server** turns it into whole halalas, checks it's between 1 and 500 SAR, and creates the payment with HALA using the secret API key. That key never reaches the browser.
2. The QR code holds only `/p/<random id>`. That link expires after 15 minutes and redirects to HALA's hosted checkout. Card and Apple Pay details go to HALA, never to this site.
3. A payment only counts as paid when HALA's **signed webhook** arrives. The site checks the HMAC signature, ignores duplicate events, and rejects the webhook if its amount doesn't match. Nothing the customer's phone says can mark a sale as paid.
4. Passwords are hashed with PBKDF2 (100k rounds, random salt). Sessions use HttpOnly, Secure, SameSite cookies, and only the hashed token is stored. Logins and bookings are rate-limited. Pages send a strict CSP and other security headers.

## Run it on your computer

```bash
npm install
npm run db:local                         # create the local database
echo "ADMIN_PASSWORD=pick-something" > .dev.vars
npm run dev                              # http://localhost:8787
```
`HALA_MODE = "mock"` (the default) replaces HALA's checkout with a fake test page, so you can try the whole flow: book a booth, approve it in /admin.html, log in at /booth.html, make a QR code, open it and press "Pay (test)".

## Live setup (already done)

- Worker **`merchant`** in Cloudflare, connected to this GitHub repo: pushing to `main` redeploys it.
- D1 database **`little-merchant`** with the tables from `schema.sql` (its ID is in `wrangler.toml`).
- Secrets live in Cloudflare (Worker → Settings → Variables and Secrets), never in this repo: `ADMIN_PASSWORD`, optional `EVENT_CODE`, and later `HALA_API_KEY` and `HALA_WEBHOOK_SECRET`.

## Connecting HALA (the placeholder)

Everything specific to HALA is in **`src/lib/hala.js`**, marked `TODO(HALA)`. Ask HALA for:
- the API base URL, an API key, and a webhook signing secret
- the endpoint for creating a checkout or payment link, and its field names
- the webhook payload format and signature header
- confirmation that **Apple Pay is enabled on hosted checkout** for your merchant account

Then fill in the TODOs, set the secrets `HALA_API_KEY` and `HALA_WEBHOOK_SECRET`, put the real `HALA_API_BASE` in `wrangler.toml`, register `https://<your-site>/api/hala/webhook` as the webhook URL in HALA's dashboard, and change `HALA_MODE` to `"live"`. Do a 1 SAR test payment before the event.

## Maps and zones

Booth positions are stored as percentages in `public/zones.json`, with a copy in `src/lib/zones.js` that the server uses to validate bookings. Zones 3–5 are placeholders. To add one, put its picture in `public/maps/`, add the booth positions to both files, and give each zone its real name.
