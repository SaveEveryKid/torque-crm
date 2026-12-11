# Torque CRM

Byron's personal CRM for selling, built from Torque. It runs on your own Cloudflare account, so it's a web address you open from any computer or phone. There's nothing to install, and it's protected by your password.

- **Today:** what's due, your appointments this week, and who needs a follow-up.
- **Customers:** everyone you're working. Each customer page has:
  - a timeline of texts, calls, emails, visits and notes;
  - next steps and appointments (mark Showed or No-show);
  - the vehicle they're looking at.
- **Pipeline:** drag customers from New to Contacted, Appointment, Showed, Working deal and Sold.
- **Inventory:** in-stock units from [Shoals Outdoor Sports](https://www.shoalsoutdoorsports.com/Inventory/All-Inventory-In-Stock). Search, filter and sort them, then attach a unit to a customer.
- **Claude:** writes follow-ups (a text and an email) in your voice, using the Three Gates playbook from Torque.
  - It can also reply to a customer's last message, and write appointment confirmation, day-of and no-show texts.
  - You copy and send each one yourself, then click **Mark sent**.
  - What you change teaches it. Every 10 edits it proposes an updated "How I sell" profile.
- **Texts:** text customers from your SignalWire number, from their page, from Claude's draft or from the Texts inbox.
  - Their replies land on their timeline and in Texts, with an unread count and a notification.
  - Each text you send shows whether it was delivered.
  - A text from a new number becomes a new customer.
  - STOP marks a customer do-not-text; START clears it.
  - Nothing is ever texted automatically: you press Send every time.
- **Dialer:** the same power dialer as Torque, through your SignalWire number.
  - Calls go one at a time. Nothing is prerecorded and there's no AI voice.
  - Voicemail can either connect you or hang up.
  - The Call button on a customer's page calls just that person.
  - Every result goes on the customer's timeline.

## Put it on Cloudflare (one time)

Everything below is done in the Cloudflare dashboard (dash.cloudflare.com), on the same account as your Torque dialer. Torque CRM runs as a **Worker** with static assets.

1. **Database.** Create a D1 database named exactly `torque-crm` (**Storage & Databases → D1 SQL Database → Create**). Each deploy finds it by that name; there's no ID to copy.
2. **Worker.** Go to **Workers & Pages → Create → Import a repository** and pick **SaveEveryKid/torque-crm**.
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy`

   Every push to `main` deploys by itself.
3. **Passwords.** After the first deploy, open the **torque-crm** Worker, go to **Settings → Variables and Secrets**, and add three secrets (type *Secret*):

   | Name | Value |
   |---|---|
   | `APP_PASSWORD` | The password you'll log in with. Make it long. |
   | `DIALER_URL` | Your Torque dialer address, e.g. `https://torque-dialer.yourname.workers.dev` |
   | `DIALER_PASSWORD` | Your Torque dialer password, the same one you typed into Torque |

   Secrets take effect right away; nothing needs redeploying.
4. **Texting.** Texts go out through your dialer (torque-dialer), which already has your SignalWire login, so nothing else needs to be added on torque-crm.
   - Your dialer needs the texting update once: paste the latest [`signalwire/worker.js`](https://github.com/SaveEveryKid/idea/raw/claude/adoring-lovelace-woaj5n/signalwire/worker.js) into **Cloudflare → torque-dialer → Edit code** and click **Deploy**. **Settings → Texting → Check texting setup** tells you if it's needed.
   - For replies: copy the address from **Settings → Texting**. In SignalWire, go to **Phone Numbers →** your number **→ Inbound Message Settings**, assign a **Script** resource (cXML, external URL, POST) and paste that address.
5. **Website leads (optional).** To have leads from RideWithByron.com land in Torque CRM by themselves:
   - Make up a long random password and add it here as a secret named `LEADS_SECRET`.
   - On the **ridewithbyron** Worker, add two secrets: `TORQUE_SIGNING_SECRET` (the same value) and `TORQUE_WEBHOOK_URL` = `https://torque-crm.<your-subdomain>.workers.dev/leads/intake`.
   - In the site's dashboard (**Admin → Leads**), press **Send test lead to Torque**. A customer called "TEST" shows up here within about 15 seconds; delete it.

   - To also get each lead as a **text on your own phone**, add a variable `LEAD_ALERT_TO` here with your cell number. It goes out through your dialer, like your other texts.

   Each lead goes on the customer with that phone number or email (or makes a new customer), with the unit they asked about, where they found you, and a task to call them. Nothing you've already entered on a customer is overwritten.
6. Open **https://torque-crm.<your-subdomain>.workers.dev** (the address on the Worker's Overview page), log in, and bookmark it. On your phone, use **Add to Home Screen**.

## Instagram cross-posting (one time)

Once this is set up, every listing you publish on Facebook Marketplace with the extension is also posted to Instagram (@ridewithbyron): the same watermarked photos and description, plus 5 hashtags. Listings you posted earlier can be copied over from **Facebook → Marketplace → Your listings** (**Copy to Instagram** on each, or **Copy all to Instagram**). Torque posts copies one every 20 minutes at most, 15 a day, even with Facebook closed. Torque never clicks anything on Facebook: it only notices when *you* click Publish.

It uses Meta's official Instagram API (with Instagram Login), which is free. You do this once:

1. **Make @ridewithbyron a Business account.** In the Instagram app: **Settings → Account type and tools → Switch to professional account → Business**.
2. **Create a Meta developer app.** On a computer, go to [developers.facebook.com](https://developers.facebook.com), log in with your Facebook account and click **My Apps → Create app**.
   - Give it any name (e.g. *Torque Instagram*).
   - For the use case, pick **Manage messaging & content on Instagram**, then finish creating the app.
3. **Add Instagram with Instagram Login.** In the app's dashboard, open **Instagram → API setup with Instagram login** (under the use case you picked).
   - Under permissions, make sure **instagram_business_basic** and **instagram_business_content_publish** are added.
   - If Meta asks you to add the account as a tester first: **App roles → Roles → Add people → Instagram Tester**, type *ridewithbyron*, then accept the invite in the Instagram app (**Settings → Website permissions → Apps and websites → Tester invites**). The app can stay in Development mode: it only ever posts to your own account.
4. **Generate the token.** Still on **API setup with Instagram login**, under **Generate access tokens**, click **Add account** and log in as @ridewithbyron. Then click **Generate token** next to the account.
   - Copy the **token** it shows (a long string). This is a long-lived token: it lasts 60 days, and Torque renews it by itself every week.
   - Copy the account's **Instagram user ID** (the number shown next to the account on the same page).
   - Keep both private: don't paste them into chats or emails.
5. **Add them to Cloudflare.** Open the **torque-crm** Worker → **Settings → Variables and Secrets** and add two secrets (type *Secret*):

   | Name | Value |
   |---|---|
   | `IG_USER_ID` | The Instagram user ID from step 4 |
   | `IG_ACCESS_TOKEN` | The token from step 4 |

6. **Check it.** In Torque, open **Settings → Instagram**. It should say *Connected to Instagram as @ridewithbyron*. Update the Chrome extension when Torque asks (version 0.17.0 or newer).

Good to know:

- **Caption:** your Marketplace description exactly as posted, a blank line, then `#polaris`, a model tag (`#polarisranger`, `#polarisrzr`, `#polarisgeneral`, `#polarissportsman`, or `#polaris` again if none fits), `#sxs #florenceal #theshoals`. Any hashtags already in the description are left out, so there are always exactly 5. No website link and no price is ever added.
- **Photos:** up to 10 per post. Each is fitted inside the shape Instagram allows (4:5 to 1.91:1) by adding white space, never by cropping, so your watermarks are never cut off. Every photo in a post gets the same shape.
- **Duplicates:** a listing already on Instagram (same Facebook listing, unit or stock number) is skipped when you copy.
- **Photos on Cloudflare:** kept in your D1 database only until they're posted. While Instagram downloads them they're at a secret, random address that stops working after 24 hours, and they're deleted once posted.
- **If something goes wrong,** **Settings → Instagram** lists every post (posted, queued, failed) with **Retry**. If Torque can't renew the token, it warns you there; make a new token (step 4) and replace `IG_ACCESS_TOKEN` in Cloudflare.
- Instagram allows 50 posts a day through its API; Torque checks before each post.
- **A Facebook-style token works too.** If your token starts with `EAA` (a system user's token from your business portfolio, or one from Facebook Login), Torque uses `graph.facebook.com` instead, with the same Instagram user ID. It doesn't try to refresh that kind of token or warn that it runs out.

## Your data

- Your customers, history, tasks, call log and what Claude has learned are saved in **your own Cloudflare database (D1)**.
  - They're the same on every device you log in from.
  - Each change saves right away. The sidebar shows **All changes saved**.
  - Other devices pick up your changes when you switch back to them, and every minute.
- **Settings → Download backup** saves everything to one file, as your own copy.
  - **Restore a backup** loads that file back.
  - Restoring a backup from the **Torque Chrome extension** brings over what Claude already learned: your edits, your profile and your call log.
- **Customers → Import CSV** imports any spreadsheet with name and phone columns. A Torque **EXPORT LIST + HISTORY** file also brings each customer's eLead history.
- **Passwords stay in Cloudflare secrets.** The dialer password never reaches the browser:
  - Torque CRM's server adds it when it passes a request to your dialer.
  - Your Anthropic key stays in the dialer, as before.
- Claude only sees one customer at a time, and only when you ask it for a draft.
- Logging in gives that device a cookie that lasts 30 days. Changing `APP_PASSWORD` logs out every device.

## Inventory

The dealer's inventory page searches with Algolia, using a public search-only key built into the page. That key is limited to this dealer's units and the site renews it.

Torque CRM's server reads that page (`/dealer` in `worker/index.ts`; GET only, inventory pages only, cached for 15 minutes). Your browser then runs the same search the website does. **Refresh** re-reads the page.

## For developers

```
npm install
npm run dev:cloud  # the full app (Worker + local database) at http://127.0.0.1:8787
npm test
npm run build
```

For local secrets, create a `.dev.vars` file (it's git-ignored) with `APP_PASSWORD=...` and, optionally, `DIALER_URL` and `DIALER_PASSWORD`.

- `worker/`: the Cloudflare Worker (`index.ts` routes everything):
  - login (`/api/login`);
  - your data (`/api/data`, D1, one row per customer);
  - the dialer pass-through (`/api/dialer`), which adds the dialer password;
  - the dealer page reader (`/dealer`);
  - Instagram cross-posting (`/api/ig`, `/ig/media`, and the 5-minute cron in `instagram.ts`; the caption, duplicate and spacing rules are in `igRules.ts`).

  `wrangler.jsonc` sets up the app files and the D1 database.
- `src/core/`: the Torque modules, used as they are:
  - AI drafting, the context budget, the playbook and learning;
  - the dialer session and SignalWire provider;
  - phone rules and CSV import.

  `src/core/storage/kv.ts` syncs with `/api/data` instead of using `chrome.storage`.
- `src/crm/`: the CRM data (`store.ts`), the bridge to Torque's AI (`record.ts`, `ai.ts`), the inventory reader, the dialer wiring and backups.
- `src/pages/`, `src/ui/`: the screens.
