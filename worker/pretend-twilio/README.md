# Pretend Twilio

Call the assistant from your laptop, with no Twilio account. Needs Node 22 or newer, and Chrome or Edge.

```
cd worker
npm install
npm run call
```

The first time, it asks for your Gemini key. Typing is hidden, and the key is saved only in `worker/.env.pretend`, which git ignores. If you mistype it, delete that file and run again. Then open the address it prints, put on headphones and press **Call**.

- You are the caller, through the microphone. The right-hand panel is your cell: answer and press 1 or 2, decline, or leave it alone. Answering and pressing nothing is what your carrier's voicemail would do.
- The real Worker runs on your laptop with a made-up Twilio token, so signature checks stay on. Nothing rings, nothing is sent, and the email shows up on the page.
- The voice is the real Gemini, so each call that reaches the assistant uses your allowance. Nothing calls by itself.

`npm run call -- https://fd.consult-matt.com` calls the uploaded Worker instead. It asks for your real Twilio auth token (hidden, never saved), and it does send real email. It's the way to check live audio through that address.

**Collect calls:** publish a caller rule that accepts them for the number you call from, press **Call**, and read the recording out loud yourself ("You have a collect call. To accept, press one."). The log shows the key the Worker pressed and you hear a tone.

**What this can't prove:** the phone network. Sound quality, delay, your carrier's voicemail and Twilio's own voice will differ. The spoken prompts here use the browser's voice.

It covers only the TwiML this Worker uses. Anything new stops the call with "Pretend Twilio doesn't know...", so teach `call.mjs` the new verb from Twilio's documentation.
