// The usage meters: Twilio's balance, and Front Desk's own count of requests to Google. Run by run.mjs.
import { googleDay, twilioMeter, googleMeter } from "../src/usage.js";

export async function usageTests({ BASE, ok, emails, sql, call, writer, bill }) {
  const jar = {}, x = JSON.stringify, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const go = async (method, path, body, origin = BASE) => {
    const r = await fetch(BASE + path, { method, headers: { origin, "cf-connecting-ip": "203.0.113.214", cookie: Object.entries(jar).map((c) => c.join("=")).join("; ") }, body: body && x(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  const meter = (r, id) => r.meters?.find((m) => m.id === id), used = (r, id) => parseInt(meter(r, id)?.figure);

  ok("usage: Google's day turns over at midnight Pacific", googleDay(Date.UTC(2026, 11, 22, 7, 59)) === "2026-12-21" && googleDay(Date.UTC(2026, 11, 22, 8)) === "2026-12-22");
  ok("usage: an empty balance is a full meter", twilioMeter({ left: 0, spent: 0 }).share === 1 && twilioMeter({ left: -1.5, spent: 20 }).figure === "Nothing left");
  ok("usage: no limit entered means a count and no meter", googleMeter("voice", { used: 7, limit: null }).share === null && googleMeter("voice", { used: 30, limit: 20 }).share === 1);

  ok("usage: closed without signing in", (await go("GET", "/api/usage")).status === 401 && (await go("PUT", "/api/usage", { kind: "voice", limit: 5 })).status === 401);
  sql("DELETE FROM sign_in_codes");
  await go("POST", "/api/code");
  await go("POST", "/api/session", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });

  bill.balance = { balance: "15.00", currency: "USD" }; bill.month = { usage_records: [{ category: "totalprice", price: "5.00", price_unit: "usd" }] };
  let r = await go("GET", "/api/usage");
  ok("usage: Twilio's own balance and spending", meter(r, "twilio")?.figure === "$15.00 left" && meter(r, "twilio").share === 0.25 && /^\$5\.00 used/.test(meter(r, "twilio").note), x(r));
  ok("usage: asked with the key, for the total only", bill.asked.length === 2 && bill.asked.every((a) => a.auth === `Basic ${btoa("SKtest:made-up")}`) && bill.asked.some((a) => a.url.endsWith("/ThisMonth.json?Category=totalprice")), x(bill.asked));
  ok("usage: the month's estimate is the one on the Business line screen", meter(r, "month")?.share > 0 && meter(r, "month").figure.startsWith(`$${((await go("GET", "/api/line")).costs.total / 1e6).toFixed(2)} of $`), x(meter(r, "month")));
  bill.balance = null;
  r = await go("GET", "/api/usage");
  ok("usage: when Twilio doesn't answer, it says so and the rest still shows", meter(r, "twilio")?.figure === "Couldn't check" && meter(r, "twilio").share === null && r.meters.length === 4, x(r));

  const before = used(r, "voice");
  await call("ok"); await wait(300);
  r = await go("GET", "/api/usage");
  ok("usage: a call with the assistant counts once", before > 0 && used(r, "voice") === before + 1, x([before, r]));
  // describe.mjs ran just before this and used up the day's 20, one of them turned down with a 429.
  ok("usage: text requests count on their own meter, only when Google was asked", used(r, "text") === writer.asked.length && /turned one down/.test(meter(r, "text").note), x([writer.asked.length, r]));

  r = await go("PUT", "/api/usage", { kind: "voice", limit: (before + 1) * 2 });
  ok("usage: with a limit, how much of it is used", meter(r, "voice")?.share === 0.5 && meter(r, "voice").figure === `${before + 1} of ${(before + 1) * 2} used` && r.limits.voice === (before + 1) * 2 && r.limits.text === null, x(r));
  ok("usage: only whole numbers, and only from this site", (await Promise.all([0, -1, 1.5, "20", 1e9].map((limit) => go("PUT", "/api/usage", { kind: "voice", limit })))).every((a) => a.status === 400) && (await go("PUT", "/api/usage", { kind: "monthlyLimit", limit: 5 })).status === 400 && (await go("PUT", "/api/usage", { kind: "voice", limit: 5 }, "https://evil.example")).status === 403);
  await go("PUT", "/api/usage", { kind: "voice", limit: 1 });
  const over = await call("quota"); await wait(300);
  r = await go("GET", "/api/usage");
  ok("usage: past the limit entered, calls still try the assistant", used(r, "voice") !== 1 && meter(r, "voice")?.figure === "All 1 used" && meter(r, "voice").share === 1, x(r));
  ok("usage: Google saying it's over a limit is shown, and the caller still gets a person", /turned one down at \d/.test(meter(r, "voice")?.note) && /<Dial/.test(over.after), x([r, over.after]));
  r = await go("PUT", "/api/usage", { kind: "voice", limit: null });
  ok("usage: the limit can be taken away", r.limits?.voice === null && meter(r, "voice").share === null, x(r));
}
