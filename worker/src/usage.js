// The usage meters on the Business line screen and in the app: how much is used, and how much is left.
// Twilio is asked for its real balance. Google has no simple way to ask what's left, so Front Desk counts its
// own requests (kept with the line's costs, in line.js). The words are written here once, for both screens.
import { line } from "./line.js";

export const KINDS = ["voice", "text"];
const MOST = 1_000_000;

// Google starts its day over at midnight Pacific.
export const googleDay = (now) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

// Counts one request to Google, or notes that Google turned one down for being over a limit. A count that can't
// be saved never gets in the way of a call.
export const countGoogle = (env, kind, over = false) => line(env, "google", kind, over).catch((e) => console.error("google count", e.message));

async function twilio(env) {
  if (!(env.TWILIO_ACCOUNT_SID && env.TWILIO_API_KEY_SID && env.TWILIO_API_KEY_SECRET)) return { why: "setup" };
  const read = async (path) => {
    const r = await fetch(`${env.TWILIO_URL || "https://api.twilio.com"}/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/${path}`, {
      headers: { authorization: `Basic ${btoa(`${env.TWILIO_API_KEY_SID}:${env.TWILIO_API_KEY_SECRET}`)}` }, signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`status ${r.status}`);
    return r.json();
  };
  const number = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(+v) ? null : +v);
  const [balance, month] = await Promise.allSettled([read("Balance.json"), read("Usage/Records/ThisMonth.json?Category=totalprice")]);
  for (const r of [balance, month]) if (r.status === "rejected") console.error("twilio usage", r.reason.message);
  return { left: number(balance.value?.balance), currency: balance.value?.currency, spent: number(month.value?.usage_records?.[0]?.price) };
}

const share = (used, all) => (all > 0 ? Math.min(1, Math.max(0, used / all)) : 1);
const cash = (n, currency) => { try { return new Intl.NumberFormat("en-US", { style: "currency", currency: currency || "USD" }).format(n); } catch { return `${n.toFixed(2)} ${currency}`; } };

export function twilioMeter({ why, left, spent, currency }) {
  const meter = { id: "twilio", name: "Twilio balance" };
  if (why) return { ...meter, figure: "Not set up", share: null, note: "Front Desk doesn't have a Twilio key yet." };
  const used = spent === null ? "Twilio didn't say what's been used this month." : `${cash(spent, currency)} used this month, from Twilio. New charges can take a while to show.`;
  if (left === null) return { ...meter, figure: "Couldn't check", share: null, note: `Twilio didn't give a balance. ${used}` };
  return { ...meter, figure: left > 0 ? `${cash(left, currency)} left` : "Nothing left", share: spent === null ? null : share(spent, spent + Math.max(0, left)), note: used };
}

export function googleMeter(kind, { used, limit, overAt }) {
  const what = kind === "voice" ? "Each time the assistant starts, on a call or a talk test." : "Replies in website chats, Describe a rule, Fix this and typed tests.";
  const at = overAt && new Date(overAt).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" });
  return {
    id: kind, name: kind === "voice" ? "Google voice, today" : "Google text, today",
    figure: !limit ? `${used} used` : used < limit ? `${used} of ${limit} used` : `All ${limit} used`,
    share: limit ? share(used, limit) : null,
    note: `${at ? `Google turned one down at ${at} Central for being over a limit. ` : ""}${what} An estimate: it's Front Desk's own count.${limit ? "" : " No daily limit entered."}`,
  };
}

async function show(env) {
  const [money, { settings, costs }, google] = await Promise.all([twilio(env), line(env, "show"), line(env, "googleUse")]);
  const month = { id: "month", name: "This month, estimated", figure: `${cash(costs.total / 1e6)} of $${settings.monthlyLimit}`, share: share(costs.total, settings.monthlyLimit * 1e6), note: "Your own limit. The assistant pauses before the estimate passes it." };
  return [200, { meters: [month, twilioMeter(money), ...KINDS.map((k) => googleMeter(k, google[k]))], limits: Object.fromEntries(KINDS.map((k) => [k, google[k].limit])) }];
}

// Only reached with a signed-in session. PUT saves the daily limit Matthew reads in Google's AI Studio.
export async function usageApi(request, env) {
  if (request.method === "GET") return show(env);
  if (request.method !== "PUT") return null;
  if (+(request.headers.get("content-length") || 0) > 1000) return [413, { error: "Too long." }];
  const { kind, limit } = (await request.json().catch(() => null)) || {};
  if (!KINDS.includes(kind) || !(limit === null || (Number.isInteger(limit) && limit >= 1 && limit <= MOST))) return [400, { error: "Enter a whole number from 1 to 1,000,000, or leave it empty." }];
  await line(env, "googleLimit", kind, limit);
  return show(env);
}
