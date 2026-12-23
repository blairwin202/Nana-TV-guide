// Live sports schedule for Nana's TV Guide.
// Pulls ESPN's public scoreboards, keeps the big games, and caches the result on Netlify for 30 minutes.

const BASE = "https://site.api.espn.com/apis/site/v2/sports";
const NC = ["North Carolina", "Duke", "NC State", "Wake Forest", "East Carolina", "App State", "Appalachian State"];
const BIG_TENNIS = /australian open|roland|french open|wimbledon|us open|united cup|atp finals|wta finals|indian wells|miami open/i;

// Pickleball has no public schedule feed, so the big PPA Tour events are listed here.
const PICKLEBALL = [
  ["2027-01-11", "2027-01-17", "Pickleball Masters", "Rancho Mirage, CA · one of the biggest events of the year"],
  ["2027-02-01", "2027-02-07", "Cape Coral Open", "Cape Coral, FL"],
  ["2027-02-15", "2027-02-21", "Mesa Cup", "Mesa, AZ"],
  ["2027-03-01", "2027-03-07", "Newport Beach Open", "Newport Beach, CA"],
  ["2027-03-08", "2027-03-14", "Texas Open", "Texas"],
  ["2027-03-22", "2027-03-28", "Greater Zion Cup", "St. George, UT"],
  ["2027-04-05", "2027-04-11", "Sacramento Open", "Sacramento, CA"],
  ["2027-04-12", "2027-04-18", "Cincinnati Open", "Cincinnati, OH"],
  ["2027-05-10", "2027-05-16", "PPA Finals", "San Clemente, CA"],
];

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);

async function getJSON(url) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch(url, { signal: ctl.signal, headers: { "User-Agent": "nana-tv-guide" } });
    clearTimeout(t);
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

function networks(c) {
  const set = new Set();
  for (const b of c?.broadcasts || []) for (const n of b.names || []) set.add(n);
  for (const g of c?.geoBroadcasts || []) if (g?.media?.shortName) set.add(g.media.shortName);
  return [...set].join("/") || "TBA";
}

function rank(t) {
  const r = t?.curatedRank?.current;
  return r && r <= 25 ? r : 0;
}

function teamName(t, college) {
  const name = college ? t?.team?.location || t?.team?.displayName : t?.team?.shortDisplayName || t?.team?.displayName;
  const r = rank(t);
  return (r ? `#${r} ` : "") + (name || "");
}

function parseEvent(ev, sport, college) {
  const c = ev.competitions?.[0];
  const teams = c?.competitors || [];
  const away = teams.find((t) => t.homeAway === "away");
  const home = teams.find((t) => t.homeAway === "home");
  const title = away && home
    ? `${teamName(away, college)} ${c.neutralSite ? "vs." : "at"} ${teamName(home, college)}`
    : ev.name;
  const note = c?.notes?.[0]?.headline || "";
  const done = c?.status?.type?.completed;
  const final = done && away && home ? `Final: ${teamName(away, college)} ${away.score}, ${teamName(home, college)} ${home.score}` : "";
  return {
    date: ev.date,
    allDay: ev.timeValid === false,
    sport,
    title,
    sub: final || note,
    net: networks(c),
    done: !!done,
  };
}

const isNC = (ev) => (ev.competitions?.[0]?.competitors || []).some((t) => NC.includes(t?.team?.location));
const isRanked = (ev) => (ev.competitions?.[0]?.competitors || []).some((t) => rank(t));

async function teamSports(now) {
  const out = [];
  const seen = new Set();
  const keep = (ev, sport, college) => {
    const id = ev.id || `${ev.date}|${ev.name}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push(parseEvent(ev, sport, college));
  };

  // One request per day for each league (date ranges aren't reliable on ESPN's feed).
  const days = Array.from({ length: 15 }, (_, i) => ymd(addDays(now, i - 1)));
  const perDay = (path) => Promise.all(days.map((d) => getJSON(`${BASE}/${path}&dates=${d}`)));
  const [nfl, cfb, cbb] = await Promise.all([
    perDay("football/nfl/scoreboard?limit=100"),
    perDay("football/college-football/scoreboard?groups=80&limit=200"),
    perDay("basketball/mens-college-basketball/scoreboard?groups=50&limit=400"),
  ]);

  for (const day of nfl) for (const ev of day?.events || []) keep(ev, "nfl", false);

  for (const day of cfb) for (const ev of day?.events || []) {
    const post = ev.season?.type === 3 || ev.competitions?.[0]?.notes?.length;
    if (post || isRanked(ev) || isNC(ev)) keep(ev, "cfb", true);
  }

  // College basketball has hundreds of games a day: keep ranked teams and NC schools.
  for (const day of cbb) for (const ev of day?.events || []) {
    if (isRanked(ev) || isNC(ev)) keep(ev, "cbb", true);
  }

  return out;
}

function calendarEvents(json, sport, now, filter) {
  const out = [];
  const cal = json?.leagues?.[0]?.calendar || [];
  const end = addDays(now, 60);
  for (const e of cal) {
    const start = new Date(e.startDate);
    const stop = new Date(e.endDate || e.startDate);
    if (!e.label || stop < addDays(now, -1) || start > end) continue;
    if (filter && !filter.test(e.label)) continue;
    const through = stop.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
    out.push({ date: e.startDate, allDay: true, sport, title: e.label, sub: `Through ${through}`, net: sport === "golf" ? "Golf Channel/NBC/CBS" : "ESPN/Tennis Channel" });
  }
  return out;
}

async function tournaments(now) {
  const [pga, atp] = await Promise.all([
    getJSON(`${BASE}/golf/pga/scoreboard`),
    getJSON(`${BASE}/tennis/atp/scoreboard`),
  ]);
  return [...calendarEvents(pga, "golf", now), ...calendarEvents(atp, "tennis", now, BIG_TENNIS)];
}

function pickleball(now) {
  const end = addDays(now, 60);
  return PICKLEBALL.filter(([s, e]) => new Date(e + "T23:00:00-05:00") >= now && new Date(s + "T00:00:00-05:00") <= end)
    .map(([s, e, name, where]) => ({
      date: s + "T12:00:00-05:00",
      allDay: true,
      sport: "pb",
      title: name,
      sub: `${where} · through ${new Date(e + "T12:00:00-05:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}`,
      net: "PickleballTV",
    }));
}

export default async () => {
  const now = new Date();
  const [teams, tours] = await Promise.all([teamSports(now), tournaments(now)]);
  const games = [...teams, ...tours, ...pickleball(now)]
    .filter((g) => g.date)
    .sort((a, b) => new Date(a.date) - new Date(b.date) || (a.allDay ? -1 : 1));
  const live = teams.length + tours.length > 0;
  return new Response(JSON.stringify({ updated: now.toISOString(), live, games }), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Netlify-CDN-Cache-Control": live ? "public, durable, s-maxage=1800, stale-while-revalidate=86400" : "no-store",
    },
  });
};

export const config = { path: "/api/sports" };
