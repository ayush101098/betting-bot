// api/anthropic.js — Vercel serverless proxy for Claude.
// Keeps ANTHROPIC_API_KEY server-side. The browser posts {system, user} and gets {text}.
// Used by the "Parse with AI" and "Resume Tailor" features in index.html.

import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic(); // reads ANTHROPIC_API_KEY from the environment

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  if (!process.env.ANTHROPIC_API_KEY) {
    return res.status(500).json({
      error: "ANTHROPIC_API_KEY is not set. Add it in Vercel → Project → Settings → Environment Variables.",
    });
  }

  try {
    const { system, user, max_tokens } = req.body || {};
    if (!user) return res.status(400).json({ error: "Missing 'user' field." });

    const message = await client.messages.create({
      model: "claude-opus-4-8",
      max_tokens: Math.min(max_tokens || 2000, 4000),
      system: system || "",
      messages: [{ role: "user", content: String(user) }],
    });

    const text = (message.content || [])
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();

    res.status(200).json({ text });
  } catch (e) {
    res.status(500).json({ error: e?.message || "Claude request failed." });
  }
}
