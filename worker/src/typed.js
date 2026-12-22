// "Test by typing": the draft answers a typed question as if a given number had called. A text model stands in
// for the voice, so the wording can differ on a real call. Nothing is saved, and no call or message is made.
import { askModel } from "./describe.js";
import { mask } from "./fix.js";

const LONGEST = 300;
const ACTIONS = ["talk", "transfer", "message", "end"];
const SHAPE = { type: "object", required: ["answers"], properties: { answers: { type: "array", minItems: 3, maxItems: 3,
  items: { type: "object", required: ["question", "answer", "action"], properties: {
    question: { type: "string", description: "What the caller says." },
    answer: { type: "string", description: "What the assistant says next, out loud." },
    action: { type: "string", enum: ACTIONS, description: "talk: only speaks. transfer: calls transfer_to_owner. message: calls save_message. end: calls end_call." },
  } } } } };

const prompt = (instructions, greeting, question) => `This is a typed test of a phone assistant. Its instructions are between the lines.
-----
${instructions}
-----
It has already greeted the caller with: ${JSON.stringify(greeting)}
The caller then says: ${JSON.stringify(question)}
Write two other ways a different caller might ask the same thing. Then give the assistant's next reply to the
caller's words and to each of the two, following the instructions exactly. Each is a separate call, so no reply
may lean on another. You can't run tools here: name the one it would call in "action".
The first item is the caller's own words.`;

// `plan` is what planFor made for this caller. Gives the answers, or what stopped them.
export async function typedTest(env, question, plan) {
  const { hide, show } = mask();
  const asked = await askModel(env, prompt(hide(plan.instructions), hide(plan.greeting), hide(question)), SHAPE, "test");
  if (asked.why === "month") return [409, { error: "This month's limit has no room left for a test." }];
  if (asked.why === "day") return [409, { error: "That's enough tests for today. They share a daily limit with Describe a rule and Fix this." }];
  const said = (v, most) => (typeof v === "string" && v.trim() ? show(v.trim()).slice(0, most) : "");
  const runs = (Array.isArray(asked.out?.answers) ? asked.out.answers : []).slice(0, 3)
    .map((a, i) => ({ question: i ? said(a?.question, LONGEST) : question, answer: said(a?.answer, 1500), action: ACTIONS.includes(a?.action) ? a.action : "talk" }));
  if (!runs[0]?.answer) return [502, { error: "The test didn't run. Try again." }];
  return [200, { runs: runs.filter((r) => r.question && r.answer) }];
}

export function typedQuestion(body) {
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  if (!question) return { error: "Type what the caller would say." };
  return question.length > LONGEST ? { error: `Keep it under ${LONGEST} letters.` } : { question };
}
