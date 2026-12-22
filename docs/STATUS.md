# Status

Keep this under 60 lines. Replace old lines instead of adding to them.

**Phase:** 1, one real call
**Next item:** 1.4 (needs Matthew)

## Waiting on Matthew

- [ ] In Cloudflare, Worker `frontdesk`, Settings, Variables and Secrets: put your real `TWILIO_AUTH_TOKEN` over the placeholder (`OWNER_CELL` and `OWNER_EMAIL` are set).
- [ ] Run the five calls in `docs/phase-1-test.md`, after the Worker is updated.
- [ ] Upgrade Twilio (auto-recharge off), buy one 620 number, point it at the Worker (rest of phase 1, "Matthew's part").

## Needs a real phone

- [ ] Everything. Nothing here has taken a real call yet.
- [ ] Pressing 0 while the assistant talks rings Matthew.
- [ ] The stall watchdog's timing (nudge after 6 quiet seconds, ring Matthew 5 seconds later).

## Finished

- Starter code: 1.1: starter merged (PR #1) with Codex's four findings fixed. 31 of 31 pretend-call tests pass (Dec 21, 2026)
- 1.2: pressing 0 during the assistant's part rings Matthew. 35 of 35 tests pass (Dec 21, 2026)
- 1.3: phone test script in `docs/phase-1-test.md` (Dec 21, 2026)
- Extra, not in the plan: pretend Twilio (`npm run call`, see `worker/pretend-twilio/README.md`) to talk to the assistant from a laptop. Its 19 checks pass with a stand-in voice. Not yet tried with the real Gemini voice or on Windows, and it proves nothing about the phone network (Dec 21, 2026)

## Cloudflare

- Worker: https://frontdesk.md-inventory.workers.dev (Twilio webhook: POST `/voice`). Not yet checked from outside.
- Uploads are manual until plan 2.7. Merging does not update it, and the uploaded copy is the starter (no press 0).

## Open problem

- GitHub Actions: every `test` run ends in `startup_failure` with no jobs, so run `npm test` yourself before merging. Matthew was asked for the error on the run page.

## Learned the hard way

- Twilio rings about 5 seconds longer than the timeout you give it.
- Twilio's free trial blocks live audio and forwarding, so real calls need an upgraded account.
