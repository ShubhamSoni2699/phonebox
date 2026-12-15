# Track-IT debit entries by voice in PhoneBox

The owner wants to say “Dexter, record a debit of two hundred and fifty rupees from SBI Savings today for lunch,” see the proposed Track-IT entry, and approve it on the phone. The first target is the PhoneBox Android panel with the laptop agent online.

## What is in place on 10 December 2026

- PhoneBox already detects “Dexter” and uses Android speech recognition for the command. The running laptop agent reported Claude Code as its assistant. Its owner MCP integration reads Claude’s configuration. Registering a Gemini tool alone does not route a Dexter turn to Gemini.
- The owner uses Antigravity CLI (`agy` 1.5.28). Its `track-it` entry lives in `~/.gemini/config/mcp_config.json`. `agy mcp list` reports an enabled HTTP connection configured for `https://track-it-3-0.vercel.app/api/mcp`. The previous OAuth client ID returned 404 from the Track-IT project's OAuth client registry.
- The installed `agy acp` answered an Agent Client Protocol v1 initialization as “Antigravity ACP Server.” Permission callbacks, authenticated tools and handset confirmations still need integration testing.
- The hosted endpoint returned an OAuth challenge (401) and its protected-resource metadata returned 200. An authenticated Gemini session and a debit from the handset are still pending. The two local Track-IT MCP test suites for HTTP and confirmation passed all 36 tests using fixtures.

## Complete the laptop registration

1. **Registered in Supabase.** The public client **PhoneBox Gemini CLI** has ID `dac18751-1f68-46cd-a256-fffe0a492693` and token authentication method **none**. Its registered callbacks include `https://antigravity.google/oauth-callback` for `agy` and the earlier Gemini CLI loopback callback. A certificate-verified PKCE request using the Antigravity callback returned HTTP 302 to Track-IT’s consent page.
2. **Configured on the laptop.** The dedicated ID is saved under `mcpServers.track-it.oauth.clientId` in Antigravity’s MCP config. Antigravity handles the OAuth code and session on the laptop.
3. **Sign in using Antigravity.** The laptop’s Wi-Fi DNS answer for the Supabase issuer failed TLS, and Antigravity logged an authorization-server metadata discovery failure. From a network that can reach the issuer, open `/mcp`, highlight `track-it`, press Enter and choose **Restart**. Once the server shows **[Auth Needed]**, open its row again, use the arrow keys to select **Authenticate**, and press Enter. Complete consent in the browser and paste the returned authorization code into Antigravity’s prompt. Verify the server shows **[Authed]**.
4. **Verify production tool access.** Track-IT checks the ID against the Vercel Production `MCP_ALLOWED_CLIENT_IDS` and `MCP_WRITE_CLIENT_IDS` lists. If either grant is missing, append the ID to the existing comma-separated value and redeploy the current production deployment. Verify with an authenticated lookup and an expense preview. The server write grant includes additional tools. Limit the dedicated Dexter session to account, member and category lookup, transaction lookup, expense preview and commit.

On 10 December, the normal `agy` session logged a Supabase metadata discovery failure and displayed `Unauthorized` without an authentication badge. A temporary terminal session using a verified public DNS answer for the issuer displayed **[Auth Needed]**. Selecting **Authenticate** opened Antigravity’s authorization-code prompt. Supabase accepted a separate PKCE request with the same `email offline_access` scopes and redirected to Track-IT consent. This confirms the menu and sign-in start. User consent, authenticated tool discovery and access after token refresh still require verification. The DNS override applies only to that temporary session.

[Antigravity CLI MCP manager](https://antigravity.google/docs/mcp/#interactive-mcp-manager) · [Supabase OAuth setup](https://supabase.com/docs/guides/auth/oauth-server/getting-started)

## Connect Dexter to the debit tools

1. Add an opt-in Track-IT route to the laptop assistant for explicit Track-IT and debit-entry requests. Carry the transcript, the turn ID and the current date in Asia/Kolkata. Capture the date once when the user says “today,” including when a clarification or approval spans midnight. The laptop’s existing assistant continues handling other commands. Start with a dedicated Gemini session limited to the Track-IT tools. Verify its effective tool list and approval behavior against the installed client before enabling it on the phone.
2. Have Gemini resolve the account and category using Track-IT’s lookup tools and prepare `cash_add_transaction_preview` with `type=expense`, a positive rupee amount, ISO date and a short title. Preserve paise. If “SBI” matches two accounts, ask which one using their masked identifiers. If the user omitted a purpose or multiple categories fit, ask for the missing detail. A corrected amount or account requires a fresh preview.
3. Display the **exact summary returned by Track-IT** on the handset. It includes the amount, date, account, holder, category and remark. Bind the pending approval to this turn, summary and preview token. The direct voice path and the transcript-review path must both require a separate confirmation for the financial write. The first version should use the existing handset **Allow** action. A reviewed transcript alone authorizes no entry.
4. Only after approval, execute `cash_add_transaction_commit` once with the original token and summary. Show the transaction ID Track-IT returns. On decline, expiry, disconnect before approval or cancellation, discard the pending preview. If the response is lost after sending the commit, show “Save status unknown” and check recent entries. Track-IT’s current replay guard is in memory per server instance, so an automatic retry after a timeout could produce a second debit.

## Speech recognition on the Galaxy J6

The prior ADB check of the SM-J600G recorded Android 10 (API 29) with `armeabi-v7a,armeabi`. The handset was unavailable over ADB during this review. PixelBoard publishes a patched Gboard keyboard for `arm64-v8a`. Its documented integration is dictation into a focused text field. It exposes no documented speech-recognition SDK for Dexter’s wake-word path. Its published build is incompatible with the recorded J6 Android installation. On a compatible handset it could be evaluated in an editable transcript field.

Use the J6’s existing speech recognizer for the first end-to-end test. Use synthetic accounts and try “fifteen” versus “fifty,” “one thousand five hundred,” an amount with paise, similar account names, and Hindi/English phrases the owner actually uses. Compare exact amount, account and date, count clarification requests, and time the end of speech to the preview. If this misses important fields, compare a laptop-hosted multilingual recognizer on the same utterances before choosing a replacement. Keep the existing mic privacy switch effective for every input path.

[PixelBoard compatibility](https://github.com/Akshayykadam/PixelBoard#compatibility-matrix) · [PhoneBox dictation](../../../android/app/src/main/java/net/oxog/phonebox/deskpanel/Dictation.kt)

## Acceptance

- An authenticated Gemini session can list the selected tools and resolve an account. A sign-in failure gives the phone a distinct message.
- A spoken request produces a correct preview on the connected phone. An ambiguous request asks a question. A declined or expired preview produces zero entries.
- A confirmed fixture debit produces one entry with the expected account, amount, date, title and category. Double taps, a late confirmation from a previous turn, and a timeout after send cannot initiate a second commit from PhoneBox.
- An owner-selected real entry can be checked against Track-IT using its returned transaction ID. No production ledger entry is necessary to exercise registration, speech recognition or preview.
