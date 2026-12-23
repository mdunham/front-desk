# Front desk

An automated phone assistant for Consult Matt. It answers your Twilio number, talks using Gemini's live voice, takes messages, emails you the notes, and rings your cell when someone asks for a person or anything breaks. It runs on Cloudflare, so your laptop can be off.

## Set it up (once)

1. Install Node.js 22 or newer from nodejs.org.
2. Get three things ready:
   - **Twilio**: an upgraded (paid) account and one local number with Voice. The free trial blocks live audio and forwarding, so this can't run on it. Leave auto-recharge off, so your prepaid balance is a hard spending limit.
   - **Gemini**: an API key from aistudio.google.com with billing turned on. Billing off is fine for tests with made-up details. Turn it on before real callers, because on the free tier Google may use what callers say to improve its products.
   - **Resend**: an API key. The built-in test sender (onboarding@resend.dev) only delivers to the email you signed up with, which is all this needs.
3. In this folder, run:

       npm install
       npm run setup

   Paste each private value when asked. Never put them in a file, a chat or GitHub.
4. In the Twilio console, open your number. Under Voice, set:
   - **A call comes in**: Webhook, POST, `https://fd.consult-matt.com/voice`
   - **Primary handler fails**: a TwiML Bin containing `<Response><Dial>YOUR CELL</Dial></Response>`, so calls still reach you if Cloudflare is down.
5. Set a spending alert in both Twilio and Google.
6. Call it.

## How a call reaches you

Your cell rings first, showing your business number. Save that number as a contact, like "Consult Matt line". When you pick up:

- Press **1** to take the call.
- Press **2**, hang up or ignore it, and the assistant takes over.

While the assistant is talking, a caller can press **0** to ring your cell.

To have the assistant answer right away, or only your cell ring, use **Who answers** on the Business line screen.

## Try to break it

Call at least 10 times before you give anyone the number. Check that it:

- says it's automated
- reads your name and number back correctly
- stops when you talk over it
- rings your cell when you say "talk to a person" or press 0
- plays the Cottonwood demo when you ask for one
- refuses a card number
- tells you to get out and call 911 if you say you smell gas (tell it that you're testing afterward)

## Change what it says

Use the Assistant screen. `docs/guide/setting-up-the-assistant.md` has worked examples. `src/profile.js` holds only the built-in setup, used until a version is published. Limits, blocked numbers and how long transcripts are kept are on the web app's Business line screen.

## Make it feel quick

Each call email shows the reply delay. Aim for about 1 second typical.

- `PAUSE_MS` in `wrangler.jsonc` is how long a caller must pause before it answers. 500 is a good start. Go up to 700 if it cuts people off. Going much lower splits people's sentences.
- Change one thing, call five times, and compare the emails.
- Test from a quiet room on a normal cell call, not speakerphone.

## Good to know

- "Remind me at 3" on an open request emails you once at the next 3 PM Central. Nothing is sent unless you press it.
- Call notes and transcripts go to your email and to the database, which keeps transcripts for a year (or what you pick on the Business line screen). If the database is down, calls carry on and are saved when it's back, for up to three days. Workers logs show errors, not conversations.
- Sign in at https://fd.consult-matt.com with a code sent to `OWNER_EMAIL`. A device stays signed in until it goes 90 days unused, and you can sign out one device or all of them.
- "Call back" on a conversation rings your cell. Press 1 and it calls them from your business number. A call back ends at 30 minutes.
- At most 20 sign-in codes go out a day, 8 to one visitor, so a stranger can't flood your inbox. If a stranger uses them all up, signed-in devices keep working. To sign in on a new one that day, run `npx wrangler d1 execute DB --remote --command "DELETE FROM sign_in_codes"` in this folder.
- No audio is recorded unless a caller leaves a voicemail.
- It never sends texts by itself. Matthew can send one from the website once carrier registration is approved and `TEXTING` is on.
- `npm test` runs pretend calls with no accounts. `npm run logs` shows live errors.
- If calls cut out on Cloudflare's free plan, check the logs for a CPU limit. The $5 a month plan raises it.
