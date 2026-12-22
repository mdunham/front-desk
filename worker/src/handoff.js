// Handing a call Matthew is on to the assistant, which takes a message. He taps "Hand off", Twilio moves the
// caller to /handoff and his phone drops off. If Twilio won't move them, he still has the call. After that the
// assistant has the usual ways out: goodbye, his cell, or voicemail.
import { line } from "./line.js";
import { longestCall } from "./prices.js";
import { profile, automated } from "./profile.js";
import { twilioApi } from "./takeover.js";

export const HANDOFF_MINUTES = 3; // enough to take a message
const REFUSED = {
  gone: "You're not on that call now.",
  asked: "Already asked. If you're still talking, hang up and the assistant takes the caller.",
  off: "The line is off, so the assistant isn't answering.",
  month: "This month's limit has no room for the assistant. Raise it on the Business line screen.",
  day: "Today's assistant calls are used up.",
};

// The setup the call already has, cut down to the one job.
export const handedPlan = (plan) => ({
  ...plan, accept: undefined, questions: [],
  greeting: `${profile.owner} asked me to take a message. ${automated(profile)} What would you like him to know?`,
  instructions: `${plan.instructions}\n\nHANDED OVER: ${profile.owner} was just talking with this caller and asked you to take a message. That is your one job now. Don't ask the QUESTIONS or run the demo. Ask only for what you need to save the message, save it, say goodbye, then call end_call. You did not hear their talk with ${profile.owner}, so don't guess what was said.`,
});

// Matthew pressed "Hand off". Only reached with a signed-in session.
export async function handOffApi(env, sid, origin) {
  if (!(env.TWILIO_ACCOUNT_SID && env.TWILIO_API_KEY_SID && env.TWILIO_API_KEY_SECRET)) return [503, { error: "Handing off isn't set up yet." }];
  const call = env.CALL.get(env.CALL.idFromName(sid)), started = await call.startHandoff();
  if (started.why) return [409, { error: REFUSED[started.why] }];
  const most = longestCall(HANDOFF_MINUTES);
  let room;
  try { room = await line(env, "handoff", sid, most); }
  catch (e) { await call.releaseHandoff(); throw e; }
  if (room.why) {
    await call.releaseHandoff();
    return [409, { error: REFUSED[room.why] }];
  }
  const moved = await twilioApi(env, `Calls/${sid}.json`, { Url: `${env.PUBLIC_URL || origin}/handoff` });
  if (moved) return [200, { handed: true }];
  // With no telling, the choice stands: hanging up still brings the caller to the assistant.
  if (moved === undefined) return [502, { error: "Couldn't tell if that worked. If you're still talking, hang up and the assistant takes the caller." }];
  await line(env, "unhandoff", sid, most, room.was);
  await call.releaseHandoff();
  return [502, { error: "Twilio wouldn't move the call. You still have it." }];
}
