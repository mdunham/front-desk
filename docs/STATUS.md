# Status

Keep this under 60 lines. Replace old lines instead of adding to them.

**Phase:** 2, the inbox on the web (phase 1 waits on 1.4, which needs Matthew)
**Next item:** 5.2, the voice and personality screen (`docs/ASSISTANT.md`). 2.7 waits on Matthew

## Waiting on Matthew

- [ ] Upgrade Twilio (auto-recharge off) and buy one 620 number. Set "A call comes in" to POST `https://fd.consult-matt.com/voice`.
- [ ] Then run the five calls in `docs/phase-1-test.md`.
- [ ] For "Call back": in Cloudflare, Worker `frontdesk`, add secrets `TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY_SID`, `TWILIO_API_KEY_SECRET`. Until then the button is hidden.
- [ ] For 2.7: connect Cloudflare to GitHub once. Unverified whether the GitHub billing lock affects Cloudflare's builds.

## Needs a real phone

- [ ] Whether a collect-style call reaches a Twilio number at all (plan 5.9).
- [ ] Everything. Nothing here has taken a real call yet.
- [ ] Off switch: turn the line off, call, and hear voicemail with no ring on your cell.
- [ ] Call back: the cell rings, pressing 1 connects, the other phone shows the business number, and the cell's voicemail never connects anyone.
- [ ] Pressing 0 while the assistant talks rings Matthew.
- [ ] A reminder email arriving at 3 PM from the uploaded Worker.
- [ ] The cost estimate: after the first real calls, compare the Business line screen with the Twilio and Google bills. How often Google reports usage during a call is a guess until then (`reportedCost` in `worker/src/prices.js`).
- [ ] The stall watchdog's timing (nudge after 6 quiet seconds, ring Matthew 5 seconds later).

## Finished

- Off switch on the Business line screen (the `off` setting): callers get voicemail, nothing rings, no assistant time. "Line is off" shows in the header. Tested with pretend calls (Dec 22, 2026)
- 5.1: the setup is saved in versions (one draft, one live, all past ones), with server requests to save, publish and go back under `/api/setup` (`worker/src/setup.js`, `migrations/0005_versions.sql`). No screen yet (5.2). A call reads the live one once; with no database it uses `profile.js`. Also fixed issue #15. Tested with pretend calls in `npm test` (Dec 22, 2026)
- 2.8: "Call back" on a conversation rings Matthew's cell, then connects after a press of 1 (`worker/src/callback.js`). One at a time, US and Canada only, 30 minutes at most. Tested with pretend Twilio in `npm test` (Dec 22, 2026)
- 2.6: Business line screen (the "M" circle): this month's estimate, limits, blocked numbers, transcripts kept, data download (`worker/src/line.js`, `prices.js`, `migrations/0004_blocked.sql`). Tested with made-up calls in `npm test` and a local browser (Dec 22, 2026)
- Plan for the flexible assistant: phase 5 rewritten and moved ahead of Android, design in `docs/ASSISTANT.md`. Matthew picked the voice `en-us-varo`. It is set in `worker/wrangler.jsonc` and needs an upload (Dec 21, 2026)
- 2.5: search across names, numbers, messages, transcripts and notes (`worker/src/search.js`, `worker/migrations/0003_search.sql`). Numbers read out as words are found by their digits. Texts are a new source in the same index. Tested with made-up calls in `npm test` and a local browser (Dec 22, 2026)
- 2.4: transcript screen, Done and Reopen per request, and "Remind me at 3" (an email to Matthew at 3 PM Central, `worker/src/reminders.js`). The every-minute cron sends them. Tested with made-up calls in `npm test` and a local browser (Dec 21, 2026)
- 2.3: the web inbox (All, Needs you, Missed, one conversation per number) in `worker/src/inbox.js` and `page.html`. Look: "Direction" in `docs/DESIGN.md` (Matthew asked for a modern, utilitarian AI product he could sell; ask Codex for design feedback on screens). Tested with made-up calls in a local browser (Dec 21, 2026)

- Starter code: 1.1: starter merged (PR #1) with Codex's four findings fixed. 31 of 31 pretend-call tests pass (Dec 21, 2026)
- 1.2: pressing 0 during the assistant's part rings Matthew. 35 of 35 tests pass (Dec 21, 2026)
- 2.1: every call, message, voicemail and transcript is saved to a D1 database (`worker/migrations`, `worker/src/store.js`). 47 of 47 tests pass (Dec 21, 2026)
- 2.2: sign-in with an emailed code, a session per device, sign out everywhere (`worker/src/signin.js`, `page.html`). Works in a real browser through a local copy of the forwarder. 71 of 71 checks pass, plus the pretend Twilio ones (Dec 21, 2026)
- Extra, not in the plan: pretend Twilio (`npm run call`, see `worker/pretend-twilio/README.md`) to talk to the assistant from a laptop. Matthew said the test call went great (Dec 21, 2026). It proves nothing about the phone network

## Cloudflare

- Address: https://fd.consult-matt.com (Twilio webhook: POST `/voice`). It answers from outside; live audio through it is unproven. Fallback: https://frontdesk.md-inventory.workers.dev.
- DNS stays at Hostinger. `fd` points at the Pages project `frontdesk-door`, whose only code is `worker/door/_worker.js`.
- The Worker there runs `main` at 5cbf27b (search included), and the every-minute schedule runs cleanly. Matthew signed in with a real emailed code (Dec 21). Uploads are manual until plan 2.7. Not yet proven there: a call saving to the live database.
- The next upload needs, in this order: first apply `worker/migrations/0004_blocked.sql` and then `0005_versions.sql` to the database (without them, new code can't save calls or show the inbox), then every file in `worker/src`, including the new `line.js`, `prices.js` and `setup.js`, plus the plain settings `MONTHLY_LIMIT` = `20` (new) and `VOICE` = `en-us-varo` (changed). No new Durable Object class. Call back adds no migration, but needs the new `callback.js` and the three Twilio secrets above.

## Learned the hard way

- GitHub Actions is dropped (account locked over billing). Run `npm test` yourself before merging.
- Settings, blocked numbers and running costs live in one Durable Object named `line:consult-matt`, so uploads don't undo them. Values in `wrangler.jsonc` are only where they start.
- Each assistant call sets aside the most it could cost, then swaps in the real estimate when it ends. The assistant pauses when there isn't room for one more. If the settings can't be read, no paid time starts.
- At a limit, Matthew's cell rings once, then voicemail. Blocked callers go straight to voicemail (a caller always reaches something), with no ring, email or open request. Hidden numbers can't be told apart, so one setting covers them all.
- Search is kept by database triggers. A new searchable table needs its own insert and delete triggers, as in `0003_search.sql`. D1 limits a LIKE pattern to 50 bytes.
- A call's Durable Object can write to the database up to three days later, so deleting a call (not built yet) must clear that object too.
- Twilio rings about 5 seconds longer than the timeout you give it.
- Twilio's free trial blocks live audio and forwarding, so real calls need an upgraded account.
- New web routes go in `signedInApi` in `worker/src/signin.js`, where a session is already required. Anything that changes data must send the page's own `Origin`.
