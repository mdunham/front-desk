// List prices, checked December 22, 2026. The estimate on the Business line screen comes from these.
//   twilio.com/en-us/voice/pricing/us (US, before taxes. Twilio rounds each part of a call up to a full minute.)
//   ai.google.dev/gemini-api/docs/pricing#gemini-live-1 (paid tier)
import { isWeb } from "./store.js";

// Money is kept in millionths of a dollar, so "$3 per million tokens" is 3 per token.
export const CHECKED = "December 22, 2026";
export const NUMBER = 1_150_000; // the phone number, each month
const CALL_IN = 8500, CALL_CELL = 14000, LIVE_AUDIO = 4400, RECORDING = 2500; // each a minute
// One text segment sent: Twilio's $0.0083 plus the dearest carrier fee, $0.005 (twilio.com/en-us/sms/pricing/us).
export const SEGMENT = 13_300;
// A call back is two outgoing calls at once, and Twilio ends it at this many minutes.
export const CALLBACK_MINUTES = 30;
export const callbackCost = (cellSeconds, theirSeconds) => (Math.ceil(cellSeconds / 60) + Math.ceil(theirSeconds / 60)) * CALL_CELL;
// Taking over: his cell's leg, and the caller still on the line, both for as long as it may last.
export const takeoverMost = () => CALLBACK_MINUTES * (CALL_CELL + CALL_IN);
const HEARD = 3, HEARD_CACHED = 0.15, READ = 0.75, READ_CACHED = 0.0375, SPOKEN = 12, WRITTEN = 4.5; // each a token

// Filling in the rules form from a description (describe.js): gemini-3.5-flash-lite, paid tier, checked
// December 22, 2026 at ai.google.dev/gemini-api/docs/pricing. The least set aside before asking; a long
// question sets aside more (askModel).
export const TEXT_MOST = 10_000;
export const textCost = (u) => Math.round((u.promptTokenCount || 0) * 0.3 + ((u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0)) * 2.5);

const minutes = (seconds) => Math.ceil((seconds || 0) / 60);

// What Twilio charges for one call, from what the call's own record knows. A caller who hangs up while
// it rings leaves no end time, so that counts as one minute.
export const phoneCost = (rec) => isWeb(rec.from) ? 0 : Math.round(
  Math.max(1, minutes((rec.updatedAt - rec.startedAt) / 1000)) * CALL_IN +
  (minutes(rec.cellFirst) + minutes(rec.cellLast)) * CALL_CELL + // answered by Matthew, or by his cell's own voicemail
  minutes(rec.assistantSeconds) * LIVE_AUDIO + minutes(rec.voicemail?.seconds) * RECORDING);

// One usage report from the voice. Google charges for the whole conversation so far on every turn.
export function reportedCost(u) {
  const split = (total, details, audio, text) => {
    const written = Math.min(total || 0, (details || []).filter((d) => d.modality === "TEXT").reduce((a, d) => a + (d.tokenCount || 0), 0));
    return written * text + ((total || 0) - written) * audio; // anything not labelled counts as audio, the dearer kind
  };
  return split(u.promptTokenCount, u.promptTokensDetails, HEARD, READ)
    - split(u.cachedContentTokenCount, u.cacheTokensDetails, HEARD - HEARD_CACHED, READ - READ_CACHED)
    + split(u.responseTokenCount, u.responseTokensDetails, SPOKEN, WRITTEN)
    + (u.toolUsePromptTokenCount || 0) * READ + (u.thoughtsTokenCount || 0) * WRITTEN;
}

// The same without a report: a turn every 10 seconds, 25 audio tokens a second, the assistant talking half
// the time, about 1,200 tokens of instructions, and no discount for repeats. Meant to come out high.
export function guessedCost(seconds) {
  const turns = Math.ceil(seconds / 10);
  return Math.round((turns * (turns + 1)) / 2 * 250 * HEARD + turns * 1200 * READ + seconds * 12.5 * SPOKEN + seconds * 5 * WRITTEN);
}
// The most one assistant call should cost, with the half minute it gets to say goodbye.
export const longestCall = (mins) => guessedCost(mins * 60 + 30) + (mins + 1) * (CALL_IN + LIVE_AUDIO);
