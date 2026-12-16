# Little Merchant

Booth booking and cashless payments for the market.

- **`/`**: map with 5 zones. Tap a green booth to open the booking form (name, item, what's on sale, username, password).
- **`/booth.html`**: students log in with that username and password, type a price, and get a QR code. The customer scans it and pays on HALA's checkout page (Apple Pay, mada or card). The student's screen turns green once the payment is confirmed.
- **`/admin.html`**: organisers approve or reject bookings and see how much each booth has taken.

Runs free on **Cloudflare Pages + Pages Functions + D1** (SQLite).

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
npm run dev                              # http://localhost:8788
```
`HALA_MODE = "mock"` (the default) replaces HALA's checkout with a fake test page, so you can try the whole flow: book a booth, approve it in /admin.html, log in at /booth.html, make a QR code, open it and press "Pay (test)".

## Put it online (free)

1. Log in to Cloudflare: `npx wrangler login`
2. Create the database: `npx wrangler d1 create little-merchant`, then paste the `database_id` it prints into `wrangler.toml`
3. Create the tables: `npx wrangler d1 execute little-merchant --remote --file=schema.sql`
4. Deploy: `npm run deploy` (or connect this GitHub repo in Cloudflare → Workers & Pages → Create → Pages → Connect to Git, with build output folder `public`)
5. Set secrets: `npx wrangler pages secret put ADMIN_PASSWORD` (and `EVENT_CODE` if you only want students who have the code to book)

## Connecting HALA (the placeholder)

Everything specific to HALA is in **`functions/_lib/hala.js`**, marked `TODO(HALA)`. Ask HALA for:
- the API base URL, an API key, and a webhook signing secret
- the endpoint for creating a checkout or payment link, and its field names
- the webhook payload format and signature header
- confirmation that **Apple Pay is enabled on hosted checkout** for your merchant account

Then fill in the TODOs, set the secrets `HALA_API_KEY` and `HALA_WEBHOOK_SECRET`, put the real `HALA_API_BASE` in `wrangler.toml`, register `https://<your-site>/api/hala/webhook` as the webhook URL in HALA's dashboard, and change `HALA_MODE` to `"live"`. Do a 1 SAR test payment before the event.

## Maps and zones

Booth positions are stored as percentages in `public/zones.json`, with a copy in `functions/_lib/zones.js` that the server uses to validate bookings. Zones 3–5 are placeholders. To add one, put its picture in `public/maps/`, add the booth positions to both files, and give each zone its real name.
