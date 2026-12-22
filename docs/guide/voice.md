# The voice

How a phone call and an AI model talk to each other. The code is in `voice.js`, `audio.js` and the `Call` class in `index.js`.

## The simple version

The server sits in the middle with two open connections, one to Twilio and one to Gemini. The caller's voice comes in from Twilio in tiny pieces, and the server passes each one to Gemini. Gemini's voice comes back the same way. The server also listens for trouble, writes down both sides, and does the things Gemini asks for, such as saving a message.

```mermaid
sequenceDiagram
  participant C as Caller
  participant T as Twilio
  participant S as Call object
  participant G as Gemini
  T->>S: Call answered, start the assistant
  S->>G: Connect, with instructions and voice
  T->>S: Live audio opens
  G->>S: Greeting (sound)
  S->>T: Greeting, converted
  T->>C: "Hi, thanks for calling..."
  C->>T: Speaks
  T->>S: Sound, 50 pieces a second
  S->>G: Sound, converted, 25 pieces a second
  G->>S: Reply, and both sides in writing
  G->>S: save_message(name, reason...)
  S->>G: "Saved"
  G->>S: end_call
  S->>T: Close once the goodbye has played
```

## Converting the sound

Phones and Gemini use different kinds of sound, so `audio.js` converts both ways.

| | Phone (Twilio) | To Gemini | From Gemini |
|---|---|---|---|
| Samples a second | 8,000 | 16,000 | 24,000 |
| Format | mu-law, 1 byte each | PCM, 2 bytes each | PCM, 2 bytes each |

- **Going up** from 8,000 to 16,000, it adds a sample halfway between each pair.
- **Coming down** from 24,000 to 8,000, it first removes the high sounds a phone can't carry, then keeps every third sample. Skipping that filter would make the voice sound harsh.

Sound goes to Gemini in pieces of 40 milliseconds, the most Google suggests for a quick reply.

## Starting quickly

A silent gap at the start makes people hang up. So the server connects to Gemini while Twilio is still opening the audio. The greeting is often ready first and waits in a small holding list, which plays the moment the line opens.

## Taking turns

Gemini decides when the caller has finished, by how long they pause. "When a caller pauses" on the Assistant screen sets that: 900 milliseconds for Waits, 500 for Normal and 300 for Jumps in. Shorter feels quicker but cuts people off.

If the caller talks over the assistant, Gemini says it was interrupted. The server tells Twilio to throw away the sound it hasn't played yet, so the assistant stops at once.

## What the assistant can do

Gemini can ask the server to do four things and nothing else:

| Tool | What the server does |
|---|---|
| `save_message` | Saves the name, number, need and answers |
| `transfer_to_owner` | Lets the sentence finish, then rings Matthew |
| `end_call` | Lets the goodbye finish, then hangs up |
| `set_topic` | Tags the call, if the topic is on Matthew's list. Offered only when he has topics |

It can't send a text, press a key, look up another caller or see Matthew's cell number. Those were left out so that no clever caller can talk it into them.

To avoid cutting off a goodbye, the server puts a marker after the last sound. Twilio sends the marker back when the caller has heard everything before it. If it never comes back, the call ends after 8 seconds anyway.

## When something goes wrong

The voice can stop without closing its connection, which would leave a caller in silence. The server watches for it once a second.

| Trouble | What happens |
|---|---|
| Can't reach Gemini, or it drops | Rings Matthew's cell |
| Nothing is said in the first 8 seconds | Rings Matthew's cell |
| The assistant owes a reply and the line is quiet for 6 seconds | One nudge: "The caller is waiting. Answer them now." |
| Still nothing 5 seconds after the nudge | Rings Matthew's cell |
| Google refuses the chosen voice | Tries once more with the built-in voice |
| The time limit is reached | The assistant says so and says goodbye. 30 seconds later the call ends regardless |
| Google is about to close the connection | The assistant wraps up in one sentence |

These times are guesses until real calls show how the line behaves.

## A test uses the same voice

"Talk to the draft" connects to Gemini with the same setup as a call, so it sounds and behaves the same. It uses the browser's or phone's microphone instead of Twilio. Nothing it does is real: it says "It would ring you now" rather than ringing. A test lasts up to 3 minutes, and there are 5 a day.
