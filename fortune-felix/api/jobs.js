// api/jobs.js — Vercel serverless function.
// Aggregates web3 / DeFi / quant / product jobs from multiple FREE public job APIs,
// server-side (no CORS limits), normalizes them, tags by category, and dedupes.
//
// Sources that work with no API key: Remotive, RemoteOK, Arbeitnow, Himalayas, The Muse.
// Naukri / LinkedIn / Twitter are intentionally NOT scraped here — see README.md for why
// and how to plug in a paid provider (JobSpy backend, SerpApi, RapidAPI, Twitter API).

// ── Ayush Mishra's profile ──────────────────────────────────────────────────
// Founder/Quant Architect · ex-DeFi Product Manager · ex-Derivatives Trader (Quant)
// · ex-crypto VC Research Analyst. Skills: Bayesian/vol modeling, Kelly, Monte Carlo,
// options/perp pricing, delta-neutral & funding-capture, CLOB+AMM design, tokenomics,
// on-chain analytics (Dune/Flipside), Python (pandas/numpy/web3.py), Solidity.
//
// Term groups drive both the UI category chips and a profile-fit score. Scoring
// weights title hits ~3x body hits, and a relevance gate drops roles with no
// crypto/quant domain overlap (a generic non-crypto PM is not a fit for this profile).

const TERMS = {
  // domain: the industries Ayush works in
  web3: [
    "web3", "web 3", "defi", "crypto", "cryptocurrency", "blockchain", "ethereum",
    "solana", "onchain", "on-chain", "dao", "dex", "amm", "clob", "protocol",
    "tokenomics", "token design", "nft", "layer 2", "l2", "rollup", "zk",
    "zero-knowledge", "staking", "liquidity", "perpetual", "perpetuals", "perps",
    "stablecoin", "wallet", "smart contract", "solidity", "web3.py"
  ],
  // quant / trading (also counts as domain — Ayush's TradFi-adjacent quant background)
  quant: [
    "quant", "quantitative", "systematic", "derivatives", "options", "futures",
    "volatility", "market making", "market maker", "hft", "high frequency",
    "prop trading", "proprietary trading", "hedge fund", "trader", "trading desk",
    "arbitrage", "alpha", "backtest", "signal", "microstructure", "delta-neutral",
    "funding rate", "order book", "kelly", "monte carlo", "bayesian"
  ],
  // role: the seats Ayush sits in
  product: [
    "product manager", "product lead", "product owner", "head of product",
    "group product manager", "principal product", "director of product",
    "vp of product", "vp product", "product strategy", "associate product manager",
    "product management"
  ],
  research: [
    "research analyst", "researcher", "investment analyst", "research associate",
    "protocol design", "protocol researcher", "strategy analyst", "quant researcher"
  ],
  // toolkit signals
  skills: [
    "python", "pandas", "numpy", "dune", "flipside", "on-chain analytics",
    "financial modeling", "risk modeling", "liquidity modeling"
  ],
};

const WEIGHTS = { web3: 3, quant: 3, product: 2, research: 2, skills: 1 };

function makeRe(kws) {
  return new RegExp(
    "(?:^|[^a-z0-9])(?:" +
      kws.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") +
      ")(?:$|[^a-z0-9])",
    "i"
  );
}
const RE = Object.fromEntries(Object.entries(TERMS).map(([g, kws]) => [g, makeRe(kws)]));

// Returns { categories: ['web3'|'quant'|'product'], score } or null if not a profile fit.
function scoreJob(title, body) {
  const t = title || "";
  const b = body || "";
  let score = 0;
  const hit = {};
  for (const [group, re] of Object.entries(RE)) {
    const inTitle = re.test(t);
    const inBody = re.test(b);
    hit[group] = inTitle || inBody;
    if (inTitle) score += WEIGHTS[group] * 3;
    else if (inBody) score += WEIGHTS[group];
  }

  const domainOK = hit.web3 || hit.quant;                 // must be crypto/quant relevant
  const roleOK = hit.product || hit.quant || hit.research; // must be a role Ayush fills
  if (!domainOK || !roleOK) return null;

  // bonus when domain and a distinct role both appear (e.g. a DeFi Product Manager)
  if ((hit.web3 || hit.quant) && (hit.product || hit.research)) score += 3;
  if (score < 6) return null;

  const categories = [];
  if (hit.web3) categories.push("web3");
  if (hit.quant) categories.push("quant");
  if (hit.product) categories.push("product");
  return { categories, score };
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

// ── Crypto-native sources: pull straight from companies' applicant-tracking systems ──
// Greenhouse / Lever / Ashby all expose free public JSON job feeds. This is how we
// "scrape the top crypto companies and labs" reliably — no HTML scraping, no auth.
// Wrong/renamed tokens simply return nothing (safeFetch → null), so the list is safe
// to extend. Add more companies by dropping their ATS slug into the maps below.

const GREENHOUSE = {
  coinbase: "Coinbase", kraken: "Kraken", gemini: "Gemini", circle: "Circle",
  chainalysis: "Chainalysis", fireblocks: "Fireblocks", consensys: "Consensys",
  ripple: "Ripple", gauntlet: "Gauntlet", paxos: "Paxos", bitgo: "BitGo",
  blockdaemon: "Blockdaemon", alchemy: "Alchemy", dydx: "dYdX", ledger: "Ledger",
  messari: "Messari", immutable: "Immutable", chainlinklabs: "Chainlink Labs",
  anchoragedigital: "Anchorage Digital", okcoin: "OKCoin",
};
const LEVER = {
  wintermute: "Wintermute", keyrock: "Keyrock",
};
const ASHBY = {
  flashbots: "Flashbots", helius: "Helius",
};

async function greenhouse(token, name) {
  const data = await safeFetch(`https://boards-api.greenhouse.io/v1/boards/${token}/jobs?content=true`, {}, 7000);
  if (!data?.jobs) return [];
  return data.jobs.map((j) => ({
    company: name,
    role: j.title,
    location: j.location?.name || "Remote",
    link: j.absolute_url,
    jd: clean((j.content || "").replace(/&lt;/g, "<").replace(/&gt;/g, ">")),
    source: "Greenhouse",
    dateAdded: Date.parse(j.updated_at) || Date.now(),
  }));
}

async function lever(slug, name) {
  const data = await safeFetch(`https://api.lever.co/v0/postings/${slug}?mode=json`, {}, 7000);
  if (!Array.isArray(data)) return [];
  return data.map((j) => ({
    company: name,
    role: j.text,
    location: j.categories?.location || "Remote",
    link: j.hostedUrl,
    jd: clean(j.descriptionPlain || j.description),
    source: "Lever",
    dateAdded: j.createdAt || Date.now(),
  }));
}

async function ashby(org, name) {
  const data = await safeFetch(`https://api.ashbyhq.com/posting-api/job-board/${org}?includeCompensation=true`, {}, 7000);
  if (!data?.jobs) return [];
  return data.jobs.map((j) => ({
    company: name,
    role: j.title,
    location: j.location || (j.isRemote ? "Remote" : "Remote"),
    link: j.jobUrl,
    jd: clean(j.descriptionPlain || ""),
    source: "Ashby",
    dateAdded: Date.parse(j.publishedAt) || Date.now(),
  }));
}

// web3.career — official API, needs a free token. Set WEB3CAREER_TOKEN to enable.
async function web3career() {
  const token = process.env.WEB3CAREER_TOKEN;
  if (!token) return [];
  const data = await safeFetch(`https://web3.career/api/v1?token=${token}&limit=100`, {}, 8000);
  const jobs = Array.isArray(data) ? (data[2] || []) : (data?.jobs || []);
  return (jobs || []).map((j) => ({
    company: j.company,
    role: j.title,
    location: j.location || j.country || "Remote",
    link: j.apply_url || j.url,
    jd: clean(j.description),
    source: "Web3.career",
    dateAdded: Date.parse(j.date) || Date.now(),
  }));
}

function cryptoAtsSources() {
  return [
    ...Object.entries(GREENHOUSE).map(([t, n]) => greenhouse(t, n)),
    ...Object.entries(LEVER).map(([t, n]) => lever(t, n)),
    ...Object.entries(ASHBY).map(([t, n]) => ashby(t, n)),
    web3career(),
  ];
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
    ...cryptoAtsSources(),
  ]);
  let all = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));

  // Score each job against Ayush's profile; drop non-fits (scoreJob → null).
  all = all
    .filter((j) => j.company && j.role)
    .map((j) => {
      const body = `${j.jd} ${(j.extraTags || []).join(" ")}`;
      const fit = scoreJob(j.role, body);
      return fit ? { ...j, categories: fit.categories, score: fit.score } : null;
    })
    .filter(Boolean)
    // keep only jobs matching at least one requested category chip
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

  // Best profile fit first, then most recent.
  deduped.sort((a, b) => (b.score - a.score) || (b.dateAdded - a.dateAdded));

  const sources = {};
  for (const j of deduped) sources[j.source] = (sources[j.source] || 0) + 1;

  res.status(200).json({
    count: deduped.length,
    sources,
    fetchedAt: Date.now(),
    jobs: deduped.slice(0, 300),
  });
}
