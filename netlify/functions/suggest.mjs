// Show suggestions for Nana's TV Guide, using the Claude API.
// Needs the environment variable ANTHROPIC_API_KEY set in Netlify.

const SERVICES = ["Netflix", "Prime Video", "Hulu", "HBO Max", "Paramount+", "Starz", "YouTube", "YouTube TV"];
const MODEL = process.env.CLAUDE_MODEL || "claude-haiku-5-5";

const clip = (s, n) => String(s ?? "").slice(0, n);
const list = (a) => (Array.isArray(a) ? a.slice(0, 60).map((x) => clip(x, 120)).join("; ") : "") || "none";

export default async (req) => {
  if (req.method !== "POST") return new Response("Use POST", { status: 405 });
  if (!process.env.ANTHROPIC_API_KEY) return Response.json({ error: "not_set_up" }, { status: 500 });

  let body = {};
  try { body = await req.json(); } catch {}
  const request = clip(body.request, 300).trim();
  const count = Math.min(Math.max(parseInt(body.count) || 6, 1), 8);
  if (!request) return Response.json({ error: "empty" }, { status: 400 });

  const prompt = `You are a friendly TV guide for Nana, a 72-year-old woman in North Carolina who watches on her iPad.
Her streaming services: ${SERVICES.join(", ")}.
Shows she loved: ${list(body.loved)}.
Shows she didn't care for: ${list(body.disliked)}.
Already on her list or watched (don't suggest these): ${list(body.saved)}.

Her request: "${request}"

Suggest ${count} TV series or movies that fit her request and that, as far as you know, stream in the US on one of her services. Prefer well-loved, easy-to-follow picks; mix newer and older. For each give: title, year (first year), kind ("Series" or "Movie"), service (exactly one name from her list), and why (one warm, plain sentence under 25 words saying what it's about and why she'd enjoy it; no spoilers).
Reply with JSON only, no other text: {"shows":[{"title":"","year":"","kind":"","service":"","why":""}]}`;

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({ model: MODEL, max_tokens: 1500, messages: [{ role: "user", content: prompt }] }),
    });
    if (r.status === 429) return Response.json({ error: "rate_limited" }, { status: 429 });
    if (!r.ok) return Response.json({ error: "api_error" }, { status: 502 });
    const data = await r.json();
    const text = (data.content || []).map((c) => c.text || "").join("");
    const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    const shows = (json.shows || []).slice(0, count).map((s) => ({
      title: clip(s.title, 120),
      year: clip(s.year, 10),
      kind: clip(s.kind, 20),
      service: SERVICES.includes(s.service) ? s.service : "",
      why: clip(s.why, 300),
    }));
    return Response.json({ shows });
  } catch {
    return Response.json({ error: "api_error" }, { status: 502 });
  }
};

export const config = { path: "/api/suggest" };
