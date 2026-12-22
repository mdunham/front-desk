# Testing and uploading

How a change is proven, and how it gets to the real line.

## The simple version

Tests pretend to be the phone company, the voice and the email service. They run the real server and make hundreds of checks in a few minutes, without a phone or an account. A change goes into `main` when they pass. That doesn't touch the real line. Putting it there is a separate step.

## The tests

| Command | Where | What it does |
|---|---|---|
| `npm test` | `worker/` | Runs the server with a pretend Twilio, Gemini, text model and Resend, and an empty database |
| `npm run call` | `worker/` | A pretend phone in the browser. You talk to the real Gemini voice through a laptop |
| `./gradlew testDebugUnitTest` | `android/` | Checks the app's code without a phone |

`npm test` runs four files. `order.mjs` runs the server's own code with things arriving in an unlucky order, such as a hang-up while money is being reserved. `run.mjs` starts the server and goes through every kind of call, calling the other test files as it goes. `pretend.mjs` checks the pretend phone itself. `page.mjs` checks how the website behaves on a bad connection.

The pretend Gemini follows a script for each test: answer normally, go silent, drop the connection, refuse the voice. That is how the tests prove a caller is never left in silence, which would be hard to cause on purpose with the real one.

**What tests can't prove:** sound quality, delay, what a carrier's voicemail does, whether the real Gemini follows its instructions, and whether another company's machine accepts a keypad tone. Those go on the "Needs a real phone" list in [`STATUS.md`](../STATUS.md). `docs/phase-1-test.md` is the script for the first five real calls.

## From a change to the real line

1. A branch, with a test for what changed.
2. A pull request. The other AI, Codex, reviews it for anything that could hurt a call, a caller or the bill.
3. Merge into `main`. **This changes nothing on the phone line.**
4. Upload to Cloudflare. This does.
5. At the end of a phase, Matthew merges `main` into `live`, the record of what he has approved.

Tests run in Claude's workspace, because GitHub's own test service doesn't run on this account.

### Uploading the server

```
cd worker
npm ci
npm run deploy
```

That does two things in order: it applies any new database steps, then uploads the code. The order matters, because new code can't save calls to a table that isn't there.

- Settings on the Business line screen, the assistant's setup, secrets and calls all survive an upload.
- `STATUS.md` says what is uploaded now.
- To go back, upload the older version of the code, or use the version list in Cloudflare. The database isn't undone. Every database step so far only adds things, so older code still works with it.
- The website is part of the server, so it's uploaded with it.

### Building the app

```
cd android
./setup-android.sh
export ANDROID_HOME="$HOME/android-sdk"
./gradlew testDebugUnitTest assembleRelease
```

The app to install is `app/build/outputs/apk/release/app-release.apk`. Its version number is the number of commits, so it always goes up. Until Matthew makes a signing key, each build has a throwaway one, and the old app has to be uninstalled first.

### Private values

`npm run setup` asks for each and sends it straight to Cloudflare. None are in the repository.

| Name | What it is |
|---|---|
| `TWILIO_AUTH_TOKEN` | Checks that requests really come from Twilio |
| `TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY_SID`, `TWILIO_API_KEY_SECRET` | Let the server place and move calls |
| `GEMINI_API_KEY` | The voice and the text model |
| `RESEND_API_KEY`, `RESEND_FROM` | Sending email |
| `OWNER_CELL`, `OWNER_EMAIL` | Where to ring, and where to write |

Settings that aren't private, such as which Gemini model to use, are in `worker/wrangler.jsonc`.

## If something goes wrong on the real line

| What happens | Look at |
|---|---|
| Every call fails | The saved Twilio token may not match the account's. The server answers 403 when it doesn't |
| Calls connect with no sound | The forwarder at fd.consult-matt.com. Try the fallback address in `STATUS.md` |
| Calls cut out partway | Cloudflare's logs, for a CPU limit |
| The assistant never answers | The Business line screen: off, or a limit reached |
| Nothing works and people are calling | Twilio's "Primary handler fails" setting can send calls straight to the cell. `worker/README.md` has the steps |

`npm run logs` shows errors as they happen. The logs are written to leave out what callers say.
