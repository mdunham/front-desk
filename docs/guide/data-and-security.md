# Data, sign-in and costs

What is kept, who can get at it, and what stops a surprise bill.

## The simple version

- Calls, messages and transcripts are kept in one database. No sound is kept, except voicemails, which stay at Twilio.
- Only Matthew can sign in, with a code sent to his email.
- Every request from Twilio is checked for a signature, so strangers can't use the server.
- The assistant pauses before the month's estimate passes a limit Matthew sets.

## Where things are kept

| Kept in | What | Why there |
|---|---|---|
| D1 database | People, calls, messages, transcripts, reminders, topics, texts, sign-ins, every version of the setup | Can be searched and downloaded |
| One Durable Object for the line | Settings, blocked numbers, favorites, running costs, today's count of requests to Google | Works when the database is down, and handles one request at a time |
| One Durable Object per call | That call's record, plan and who has it | Fast, and separate from every other call. Forgotten after 6 hours |
| Twilio | Voicemail recordings | The inbox shows that there is one. Listen in the Twilio console |
| Matthew's email | Notes and transcript of each call the assistant took | A copy that survives anything here breaking |
| Cloudflare's secrets | Keys, Matthew's cell and email | Never in the code, because the repository is public |

### The tables

| Table | One row for each |
|---|---|
| `people` | Phone number. Hidden callers don't get one, because they can't be told apart |
| `calls` | Call: who, when, who took it, whether Matthew made it with Call back, which version and rule were used, and Matthew's note |
| `messages` | Message or voicemail, with the answers to the questions |
| `transcript_lines` | Turn in a conversation |
| `reminders` | "Remind me at 3" that was pressed |
| `usage` | Kind of time a call used, such as assistant seconds |
| `versions` | Version of the assistant's setup |
| `topics`, `call_topics` | Topic, and topic on a call |
| `texts`, `sent_texts` | Text that came in, and text Matthew sent |
| `sign_in_codes`, `sessions` | Emailed code, and signed-in device |
| `search_docs`, `search_fts` | Searchable piece of text, and the index of its words |

Every one of the business's tables has a `business_id`, so a second customer could share the database. Nothing else for more customers is built yet.

**Changing the structure.** Each change is a numbered file in `worker/migrations/`. They run in order, once each. A new one must go in before the code that needs it.

### Search

Database triggers copy anything searchable into `search_docs` as it is saved, and remove it when it is deleted. So no code can forget to update search. Every word typed has to turn up somewhere in the same call or text. Numbers spoken as words, such as "six two oh, triple five", are also stored as digits, so searching for the number finds them.

### How long things are kept

Transcripts are deleted after a year. The Business line screen can change that to anything from 30 days to 2 years. Messages, notes and the list of calls stay. Deleting one call isn't built yet.

**Download** on the Business line screen saves people, calls, messages, transcripts, reminders, usage, topics, texts both ways, and the line's settings as one file. The page asks for each table in pieces and puts them together. If any piece fails, no file is saved. The assistant's setup (greeting, facts, caller rules and their saved versions) and sign-ins aren't in it.

## Sign-in

1. Matthew presses the button. The server makes an 8-digit code and emails it to the one address it knows. There is no box to type an address in.
2. The browser that asked also gets a hidden secret. The code works only together with it. So a stranger can't guess at Matthew's code from another computer.
3. The right code gives that device a session.

| Limit | Amount |
|---|---|
| A code works for | 10 minutes, 5 tries |
| Codes in a day | 20 in all, 8 to one visitor |
| A device stays signed in | Until 90 days without use |

The database holds only scrambled copies (SHA-256 hashes) of codes and sessions. Someone who copied it couldn't sign in with what they found. Matthew can sign out one device or all of them.

**Other protections:**

- Every address under `/api/` needs a session, except the two sign-in steps. The check comes before the list of addresses, so a new one is private without anyone remembering.
- A change must come from the website's own address. Another site can't press buttons for him.
- The addresses under `/web/` are open to anyone, because website visitors have no sign-in. They can only chat with the assistant, start a call or leave a message, within [their own limits](website-calls.md#limits).
- The page may run only its own scripts, even if someone managed to slip code into a caller's name.
- Names and numbers typed into search go in the body of the request, not the address, so they stay out of logs.
- Phone numbers are masked before anything goes to the text model. The live voice is told the caller's own number, so it can ask if that's the best one to call back.
- A website visitor's internet address is never saved. Limits and blocking use a scrambled form of it.

## Privacy

- Every caller hears that it's automated and keeps a transcript.
- Calls Matthew takes himself aren't transcribed.
- The assistant is never given other callers' details, past messages or Matthew's cell number. It can't leak what it doesn't have.
- **Caller ID can be faked.** So a known number changes how the assistant talks, never what it's trusted with. When the phone companies vouch for a number, the call shows "Number verified". Nothing is unlocked by it.
- Google hears the calls the assistant is on. With its billing off, Google may use them to improve its products. Billing has to be on before real customers call.

## What stops a surprise bill

There are three layers. Each works if the others fail.

1. **The companies' own limits.** Twilio is prepaid with automatic refill off, so it can't spend more than the balance. Google can have a monthly cap.
2. **Front Desk's limits,** on the Business line screen:

| Limit | Starts at | Choices |
|---|---|---|
| Money a month | $20 | $5 to $100 |
| Assistant calls a day | 60 | 5 to 100 |
| Longest assistant call | 6 minutes | 3 to 10 |

3. **Fixed limits in the code:** 20 written-helper uses, 5 talk tests, 30 sent texts, 10 website calls and 200 replies in website chats a day. A call back or take over ends at 30 minutes.

**How the money limit works.** Before the assistant starts, the server sets aside the most that call could cost. If there isn't room, the assistant doesn't start. When the call ends, the real estimate replaces what was set aside. If the answer comes too late and the caller was already sent on, it is given back. So several calls at once can't slip past the limit together. The assistant also counts what Google reports during the call. Short, quick turns or long instructions can use up the amount early. Then it wraps up, and before one more turn could go past, it leaves: Matthew's cell rings, or a website visitor gets the message form.

At a limit, Matthew's cell rings once and then callers get voicemail. He gets one email about it. **If the settings can't be read at all, callers get voicemail and no paid assistant time starts.**

**The estimate is meant to come out high.** Some examples from `prices.js`:

| What | Set aside, at most |
|---|---|
| Assistant call, 3 minutes | $0.28 |
| Assistant call, 6 minutes | $0.78 |
| Assistant call, 10 minutes | $1.82 |
| Call back, 30 minutes | $0.84 |
| Take over, 30 minutes | $0.68 |

Longer calls cost more than their share because Google charges for the whole conversation so far on every turn. When Google reports the real use, that figure is used instead.

It hasn't been compared with a real bill. The cost of texts that come in isn't counted. Prices were last checked on December 22, 2026, and are typed into `prices.js`, so they need checking again from time to time.

### Used and left

The Business line screen and the app show meters (`usage.js`). They only inform. Of these, only the monthly limit stops anything.

| Meter | Where the number comes from |
|---|---|
| This month, estimated | The estimate above, against the monthly limit |
| Twilio balance | Twilio's own balance and its total for the month. Asked when the screen opens. The bar is what's used this month out of that plus what's left, so adding money mid-month moves it |
| Google voice, today | Front Desk's own count: one each time it connects to the live voice, for a call or a talk test. A second try with the built-in voice counts too |
| Google text, today | The same count for replies in website chats, Describe a rule, Fix this and typed tests |

**Why Google's is a count.** Google's rate limits page names no simple way to ask what's left, and sends people to AI Studio (checked December 22, 2026). So Matthew types in the daily limit AI Studio shows, under "Google's daily limits" on the website. With none entered there is a count and no bar. Google's day starts over at midnight Pacific.

**What it can miss.** Other programs using the same Google project aren't counted. Google also limits tokens a minute and, on the free tier, calls at the same moment, so it can turn a call down with requests left. When it does, the meter says when. Whether Google counts a call exactly the way Front Desk does is unproven.

**If Twilio doesn't answer,** that meter says it couldn't check and the others still show. Counting never holds up a call: if a count can't be saved, the call goes on.

## Texts

Texts to the business number are saved to the inbox. The server never answers one by itself.

Sending works but is switched off (`TEXTING` in `wrangler.jsonc`) until Twilio approves the business for texting. When it's on, one tap sends one text. Nothing retries itself, and it refuses blocked numbers and people who texted STOP. The website and the app follow the same rules, because the server checks each one.
