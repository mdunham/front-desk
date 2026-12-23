// Run once: npm run setup. Works on Windows, Mac and Linux.
import { spawnSync } from "node:child_process";
const run = (...a) => {
  const r = spawnSync("npx", ["wrangler", ...a], { stdio: "inherit", shell: process.platform === "win32" });
  if (r.status) { console.error("\nThat step didn't finish. Fix the message above, then run npm run setup again."); process.exit(1); }
};
console.log("\n1. Signing in to Cloudflare (a browser window opens)\n"); run("login");
console.log("\n2. Uploading your front desk\n"); run("d1", "migrations", "apply", "DB", "--remote"); run("deploy");
console.log("\n3. Private values. Paste each one when asked. What you type stays hidden.\n");
for (const [k, why] of [
  ["GEMINI_API_KEY", "from aistudio.google.com"],
  ["TWILIO_AUTH_TOKEN", "from the Twilio console home page"],
  ["TWILIO_ACCOUNT_SID", "also on the Twilio console home page, starts with AC. Needed to call people back"],
  ["TWILIO_API_KEY_SID", "Twilio console, Account, API keys & tokens. Starts with SK"],
  ["TWILIO_API_KEY_SECRET", "shown once, when that API key is made"],
  ["OWNER_CELL", "your cell, like +16205551234"],
  ["OWNER_EMAIL", "where call notes go. Use the email you signed up to Resend with"],
  ["RESEND_API_KEY", "from resend.com"],
  ["RESEND_FROM", "paste exactly: Front desk <onboarding@resend.dev>"],
]) { console.log(`\n${k}: ${why}`); run("secret", "put", k); }
console.log("\nDone. In Twilio, set your number's voice webhook to the workers.dev address shown in step 2, with /voice on the end.\n");
