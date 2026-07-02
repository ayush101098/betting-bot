// api/jobs.js — Vercel serverless function.
// Aggregates web3 / DeFi / quant / product jobs from multiple FREE public job APIs,
// server-side (no CORS limits), normalizes them, tags by category, and dedupes.
//
// Sources that work with no API key: Remotive, RemoteOK, Arbeitnow, Himalayas, The Muse.
// Naukri / LinkedIn / Twitter are intentionally NOT scraped here — see README.md for why
// and how to plug in a paid provider (JobSpy backend, SerpApi, RapidAPI, Twitter API).

const CATEGORIES = {
  web3: [
    "web3", "web 3", "defi", "crypto", "blockchain", "solidity", "smart contract",
    "ethereum", "onchain", "on-chain", "protocol", "dao", "nft", "dex", "tokenomics",
    "liquidity", "perpetual", "amm", "layer 2", "l2", "zk", "rollup", "staking"
  ],
  quant: [
    "quant", "quantitative", "derivatives", "systematic", "hft", "market maker",
    "market making", "trading", "trader", "alpha", "volatility", "options", "futures",
    "arbitrage", "backtest", "signal"
  ],
  product: [
    "product manager", "product lead", "head of product", "product owner",
    "group product", "principal product", "director of product", "vp product",
    "product strategy", "associate product manager"
  ],
};

function categorize(text) {
  const t = (text || "").toLowerCase();
  const hits = [];
  for (const [cat, kws] of Object.entries(CATEGORIES)) {
    if (kws.some((k) => t.includes(k))) hits.push(cat);
  }
  return hits;
}

function clean(html) {
  if (!html) return "";
  return String(html)
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 4000);
}

async function safeFetch(url, opts = {}, timeoutMs = 9000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...opts,
      signal: ctrl.signal,
      headers: { "User-Agent": "Mozilla/5.0 (JobPipeline/1.0)", Accept: "application/json", ...(opts.headers || {}) },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

// ---- Source adapters. Each returns a normalized array; failures return []. ----

async function remotive() {
  const data = await safeFetch("https://remotive.com/api/remote-jobs?limit=200");
  if (!data?.jobs) return [];
  return data.jobs.map((j) => ({
    company: j.company_name,
    role: j.title,
    location: j.candidate_required_location || "Remote",
    link: j.url,
    jd: clean(j.description),
    source: "Remotive",
    dateAdded: Date.parse(j.publication_date) || Date.now(),
  }));
}

async function remoteok() {
  // crypto-tagged endpoint keeps this heavily web3-weighted
  const data = await safeFetch("https://remoteok.com/api?tags=crypto");
  if (!Array.isArray(data)) return [];
  return data
    .filter((j) => j && j.position && j.company)
    .map((j) => ({
      company: j.company,
      role: j.position,
      location: j.location || "Remote",
      link: j.url || j.apply_url,
      jd: clean(j.description),
      source: "RemoteOK",
      dateAdded: Date.parse(j.date) || Date.now(),
      extraTags: j.tags || [],
    }));
}

async function arbeitnow() {
  const data = await safeFetch("https://www.arbeitnow.com/api/job-board-api");
  if (!data?.data) return [];
  return data.data.map((j) => ({
    company: j.company_name,
    role: j.title,
    location: j.location || (j.remote ? "Remote" : ""),
    link: j.url,
    jd: clean(j.description),
    source: "Arbeitnow",
    dateAdded: (j.created_at ? j.created_at * 1000 : Date.now()),
    extraTags: j.tags || [],
  }));
}

async function himalayas() {
  const data = await safeFetch("https://himalayas.app/jobs/api?limit=100");
  const jobs = data?.jobs || [];
  return jobs.map((j) => ({
    company: j.companyName,
    role: j.title,
    location: (j.locationRestrictions && j.locationRestrictions.join(", ")) || "Remote",
    link: j.applicationLink || j.guid,
    jd: clean(j.description),
    source: "Himalayas",
    dateAdded: (j.pubDate ? j.pubDate * 1000 : Date.now()),
    extraTags: j.categories || [],
  }));
}

async function themuse() {
  // The Muse has product/PM and data/quant-adjacent categories
  const cats = ["Product Management", "Data Science", "Software Engineering"];
  const out = [];
  for (const cat of cats) {
    const data = await safeFetch(
      `https://www.themuse.com/api/public/jobs?category=${encodeURIComponent(cat)}&page=1`
    );
    for (const j of data?.results || []) {
      out.push({
        company: j.company?.name,
        role: j.name,
        location: (j.locations || []).map((l) => l.name).join(", ") || "Remote",
        link: j.refs?.landing_page,
        jd: clean(j.contents),
        source: "The Muse",
        dateAdded: Date.parse(j.publication_date) || Date.now(),
      });
    }
  }
  return out;
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "s-maxage=1800, stale-while-revalidate=3600");

  const wanted = String(req.query?.categories || "web3,quant,product")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const search = String(req.query?.q || "").toLowerCase().trim();

  const results = await Promise.allSettled([
    remotive(), remoteok(), arbeitnow(), himalayas(), themuse(),
  ]);
  let all = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));

  // Tag each job by category from its text + any source-provided tags.
  all = all
    .filter((j) => j.company && j.role)
    .map((j) => {
      const text = `${j.role} ${j.jd} ${(j.extraTags || []).join(" ")}`;
      return { ...j, categories: categorize(text) };
    })
    // keep only jobs matching at least one requested category
    .filter((j) => j.categories.some((c) => wanted.includes(c)))
    // optional free-text filter
    .filter((j) =>
      !search ||
      `${j.company} ${j.role} ${j.location}`.toLowerCase().includes(search)
    );

  // Dedupe by company+role
  const seen = new Set();
  const deduped = [];
  for (const j of all) {
    const key = `${j.company}|${j.role}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    delete j.extraTags;
    deduped.push(j);
  }

  deduped.sort((a, b) => b.dateAdded - a.dateAdded);

  const sources = {};
  for (const j of deduped) sources[j.source] = (sources[j.source] || 0) + 1;

  res.status(200).json({
    count: deduped.length,
    sources,
    fetchedAt: Date.now(),
    jobs: deduped.slice(0, 300),
  });
}
