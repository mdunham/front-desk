# Rules for every AI working here

Claude builds. Astra (through Codex) reviews. Matthew decides. He is a seasoned developer with a full-time day job, usually reading on his phone, so write to him briefly and in plain language.

## Start of every session

1. Read `docs/STATUS.md`. It says what's next.
2. Read only the phase you're working on in `docs/PLAN.md`. Open one screen file from `docs/design/` only when you're building that screen.
3. Don't survey the whole repository.

## Commands

- Worker tests: `cd worker && npm ci && npm test` (pretend calls, no accounts needed)
- GitHub Actions is not used. Run the tests yourself before merging, and put the result in the pull request.
- Android: Claude builds it in its cloud workspace (see `docs/PLAN.md`, 3.3). Don't build it on Matthew's laptop, which has two cores.

## How work moves

- One pull request per item in the plan. Aim for under 400 changed lines, not counting lock files.
- Branches: `claude/<short-name>` from `main`.
- `main` is where finished work collects. `live` is the real phone line. **Only Matthew merges into `live`.** Never push to it.
- Commit and push at every working step. A usage limit can stop you at any moment, and unpushed work can be lost.
- The last commit of every pull request updates `docs/STATUS.md`.

## Done means

- Tests pass, and the new behavior has a test. A bug fix starts with a test that fails.
- Every important Astra finding (P0 or P1) is fixed, or answered with a reason.
- The page in `docs/guide/` that describes what you changed is updated in the same pull request. That covers new screens, labels, limits, prices and choices of technology, with the reason for the choice. If nothing there needed changing, say so in the pull request.
- You ran it. If it can only be proven on a real phone, add it to "Needs a real phone" in `docs/STATUS.md`. Never write that a call worked unless Matthew or a call log shows it.

## Rules that don't bend

- Keys, tokens and passwords never go in the repository, a chat, a log or a test. Matthew types them into Cloudflare, Google or Twilio himself.
- Matthew's cell number and callers' details never go in the repository. Use 555 numbers in tests and samples.
- Every caller hears that the assistant is automated and keeps a transcript. Saying "Matthew" or pressing 0 always tries a person.
- Every request from Twilio is checked for its signature. Every app request needs a signed-in session.
- No caller ever hears dead air. Every path ends in a person, the assistant or voicemail.
- The server decides who gets a call. Apps ask, and show only what the server confirms.
- Nothing texts or calls a person unless Matthew pressed the button.
- Don't spend money, buy anything, or turn on billing. Put it under "Waiting on Matthew".
- Don't use Matthew's employer's name, brand or systems anywhere.
- No new dependency without a one-line reason in the pull request.

## Code Review Rules

For Codex reviews. Report only problems that could hurt a real call, a real caller, or the bill:

- A path that leaves a caller in silence, in a loop, or hung up on
- Two devices, or a device and the assistant, both getting the same call
- A tap that arrives late and acts on a call that's already answered or over
- A request that skips the Twilio signature or the sign-in check
- A secret, a real phone number or a transcript in code, logs or tests
- Paid work that can start twice, never stop, or run past a limit
- A draft of the assistant reaching a real caller before it's published
- One caller hearing or seeing another caller's details

Skip style, naming and formatting.
