// The Cloudflare Pages project "frontdesk-door", which puts the Worker at fd.consult-matt.com. FRONTDESK is a service binding to it.
export default { fetch: (request, env) => env.FRONTDESK.fetch(request) };
