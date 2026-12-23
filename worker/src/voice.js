import { countGoogle } from "./usage.js";

// How the live voice is reached and set up. A call and the talk test (talk.js) use the same, so a test
// sounds and behaves like a call.
const LIVE = "https://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

export async function dialVoice(env, ctx) {
  const count = (over) => ctx.waitUntil(countGoogle(env, "voice", over));
  count(false);
  const r = await fetch(`${env.GEMINI_URL || LIVE}?key=${encodeURIComponent(env.GEMINI_API_KEY)}`, { headers: { upgrade: "websocket" } });
  if (r.status === 429) count(true);
  if (!r.webSocket) throw new Error("no connection, status " + r.status);
  // Google says it's over a limit in the words it closes with.
  r.webSocket.addEventListener("close", (e) => /quota/i.test(e.reason) && count(true));
  return r;
}

const S = (description) => ({ type: "STRING", description });
const tools = [{ functionDeclarations: [
  { name: "save_message", description: "Save a message for the owner after reading it back to the caller.", parameters: { type: "OBJECT", required: ["name", "reason"], properties: { name: S("Caller's name"), callback: S("Best callback number"), reason: S("What they need, in one or two sentences"), business: S("Their business, if they have one"), best_time: S("When to reach them"), answers: { type: "ARRAY", description: "Answers to the numbered questions", items: { type: "OBJECT", required: ["number", "answer"], properties: { number: { type: "INTEGER" }, answer: S("What the caller said") } } }, urgent: { type: "BOOLEAN" } } } },
  { name: "transfer_to_owner", description: "Connect the caller to a person. Use whenever they ask for one." },
  { name: "end_call", description: "Hang up. Only after saying goodbye." },
] }];
// Only offered when Matthew has topics. The server checks the name against his list.
const topicTool = { name: "set_topic", description: "Note which of the listed topics this call is about.", parameters: { type: "OBJECT", required: ["topic"], properties: { topic: S("The topic's name, exactly as listed") } } };
const toolsFor = (plan) => (plan.topics?.length ? [{ functionDeclarations: [...tools[0].functionDeclarations, topicTool] }] : tools);

export const voiceSetup = (env, plan) => ({ setup: {
  model: "models/" + env.GEMINI_MODEL,
  generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: plan.voice } } } },
  systemInstruction: { parts: [{ text: plan.instructions }] },
  // How long a caller must pause before it's the assistant's turn. Lower is faster but cuts people off.
  realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: plan.pauseMs } },
  tools: toolsFor(plan), inputAudioTranscription: {}, outputAudioTranscription: {},
} });
