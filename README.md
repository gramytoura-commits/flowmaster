# mailandrea

## Coolify deployment

Deploy the repository's Dockerfile, expose container port 3000, and mount a persistent volume at `/app/data`. Set runtime `BROWSERLESS_TOKEN` and `APP_ORIGIN` (the exact public origin, including `https://`). The container binds to `0.0.0.0`; direct local runs still bind to loopback. `/health` provides a readiness check.

Enable Coolify HTTP Basic Authentication before exposing the app. Authentication is enforced by the proxy; do not publish container port 3000 directly. Keep API keys in Coolify runtime secrets, not build arguments or the repository.

Run `npm ci`, then `npm start` and open http://127.0.0.1:3000. Startup builds the Tailwind stylesheet first. Set `PORT` to change the port. The server binds to this computer only. It runs registered Node scripts without a shell, with at most three concurrent runs and a ten-minute timeout.

## UI development (Tailwind CSS)

The interface uses Tailwind utilities in `public/index.html` and `public/app.js`. Theme colors and base styles live in `src/styles.css`. Keep dynamic class names as complete strings so Tailwind can detect them.

- `npm run build` generates the minified `public/style.css` (do not edit it directly).
- `npm run dev:css` watches UI files and rebuilds CSS while the Node server is running in another terminal.
- The Dockerfile builds CSS in a separate stage; the production image only installs runtime dependencies. Coolify builds it automatically during deployment.

The interface lets you choose a flow, fill its variables, inspect without submitting, review output, and stop a run. History survives restarts; runs active during a restart become `interrupted`.

## Configuration

### Telegram Mini App

See [TELEGRAM.md](TELEGRAM.md) to connect an existing bot, configure HTTPS deployment and Telegram administrator IDs. Telegram mode provides separate accounts and mail for each user, signed Telegram login, and admin-only flow editing and browser management.

### Mail / Postroom

Successful runs with an extracted **`MAIL_CLIENT_PASSWORD`** account variable are ready to open in Mail automatically, including existing runs. Postroom uses that value for IMAP without the manual connect form. A manually connected password takes priority, followed by the extracted variable and then a saved `imapPassword`. The website password is never used as an IMAP fallback.

The Mail tab adapts the Postroom account-picker, read-only inbox, pagination, search and plain-text reader from `gramytoura-commits/smtp-dev-telegram-companion` to this Node/Tailwind workspace. Account cards are sourced automatically from successful, non-inspection Inbox.eu runs with a confirmed `registered` result; pending registrations and Telegram-owned runs are excluded. Duplicate addresses are listed once, using the newest run.

Inbox.eu requires IMAP access enabled and its **special mail-client password**, not the website password. Select a mailbox and connect it with that password. Saved `imapPassword` values are also supported. Connections use TLS to `mail.inbox.eu:993`; allow outbound port 993. Client passwords are encrypted in each run's `mail-secret.json` with `data/runs/.settings/mail.key`; back up both. The existing workspace proxy authentication protects these routes. No Telegram or smtp.dev credentials are required.

Mail is read-only and fetched on demand, 25 messages per page. Opening mail does not mark it read. Message bodies are rendered as text; attachments are listed for opening in provider webmail. Downloads, sending, mailbox mutations, Outlook OAuth and Telegram notifications are not part of this integration. No real-provider connection is exercised by tests.

### Browserless administration

**Extract text → account variable** reads a visible element’s text using its selector. Give it a unique uppercase variable name, such as `ACCOUNT_ID`, and reference it in later actions as `{{ACCOUNT_ID}}`. Extraction can follow account confirmation. Successful visual runs save extracted values in `account-variables.json`; the run page shows **Account variables** with copy buttons. Preview shows extracted values for the current session. Empty text and oversized values fail the action; extracted values are not printed in logs.

**Edit browser actions** is the visual flow editor. Add, remove and reorder Open URL, Fill input, Click, Wait for element, Check checkbox, timed Wait, and Solve CAPTCHA steps. Select **Visual actions** and **Save actions** to execute them instead of the original script. Select **Original script** and save to switch back while retaining your draft steps. Values support registered input variables such as `{{INBOX_USERNAME}}` and a per-run `{{GENERATED_PASSWORD}}`. Keep secrets in the run inputs, not literal action values.

Use **Play / inspect** to open a live Browserless preview with the draft actions. Enter run inputs, select **Start browser**, then **Next step** or **Play remaining**. **Pause** stops after the in-flight action. **Inspect page** lists up to 100 visible main-page inputs, buttons, links, checkboxes and dropdowns, including their selectors; add one as the next step, then execute it. Dropdowns use the Select option action. Completed steps cannot be changed during a preview; restart to replay edits. Preview executes real website actions, but does not import account credentials into the run history or Mail. Close the dialog to close its browser. Sessions expire after 10 minutes, with at most two previews active. Save actions separately to keep edits.

The editor automatically loads the existing browser actions for Inbox.eu, Kraken and Outlook when no saved visual draft exists. **Restore original actions** restores this action list. Optional clicks and stop-if-visible checks represent the existing conditional steps. `{{ACCOUNT_PASSWORD}}` uses the supplied Inbox password or generates one. Original scripts retain their existing recovery and inspection logic.

Inbox.eu also supports a final **Confirm account & save credentials** action: it waits for the configured success text in a visible element, then saves the same password variable used in a Fill step. This makes the account available to Accounts/Mail. Visual mode does not offer Inspect only. Each run snapshots its action plan; later edits apply to future runs. Logs contain step numbers and action types, not submitted values.

Expand **Customize flow** under Admin → Flows to edit the display name, description, launch-button label, website URL used for its icon, and input labels/placeholders. **Save changes** persists the overrides across restarts; **Restore defaults** restores registry presentation while preserving enabled/disabled status. Refresh the flow picker after editing. New runs use the updated name; historic runs retain their original name.

The **Flows** section in `/admin` enables or disables individual flows. Disabled flows are hidden in Create and the server rejects new runs, including integration requests. Existing runs and their history remain available. Settings persist in `data/runs/.settings/flows.json` and apply immediately; refresh an already-open Create page to see the updated availability.

Open **Admin** in the header or visit `/admin`. Paste a Browserless API key; names are assigned automatically (`Browserless 1`, `Browserless 2`, …) and the counter persists across restarts and deletions. Choose the active key or delete old keys. The first saved key is activated automatically; subsequent runs receive the active key as `BROWSERLESS_TOKEN`. Running flows are unaffected. With no active saved key, the server uses its existing `BROWSERLESS_TOKEN` environment variable.

Each key displays remaining units, usage, included allowance and billing-period end from Browserless's `accountSummary` GraphQL API at `https://api.browserless.io/graphql` (the same billing schema used by the official Browserless MCP account tool). The server sends the token in a POST body; it never sends it back to the browser. Balances are **account-wide**, not independent quotas for each key. Keys belonging to the same account share the displayed balance. Readings are cached for 60 seconds; use **Refresh usage** to check again. Missing balances, non-unit plans and provider errors are shown explicitly rather than assumed to be zero. Reading billing data does not start a browser session.

The **Combined usage** card totals remaining, used and included units across all saved keys plus the environment key. Accounts are deduplicated by Browserless account ID, so multiple keys from one account never multiply its allowance. The latest cached reading for each account is used. If some keys cannot be read or some accounts do not report units, the card explicitly shows a partial balance; no balance is invented for missing data. Accounts can have different billing periods.

For hosted access, set `ADMIN_TOKEN` to a random secret of at least 32 characters in Coolify and enter it on the admin page. Keep proxy authentication enabled and use HTTPS. The admin access key stays only in page memory, never browser storage. EmailBot integration credentials do not grant admin access. Local loopback development without `APP_ORIGIN` or `ADMIN_TOKEN` opens administration directly.

API keys are encrypted using AES-256-GCM in `data/runs/.settings/browserless.json`. The encryption key is in the same directory, `encryption.key`; back up the entire `.settings` directory and preserve the `/app/data` volume. Encryption does not protect against someone with access to both files. Responses expose names and the last four characters only. Settings apply immediately without a restart.

The Browserless key is in the ignored `.env` file as `BROWSERLESS_TOKEN`. An existing environment variable takes priority. Install Playwright with `npm install` on other computers; this checkout can also use the bundled Codex Playwright runtime.

Run Inbox directly in PowerShell:

```powershell
$env:INBOX_USERNAME="yourname"
node flows/inbox.js
# Inspect without registering:
node flows/inbox.js --inspect
```

API runs write credentials to `data/runs/<run-id>/inbox-credentials.json`. Credentials are not served by the API. The original `inbox-credentials.json` is preserved at the project root. Direct command-line runs continue to use that root file; move it if registering a different username directly.

## API

- `GET /api/flows` — registered flows and input definitions.
- `POST /api/runs` — launch a flow; returns HTTP 202 and the run.
- `GET /api/runs` — run history and output.
- `GET /api/runs/<id>` — status and output of one run.
- `POST /api/runs/<id>/cancel` — stop a running flow.

```powershell
$body = @{ flowId = "inbox"; variables = @{ INBOX_USERNAME = "yourname" }; inspect = $true } | ConvertTo-Json
Invoke-RestMethod http://127.0.0.1:3000/api/runs -Method Post -ContentType application/json -Body $body
```

Statuses: `running`, `succeeded`, `failed`, `cancelled`, `timed_out`, `interrupted`. A succeeded process means the script exited zero; inspect runs do not create accounts. Logs are limited to the latest 100,000 characters. Local API clients need no authentication; cross-origin browser requests are rejected.

## Add a flow

1. Put a Node script in `flows/`.
2. Add a definition to `flows/registry.json` with a unique `id`, `name`, `description`, `script`, and `fields` array.
3. Each field has `name` (environment variable), `label`, and optional `required`, `pattern`, `secret`, and `placeholder`. Set `supportsInspect: true` only if the script handles `--inspect`.
4. Read inputs from `process.env`, write progress with `console.log`, use `process.env.FLOW_OUTPUT_DIR` for output files, and exit nonzero on failure. Do not log secrets.
5. Restart the server. The new flow appears automatically in the interface.

Run checks with `node --test test/server.test.js`. These use a local fixture and do not register real accounts.


## EmailBot integration
Set `EMAILBOT_INTEGRATION_KEY` to a random secret of at least 32 characters to enable backend-only integration endpoints. Keep Coolify proxy Basic Auth on public HTTPS. EmailBot additionally sends `X-Emailbot-Key`, numeric `X-Emailbot-Owner` and a stable `X-Emailbot-Request` when starting an Inbox run. Service run listing, status, cancellation, recovery and credential results are scoped to that owner.

`GET /api/emailbot/capabilities` advertises version 1. `GET /api/emailbot/requests/<request-id>` recovers an existing run. `GET /api/runs/<id>/result` returns credentials only for a succeeded, non-inspect Inbox run with a matching, regular `inbox-credentials.json` file whose status is exactly `registered`. These routes require the integration secret; public proxy credentials alone are insufficient. Credentials are never added to ordinary run metadata. The integration key is removed from child-process environments. Repeated owner/request IDs return the same run rather than starting signup again.

EmailBot's separate `FLOWMASTER.md` contains deployment order, required proxy credentials and the inbox.eu IMAP password activation caveat. Node tests use fake scripts and never create real mailboxes. Run `node --test test/*.test.js` to include the integration tests.

## Signup-start recordings

`kraken` requires `KRAKEN_EMAIL`; `outlook` requires `OUTLOOK_USERNAME`. Both recordings stop at the password step and do not create an account. Their successful process exit only confirms that checkpoint. They write `result.json` with `accountCreated: false`, then close the browser. `--inspect` only checks that the initial form is visible and never submits it. Completing signup requires extending the recordings with the remaining steps.
