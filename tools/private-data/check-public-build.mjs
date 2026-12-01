#!/usr/bin/env node
// Sehgal Hero web app - private data guard (R182, 01-12-2026). Same idea as the Sehgal Maruti guard of 30-11-2026.
// Every file of this repository is PUBLIC (GitHub Pages). This check fails (exit 1) when a public file holds:
//   - a 10-digit mobile, a 17-character chassis number or an e-mail address that is not listed (by SHA-256) in
//     public-on-purpose.json - whatever block it sits in;
//   - a customer or staff name, vehicle, chassis, policy number or mobile from the private list (SHA-256 only, kept
//     OUTSIDE this repo: env HERO_PRIVATE_HASHES or C:/AVNI-LANES/hero-private-data/private-hashes.json).
// It prints counts and file:line with 2 letters of a hit - never a whole value.
//   node tools/private-data/check-public-build.mjs [repo root] [--pattern-only]
// sandbox/build.py runs it after every build; a STOP fails the build. Exit 0 = nothing private found.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const patternOnly = args.includes("--pattern-only");
const root = path.resolve(args.find((a) => !a.startsWith("--")) || path.join(HERE, "..", ".."));
const allowFile = path.join(HERE, "public-on-purpose.json");
const allow = JSON.parse(fs.readFileSync(allowFile, "utf8"));
const privPath = process.env.HERO_PRIVATE_HASHES || "C:/AVNI-LANES/hero-private-data/private-hashes.json";
let priv = { names: [], ids: [] };
if (fs.existsSync(privPath)) priv = JSON.parse(fs.readFileSync(privPath, "utf8"));
else if (!patternOnly) { console.log("STOP: private list not found (" + privPath + ") - run with --pattern-only to check patterns only"); process.exit(2); }

const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
const set = (a) => new Set((a || []).map((x) => (typeof x === "string" ? x : x.sha256)));
const okMob = set(allow.mobiles), okMail = set(allow.emails), okVin = set(allow.chassis);
const pNames = new Set(priv.names), pIds = new Set(priv.ids);
const skip = new Set((allow.skip_files || []).map((f) => f.toLowerCase()));
const TEXT = new Set([".html", ".htm", ".js", ".mjs", ".cjs", ".json", ".txt", ".md", ".svg", ".css", ".webmanifest", ".xml", ".csv", ".map", ""]);
const STATES = "MH|GJ|KA|DL|TN|AP|TS|UP|MP|RJ|HR|PB|WB|KL|GA|CG|OD|BR|JH|UK|HP|AS";
const RX = {
  mobile: /(?<![\d.])(?:\+?91[\s-]?)?([6-9]\d{4})[\s-]?(\d{5})(?![\d.])/g,
  email: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  chassis: /\bM[A-Z0-9]{2}[A-HJ-NPR-Z0-9]{14}\b/g,
  plate: new RegExp("\\b(?:" + STATES + ")[\\s-]?\\d{1,2}[\\s-]?[A-Z]{1,3}[\\s-]?\\d{4}\\b", "gi"),
  policy: /\b[A-Z]?\d{9,18}\b/g,
};

const stops = [], counts = { files: 0, mobile_ok: 0, email_ok: 0, chassis_ok: 0 };
const lineOf = (t, i) => t.slice(0, i).split("\n").length;
const hint = (v) => String(v).slice(0, 2) + "*".repeat(Math.max(3, String(v).length - 2));
const stop = (rel, t, i, kind, v) => stops.push(`${rel}:${lineOf(t, i)} ${kind} ${hint(v)}`);

function scan(rel, t) {
  t = t.replace(/data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g, (m) => "data:" + " ".repeat(Math.max(0, m.length - 5)));
  for (const m of t.matchAll(RX.mobile)) {
    const d = m[1] + m[2];
    if (okMob.has(sha(d))) counts.mobile_ok++; else stop(rel, t, m.index, "mobile", d);
  }
  for (const m of t.matchAll(RX.email)) {
    const v = m[0].toLowerCase();
    if (okMail.has(sha(v))) counts.email_ok++; else stop(rel, t, m.index, "e-mail", v);
  }
  for (const m of t.matchAll(RX.chassis)) {
    if (okVin.has(sha(m[0]))) counts.chassis_ok++; else stop(rel, t, m.index, "chassis", m[0]);
  }
  if (!pIds.size && !pNames.size) return;
  for (const m of t.matchAll(RX.plate)) if (pIds.has(sha(m[0].replace(/[\s-]/g, "").toUpperCase()))) stop(rel, t, m.index, "private vehicle no.", m[0]);
  for (const m of t.matchAll(RX.policy)) if (pIds.has(sha(m[0].toUpperCase()))) stop(rel, t, m.index, "private policy/id no.", m[0]);
  const words = [...t.matchAll(/[A-Za-z]+/g)];
  for (let i = 0; i < words.length; i++) {
    let s = "";
    for (let n = 0; n < 4 && i + n < words.length; n++) {
      if (n > 0) { const gap = t.slice(words[i + n - 1].index + words[i + n - 1][0].length, words[i + n].index); if (!/^[ .]{1,3}$/.test(gap)) break; }
      s = (n ? s + " " : "") + words[i + n][0].toUpperCase();
      if (s.length >= 4 && pNames.has(sha(s))) { stop(rel, t, words[i].index, "private name", s); break; }
    }
  }
}

function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === ".git" || e.name === "node_modules") continue;
    const p = path.join(dir, e.name), rel = path.relative(root, p).replace(/\\/g, "/");
    if (e.isDirectory()) { walk(p); continue; }
    if (skip.has(rel.toLowerCase()) || !TEXT.has(path.extname(e.name).toLowerCase())) continue;
    counts.files++;
    scan(rel, fs.readFileSync(p, "utf8"));
  }
}
// In a git work tree, check exactly what can be published: tracked files + new files the whitelist .gitignore lets in.
let listed = null;
try {
  if (fs.existsSync(path.join(root, ".git")))
    listed = execFileSync("git", ["-C", root, "ls-files", "-co", "--exclude-standard", "-z"], { encoding: "utf8", maxBuffer: 64 << 20 }).split("\0").filter(Boolean);
} catch (e) { listed = null; }
if (listed) {
  for (const rel of listed) {
    const p = path.join(root, rel);
    if (skip.has(rel.toLowerCase()) || !TEXT.has(path.extname(rel).toLowerCase()) || !fs.existsSync(p)) continue;
    counts.files++;
    scan(rel, fs.readFileSync(p, "utf8"));
  }
} else walk(root);
const mode = patternOnly && !pIds.size ? "patterns only" : `patterns + private list (${pNames.size} names, ${pIds.size} numbers)`;
if (stops.length) {
  console.log(stops.slice(0, 60).join("\n") + (stops.length > 60 ? `\n... ${stops.length - 60} more` : ""));
  console.log(`STOP: ${stops.length} private value(s) in public files (${counts.files} files checked, ${mode}). Do not publish.`);
  process.exit(1);
}
console.log(`GUARD OK: 0 private values in ${counts.files} public files (${mode}); allowed on purpose: ${counts.mobile_ok} owner/example mobiles, ${counts.email_ok} example e-mails, ${counts.chassis_ok} made-up chassis.`);
