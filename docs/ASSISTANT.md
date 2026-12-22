# How the assistant is set up

The design behind phase 5 in `docs/PLAN.md`. Read it before building a phase 5 item. Facts about outside services were checked on December 21, 2026.

## The idea

Matthew's settings are data, not code. Each saved version holds a **default** (how every call goes), a list of **caller rules** (what changes for certain callers) and **topics** (his products and services). When a call starts, the server turns the live version, the caller's number and the time into one plan for that call: greeting, voice, instructions, allowed actions and limits. The assistant only ever sees that finished plan.

`worker/src/profile.js` becomes the starting default, and the fallback if the database can't be read. There is no second system.

## What a version holds

| Part | What Matthew sets |
|---|---|
| Voice | One voice from Google's list, picked by listening. |
| Personality | How much it says, how formal it is, how long it waits when a caller pauses, and a few sentences in his own words. |
| Greeting | His opening and closing words. The server always puts the "automated, keeps a transcript" sentence between them. |
| Facts | One item each, with a title. The assistant answers only from these. |
| Questions | What to ask before taking a message, in order. Answers are saved by question. |
| Own instructions | Plain sentences, such as "Offer Thursday visits first." |
| Topics | Name, how to recognize it, and its own facts and questions. |
| Caller rules | Below. |

## Caller rules

A rule is **who**, **when** and **what changes**.

- **Who:** one or more numbers, a named group of numbers ("Suppliers"), people who have called before, first-time callers, or withheld numbers.
- **When:** always, or certain days and hours in Central time.
- **What changes:** any part of the default, plus the actions below. Anything left empty stays as the default.

Rules sit in a list Matthew can reorder. **The first one that matches wins, and only that one applies.** Rules never stack, so he can always tell why a call went the way it did. Each call saves the version and rule it used, and the transcript screen shows them. Blocked numbers (2.6) are checked before any rule.

Actions a rule can choose:

- Ring Matthew first, let the assistant answer first, or go straight to voicemail.
- Ask these questions. Mark the message urgent. Tag the call with a topic.
- Use a different voice, greeting, personality, facts or time limit.
- Press a key to accept the call (see "Collect calls").

Matthew can add any wording he likes. A new *kind* of action needs code, because the server has to carry it out and limit it. Never add one that lets the assistant do something the server can't check.

## What no rule can change

Enforced in code where possible, and added after Matthew's own text where it has to be wording:

- Every caller hears that it's automated and keeps a transcript.
- Asking for a person or pressing 0 always tries Matthew. A rule can choose who answers first, not take this away.
- No card, bank, Social Security or password details. The 911 wording stays.
- The daily call limit and the business-wide time limit. A rule can shorten a call, not lengthen it past that limit.
- If a version, rule or voice can't be loaded, the call uses the built-in default. It never goes quiet.

## Faked caller ID

Anyone can fake a number, so a matching number changes manner, not trust.

- **Anything given to the assistant can be repeated to the caller.** Past messages, Matthew's notes about a person, his cell number and other callers' details are never put in the instructions, whatever the rule.
- When a rule has its own greeting or facts, the editor says: "Anyone who fakes this number can hear this."
- Twilio passes along the phone companies' check of the number (`StirVerstat`). `TN-Validation-Passed-A` means the caller's carrier vouches for it. It's often missing. Show it on the call as "Number verified". Don't unlock anything with it.
- If Matthew ever wants private information given out by phone, that needs a passcode checked by the server. Not planned.

## Topics

- Matthew keeps one list. Renaming a topic renames it on old calls. Retiring one hides it from new calls and keeps the old tags.
- During the call the assistant picks from that list with a `set_topic` tool. The server refuses anything not on it. A call can have more than one, and none is fine: it shows as "No topic".
- Matthew can add or remove tags afterwards, including on calls he took himself and voicemails. Each tag records who set it. Once he has changed a call's tags, the assistant can't change them back, even from a late save.
- Topics filter the inbox and count in search.
- The topic list is shared by all versions. A topic's facts and questions belong to a version, so drafts stay private.

## Collect calls

**Pressing keys works.** Twilio's live audio connection now accepts a `dtmf` message that plays keypad tones to the other side, in order with the audio ([Twilio, WebSocket messages](https://www.twilio.com/docs/voice/media-streams/websocket-messages)). No home-made tones. A `clear` message also removes tones that haven't played yet, and a `mark` after the tones reports when they finished.

**Whether such a call reaches this number is unproven.** Twilio's documentation doesn't mention collect calls. Traditional collect calls bill the phone line of the person called. [One jail-call company](https://pigeonly.com/blog/why-you-shouldnt-rely-on-google-voice-to-contact-inmates/) says internet phone numbers generally can't take them, and Google Voice can't. Calls paid from an account set up in advance with the calling service may work. Only a real call will tell.

**Who pays:** the person called. It comes from their prepaid account with that service, or is billed to them ([Securus guide](https://www.mass.gov/doc/securus-friends-family-telephone-services-guide/download)). Our limits can't see or cap that bill. Twilio and Google minutes are extra. So use a prepaid account with no automatic refill.

**How accepting works.** The server does it. The assistant has no tool for it, so nobody can talk it into pressing anything.

1. Matthew adds a rule for exact numbers (not a group, and not "anyone"), types the key, and types words the recording says, such as "to accept". He sets the most calls to accept per day and per month. They start at 1 and 5. The screen says accepting may cost him money.
2. When that number calls, the assistant stays quiet and listens. The server presses the key once, only if it hears those words in the first 45 seconds and the limits have room. The limit is counted before the key is pressed.
3. After the tones finish, it gives the normal greeting to the person on the line.
4. If the line is quiet for 4 seconds, or the words never come, it greets as usual. If the limit is used up, the call goes to voicemail.

**Any other number:** recordings may also accept a spoken "yes". If a call opens with words like "collect call" together with "accept" or "press", the server stops the assistant's voice, sends the call to voicemail, and saves it as "Collect call, not accepted". The assistant is also told never to agree to charges.

A faked number gains little: the tone goes only to whoever placed that call.

**Transfers:** these services warn that adding a third person can end the call, and ringing Matthew's cell may look like that to them. Asking for him still works, so say this on the rule's screen.

## Voice

The Worker uses `gemini-live-1`. Its voices now include a large library with a stated age and accent, and five were tried on the live model and all worked. Google doesn't label voices by race. Samples are in the project's files under `voice-samples`.

| Voice ID | Google's description |
|---|---|
| `en-us-csagent-3` | 36, Northwest, customer service, relaxed |
| `en-us-varo` | 36, Northwest, laid-back and encouraging |
| `en-us-tutor-3` | 37, Northwest, clear and friendly |
| `en-us-concierge-4` | 35, Midwest, energetic |
| `achird` | No age given, General American, warm |

**Matthew picked `en-us-varo` on Dec 21, 2026.** It's the default voice. The list comes from `GET /v1beta/voices` with the Gemini key. A voice is fixed when the call connects, so it can't change partway. Check it when publishing, and if Google refuses it during a call, reconnect once with the built-in voice.

If none of these sound natural enough on a real call:

| Service | Rough cost per minute, before Twilio | What changes |
|---|---|---|
| Gemini (now) | About $0.02 | Nothing |
| [OpenAI realtime](https://www.forasoft.com/blog/article/openai-realtime-api-pricing) | $0.06 to $0.11 (third-party estimate) | A second voice connection to build. About 0.3 seconds to reply, by the same source. |
| [ElevenLabs agents](https://elevenlabs.io/pricing/agents) | $0.08 plus the language model | The largest rebuild. No delay figure published on that page. |

Gemini's own delay on a real call isn't measured yet. The email after each call reports it.

Gemini's free allowance is 20 live connections a day. Sample playback must be saved and reused, never made again on every tap.
