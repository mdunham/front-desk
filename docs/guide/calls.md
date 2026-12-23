# What happens on a call

The path of a call through the server, from the first ring to the last email. The code is mostly in `worker/src/index.js`.

## The simple version

1. Someone calls. Twilio asks the server what to do.
2. The server checks who it is. Blocked callers, and everyone while the line is off, get voicemail.
3. Matthew's cell rings for about 18 seconds. He presses 1 to take the call. If he doesn't, the assistant answers.
4. The assistant talks, and takes a message if there is one.
5. If the caller asks for Matthew or presses 0, his cell rings.
6. Afterwards Matthew gets an email, and the call is in the inbox.

Steps 3 and 4 change with "Who answers" and with caller rules. One rule holds everywhere: **a caller always ends up with a person, the assistant or voicemail, never silence.**

## How Twilio and the server talk

Twilio doesn't know anything about Front Desk. At each step it calls an address on our server and asks what to do next. The server answers with TwiML, a short list of instructions. When Twilio has finished them, it calls the next address.

For example, this answer rings Matthew's cell for up to 13 seconds, then asks `/ai` what to do:

```xml
<Response>
  <Dial timeout="13" callerId="+16205550999" action="/ai">
    <Number url="/screen?c=CA...">+16205550123</Number>
  </Dial>
</Response>
```

Twilio rings about 5 seconds longer than it is told to, so the server asks for 5 less than the setting.

| Address | When Twilio calls it | What the server answers |
|---|---|---|
| `/voice` | A call comes in | Ring the cell, start the assistant, or voicemail |
| `/screen`, `/screened` | Matthew's cell picked up, then pressed a key | "Press 1 to take it, or 2 to send it to your assistant" |
| `/ai` | The cell stopped ringing | Nothing if Matthew took it, otherwise start the assistant |
| `/media/...` | The live audio connects | A WebSocket, not TwiML |
| `/after` | The assistant is off the call | Hang up, ring the cell, or voicemail. If only the audio connection dropped, or never started within 20 seconds, the caller may still be there, so it rings the cell. If the cell was already ringing for a take over, that ring is stopped first |
| `/dialed` | The cell stopped ringing, and the assistant isn't next | Hang up if he took it, otherwise voicemail |
| `/zero` | The caller pressed 0 before a voicemail | Ring the cell |
| `/recorded` | A voicemail was left | "Thanks. Goodbye." and an email |
| `/status` | The call changed state | Nothing. It tells the server the caller hung up, which also ends the paid voice if it is still on. If Matthew was on the call, this ends it, because Twilio often doesn't report the end of the dial when the caller hangs up first |
| `/handoff` | Matthew gave his call to the assistant | Start the assistant to take a message |
| `/callback...`, `/takeover...` | During Call back and Take over | See below |
| `/sms`, `/sms/status` | A text came in, or a sent one changed state | Nothing |

**Every one of these is checked for Twilio's signature.** Twilio signs each request with a secret only it and the server know. A request without the right signature gets a 403 and nothing else happens. So a stranger who finds the address can't run up the bill. The audio address uses its own code, made from the call's ID and the same secret, because a WebSocket request isn't signed that way.

## Deciding who gets the call

`/voice` does three things at once: saves the call, checks the settings, and works out the assistant's plan for this caller. Each has two seconds. If one fails, the call goes on without it.

Then it goes down this list and stops at the first that fits:

1. The call came from the business number itself, which means it was forwarded in a loop: voicemail.
2. The caller is blocked, or hides their number and the setting says voicemail: voicemail, with no email.
3. The line is off: voicemail.
4. A caller rule says straight to voicemail: voicemail, but pressing 0 tries Matthew.
5. Someone has to answer, and this decides who, in order:
   - the caller rule, if it says
   - a favorite rings Matthew
   - during work hours, the assistant
   - the usual choice on the Who answers page
6. Only Matthew: ring his cell, then voicemail.
7. The assistant is out of money or calls for now: ring his cell once, then voicemail.
8. Otherwise ring his cell first, or start the assistant right away.

The last three parts of step 5 are the whole of `route.js`, 20 lines long. The settings are asked for twice. If they still can't be read, the caller gets voicemail and nothing rings: the server can't tell if this caller is blocked or the line is off.

## The referee

A call can ring in more than one place, and several things can happen in the same second: Matthew presses 1, the ringing times out, the caller hangs up. Only one can win. The referee (`referee.js`) decides.

It is one function, `decide`. It takes what is known about the call, one event and the time, and gives back the new state and yes or no. It does nothing else, so the tests can try every pair of events. The call's Durable Object runs it one event at a time.

| Event | Meaning |
|---|---|
| `ring` | The phones started ringing. Each time is a new round, with a number |
| `answer` | An app says it is picking up. It has 10 seconds to do it |
| `connect` | A phone really picked up. On the cell, that means 1 was pressed |
| `pass` | "Let assistant answer", or 2 on the cell |
| `timeout` | Nobody took it |
| `hangup` | The caller left |

The first valid choice wins. Anyone later is told why: "Answered on your cell", "The assistant has it", "The caller hung up." A tap from an earlier round is refused, so a slow phone can't act on a newer ring.

Matthew has to **press 1** on his cell. Without that, his carrier's voicemail could pick up and swallow a customer.

The parts for apps ringing are built and tested, but no app rings yet (plan item 3.2).

## While the assistant talks

The server reserves money for the longest this call could cost, starts connecting to Gemini early so the greeting is ready, and only then tells Twilio to open the live audio. That order matters: the call has its time limit, shortened by a caller rule if there is one, before any audio starts. If the caller hung up while the money was being reserved, Gemini is never called and the money is given back. If the assistant can't be reached, the caller gets Matthew's cell or voicemail, and the money is given back too. From there it is the `Call` object's job. [The voice](voice.md) covers it.

A call with the assistant ends in one of these ways, and `/after` acts on it:

| Ending | What the caller gets |
|---|---|
| Finished | Goodbye, then the call ends |
| Asked for Matthew, or pressed 0 | "Connecting you now", and his cell rings for 20 seconds. No answer means voicemail |
| Something broke | "Sorry, I'm having trouble. Let me ring Matthew." |
| A collect call that wasn't accepted | Voicemail, and 0 tries Matthew |

## Pressing a key to accept a call

For a number Matthew listed, the server can press a key when a recording asks for one. The code is `collect.js` and the `press`, `greet` and `hearRecording` functions in `index.js`. The steps to set it up are in [Setting up the assistant](setting-up-the-assistant.md#example-6-press-5-to-accept-a-call-from-one-number).

1. The rule makes the assistant answer first. A recording can't be left ringing a cell.
2. The assistant stays silent. The server drops anything it tries to say or do.
3. Gemini writes down what it hears. The server looks for the rule's words in that text. "Press five" and "press 5" count as the same, and punctuation doesn't matter.
4. On a match, the server first counts this call against the daily and monthly limits. That happens before the key, so two calls at once can't both use the last one.
5. It sends the key once, as a tone message to Twilio, and then waits for Twilio to say the tone finished.
6. The assistant greets whoever is on the line.

If the line goes quiet for 4 seconds, or 45 seconds pass, it treats the caller as a normal person and greets them. If the limits are used up, the call goes to voicemail.

The assistant has no way to press a key itself. So no caller can talk it into accepting.

From a number that isn't listed, a recording that says "collect call" and "press" or "accept" gets voicemail, and the inbox says "Collect call, not accepted".

**This is built and tested only with pretend calls.** Three things need a real one: whether such a call reaches a Twilio number at all, whether Gemini writes the words down while it stays quiet, and whether the other side accepts the tone.

## Taking over, handing off, calling back

If Matthew presses 1 and his phone drops before Twilio has joined the two, he never had the caller. So the call goes on to what was next: the assistant, or voicemail.

**Take over** (`takeover.js`). Matthew taps the button and his cell rings. The assistant keeps talking until he presses 1, so a mistaken tap changes nothing for the caller. Then his call waits in a Twilio queue, the caller is moved into the same queue, and Twilio joins them. If the caller presses 0 or asks for him while his cell is still ringing for this, that ring is stopped and his cell rings once more with the caller on the line. If Twilio can't stop it, the caller hears "One moment" for up to about 30 seconds while it rings out, so it never rings twice at once. If he drops off before they are joined, the caller gets voicemail. Once they have talked, the call ends when either side goes, like any phone call: Twilio reports a lost signal and a hang-up the same way, so nobody is asked for a voicemail after a finished call.

**Hand off** (`handoff.js`). The other direction: Matthew is on a call and gives it to the assistant to take a message, for up to 3 minutes, or less if a caller rule sets a shorter limit. Messages from earlier in the call are kept, even if the call's object restarts in between. The server marks the call and sets the money aside, and only then moves the caller. If Twilio refuses, Matthew still has the call. It works for calls that came in, not ones he placed with Call back.

**Call back** (`callback.js`). Rings Matthew's cell first and calls the other person only after he presses 1. They see the business number. It is limited to the US and Canada, leaves out area codes that cost more, and ends at 30 minutes. The number comes from the database, never from the page, so nobody can make it dial something else.

A finished call back goes into that person's history as a call Matthew made: "You called, 4 min", or "You called, no answer". If they answered, "After your call" comes up too.

- **It never asks for anything.** It isn't a request, sends no email and doesn't count as missed. If they had been missed, calling without an answer leaves them under Missed. Getting an answer takes them off.
- **It is saved when it's over, not during.** So Hand off never offers it.
- **It is only saved if he pressed 1.** Before that, nobody was called.
- **Their voicemail counts as an answer,** because Twilio can't tell the two apart without a paid extra. That's why it says "You called" and not "You talked".
- **How it knows.** Twilio reports how the other person's side ended (`/callback/them`), even when Matthew hangs up first. If that report never comes, it says only "You called".

One of these rings the cell at a time.

## What is saved, and when

Each call has a record in its own Durable Object, which is written first. It is then copied to the database in the background. If the database is down, the call carries on, and the copy is tried again every 15 minutes for three days.

The transcript is saved after every turn, so a crash loses one turn at most. A call counts as missed until someone takes it. The object forgets the call after six hours, once the database has it.

The email goes out when the assistant's part ends. It has the message, how long the call was, how it ended, how quickly the assistant replied, and the transcript.
