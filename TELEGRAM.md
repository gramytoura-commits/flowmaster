# mailandrea Telegram Mini App

Accounts, Mail, run details and the full Admin flow editor work in Telegram. Every signed-in Telegram user owns their own runs, credentials and mailboxes. Admin is limited to explicitly configured Telegram IDs. Existing unowned local runs are not automatically assigned to Telegram users.

## Server configuration

Deploy with the existing Dockerfile, persistent `data/runs` storage, and a public HTTPS domain. Set these secrets in the hosting service, never in frontend files:

```dotenv
APP_ORIGIN=https://your-app.example
TELEGRAM_BOT_TOKEN=your-existing-bot-token
TELEGRAM_ADMIN_IDS=123456789
HOST=0.0.0.0
PORT=3000
```

Multiple admin IDs may be comma-separated. Keep the existing Browserless configuration and encrypted settings volume. With `TELEGRAM_BOT_TOKEN` set, all workspace API access requires Telegram sign-in; an admin key alone cannot bypass Telegram authentication. Without it, the existing local web mode remains available. The existing authenticated EmailBot service API remains separate.

## Connect the existing bot

1. In **@BotFather → /mybots → your bot → Bot Settings → Configure Mini App**, enable the Main Mini App and enter your HTTPS app URL. Telegram's menu labels may vary.
2. Set the bot's menu button URL and name through BotFather, or run `node scripts/configure-telegram.js` locally with the environment variables above. This only sets the chat menu button and does not change the bot's webhook.
3. Open the bot in Telegram and tap **Open mailandrea**. The Main Mini App can also launch through `https://t.me/YOUR_BOT_USERNAME?startapp` once configured in BotFather.
4. Confirm your own Telegram ID is in `TELEGRAM_ADMIN_IDS`. Other users see only their own Accounts and Mail; Admin API calls are rejected.

Telegram launch data is verified server-side using Telegram's HMAC scheme, with a ten-minute login window. A signed HttpOnly session cookie lasts 24 hours. HTTPS uses Secure / SameSite=None for Telegram Web embedding. Expired sessions require reopening the Mini App. CSP permits Telegram web origins to embed the app. Credentials and run ownership are checked server-side for every account, mail, logs and cancellation request.

## Solana USDC paygate

### Current checkout: SOL deposit addresses and access codes

Access codes also support **Runs per user**, independent of their redemption/user limit. Blank means unlimited (including older codes). Each user receives their own allowance; every accepted flow start after redemption counts, including failed, cancelled and inspection runs. Invalid or rejected requests do not count. Quotas are enforced on the server using persisted run history and shown on Accounts. Exhaustion blocks new runs but leaves existing mail and account details accessible. Paid accounts and administrators are unlimited; disabling the paygate bypasses quotas.

New checkouts now use **SOL only** and create a fresh deposit address. The welcome screen shows features, the USD price, and a code-redemption form. Admin → Solana paygate → Access codes creates random codes with a maximum number of distinct users; codes are displayed once and stored as hashes. Repeat redemption by an unlocked user does not consume another use. Revoke blocks future redemptions without removing access already granted. Enable Require payment to require either payment or a code.

SOL deposits are checked every minute and on Check payment. Finalized deposits made during the 15-minute quote window unlock the originating Telegram account once the total reaches the requested amount. Funds, including partial/late deposits, forward to the Admin wallet captured at checkout, minus the actual network fee. Admin lists deposit status and can approve access for a verified partial or late payment. Signed forwarding transactions are persisted before broadcasting and retried after failures. Leave the server running to process payments and forwarding.

Back up **both** `data/runs/.settings/sol-deposits.json` and `data/runs/.settings/sol-deposits.key`: generated private keys are AES-256-GCM encrypted and cannot be recovered without the key file. Keep these backups private. Deposit payment and forwarding tests use simulated RPC responses; live-fund forwarding still needs end-to-end verification. Older reference-based invoices remain verifiable through the legacy check API.

The following describes the older reference-based checkout:

Users can now choose **USDC or native SOL**, both sent to your existing receiving wallet. Set a single USD price in Admin (USDC uses 1 USDC per USD). SOL quotes use CoinGecko's live SOL/USD rate, cached for up to 60 seconds, and are valid for 15 minutes. Stale or unavailable rates disable new SOL quotes while USDC remains available. Each quote includes a unique payment reference. Expired SOL quotes can still be verified if the transaction's on-chain timestamp is within the quote window; payments made after the deadline do not automatically unlock access. No per-user deposit wallets or private keys are created.

In **Admin → Solana paygate**, enter a Solana receiving wallet (not its token account), set the USDC price and enable **Require payment**. Telegram sign-in must be configured first. Payment unlocks app access once per Telegram user; admins bypass the gate. Disabling the gate opens access without removing previous purchases.

Users receive a Solana Pay link and QR with the official mainnet USDC mint and a unique reference. **Check payment** finds the transaction by reference, or accepts an optional transaction signature. The server verifies mainnet, finalized success, invoice reference, timestamp and the receiving wallet's net USDC increase. Plain transfers without the reference are not matched. A transaction can be claimed only once. Network fees require SOL in the paying wallet.

`SOLANA_RPC_URL` configures a trusted mainnet JSON-RPC endpoint; a private endpoint is recommended for production reliability. Wallet and price are configurable in Admin; no receiving private key is needed or stored. Back up `data/runs/.settings/paygate.json`, which contains settings, invoices and permanent access grants. Existing invoices retain their original wallet and price after settings change. The gate applies to Telegram workspace users, not the separate authenticated EmailBot service API. Payments have not been exercised with real funds by automated tests.

## Verification

### Chat notifications

The bot sends flow completion notices (success, failure, timeout or cancellation) to the Telegram user who started the run, with a button to open its details. Saved, connected mailboxes are checked for new messages every 60 seconds while the server is running. The first successful check establishes a baseline without announcing old mail; subsequent checks use IMAP UIDs and UIDVALIDITY rather than read/unread flags. Mail notifications include sender and subject, not message bodies or passwords. A reset UIDVALIDITY establishes a new baseline.

Open the bot and press **Start**, or use **Enable Telegram chat notifications** in the Mini App to allow messages. Unsent completion notices and mail cursors are stored in `data/runs/.settings/notifications.json` and retried across restarts. Delivery is at-least-once: a crash after Telegram accepts a message but before saving progress can cause a duplicate. Legacy local runs and EmailBot integration runs do not receive these notifications.

`npm test` covers forged/expired launch data, missing login, user isolation, credential/mail access and admin permissions. Bot launch and live Telegram WebView behavior need verification after the real bot and HTTPS deployment are configured.
