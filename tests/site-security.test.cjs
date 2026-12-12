const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const root = path.join(__dirname, "..");
execFileSync("bash", [path.join(root, "scripts", "build-site.sh")], { cwd: root, stdio: "pipe" });
const site = path.join(root, "_site");
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const files = walk(site).map((f) => path.relative(site, f));

test("published bundle contains no drafts, function source, config or env files", () => {
  const bad = files.filter((f) => /^(index-old|index-new)\.html$|^netlify|^package|^\.env|^scripts\/|^tests\/|\.json$|\.js$|\.cjs$|\.sh$|^\.git/.test(f));
  assert.deepEqual(bad, []);
});
test("security headers are present", () => {
  const h = fs.readFileSync(path.join(site, "_headers"), "utf8");
  for (const k of ["Strict-Transport-Security", "Content-Security-Policy", "X-Frame-Options: DENY", "X-Content-Type-Options: nosniff", "Referrer-Policy", "Permissions-Policy", "frame-ancestors 'none'", "object-src 'none'"]) assert(h.includes(k), "missing " + k);
});
test("security.txt and robots.txt are published", () => {
  assert(files.includes(".well-known/security.txt")); assert(files.includes("robots.txt"));
});
test("llms.txt is published as text/plain and only links to public pages", () => {
  assert(files.includes("llms.txt"));
  const headers = fs.readFileSync(path.join(site, "_headers"), "utf8");
  assert(headers.includes("/llms.txt\n  Content-Type: text/plain; charset=UTF-8\n"), "content type");
  const toml = fs.readFileSync(path.join(root, "netlify.toml"), "utf8");
  assert(!/\[\[redirects\]\]/.test(toml), "no toml redirects");
  assert.equal(fs.existsSync(path.join(root, "_redirects")), false);
  const body = fs.readFileSync(path.join(site, "llms.txt"), "utf8");
  assert.match(body, /^# Hear See Do Online\n\n> Hear See Do Online brings the family together/);
  assert.doesNotMatch(body, /app\.hsdos\.ai|\/\.netlify\/|hearseedo\.english@gmail\.com|Hear See Do V|¥/);
  const links = [...body.matchAll(/\]\((https:\/\/hsdos\.ai[^)]*)\)/g)].map((m) => m[1]);
  assert.deepEqual(links, [
    "https://hsdos.ai/",
    "https://hsdos.ai/about-jona",
    "https://hsdos.ai/privacy",
    "https://hsdos.ai/terms",
  ]);
  for (const file of ["index.html", "about-jona.html", "privacy.html", "terms.html"]) {
    assert(files.includes(file), file);
  }
});
// /demo is a public, unguarded route on app.hsdos.ai (2026-11-25), so the landing page may link to it. /founding stays blocked here.
test("pages never send visitors into the password-protected app checkout", () => {
  for (const f of ["index.html", "terms.html", "privacy.html", "about-jona.html"]) {
    const t = fs.readFileSync(path.join(site, f), "utf8");
    assert(!/app\.hsdos\.ai\/founding/.test(t), f + " links into the locked app");
  }
});
test("every local file a page references exists in the bundle", () => {
  const missing = [];
  for (const f of files.filter((x) => x.endsWith(".html"))) {
    const t = fs.readFileSync(path.join(site, f), "utf8");
    for (const m of t.matchAll(/(?:src|poster|href)="(?!https?:|mailto:|#|data:|tel:)([^"?#]+\.(?:mp4|png|jpg|jpeg|webp|svg|ico|html|mp3))"/g)) {
      const rel = m[1].replace(/^\//, "");
      if (!fs.existsSync(path.join(site, rel))) missing.push(f + " -> " + m[1]);
    }
  }
  assert.deepEqual(missing, []);
});
test("no credentials in tracked files or in any commit (shared scanner)", () => {
  execFileSync("node", [path.join(root, "scripts", "ci", "secret-scan.cjs")], { cwd: root, stdio: "pipe" });
  execFileSync("node", [path.join(root, "scripts", "ci", "secret-scan.cjs"), "--history"], { cwd: root, stdio: "pipe" });
});
test("the unused survey endpoint stays disabled", async () => {
  const r = await require(path.join(root, "netlify", "functions", "struggle-survey.js")).handler({ httpMethod: "POST", body: "{}" });
  assert.equal(r.statusCode, 410);
});

test("the founding form stores landing UTMs in sessionStorage and posts them with the request", () => {
  const h = fs.readFileSync(path.join(site, "index.html"), "utf8");
  for (const id of ["famSource", "famUtmSource", "famUtmMedium", "famUtmCampaign", "famUtmContent"]) {
    assert.ok(h.includes(`id="${id}"`), "missing " + id);
  }
  assert.ok(h.includes("sessionStorage") && h.includes("hsd-fam-utm"), "landing UTMs stay in sessionStorage");
  assert.ok(h.includes("utm:{source:"), "submit body includes utm");
  assert.ok(h.includes("source:document.getElementById('famSource').value"), "submit body includes source");
  assert.ok(!h.includes("document.cookie"), "no cookies");
  assert.ok(!/gtag|googletagmanager|google-analytics/i.test(h), "no analytics tags");
  assert.equal((h.match(/localStorage/g) || []).length, 2, "localStorage stays limited to the language preference");
});
test("the request form shows a Sending state and restores the button on success and failure", () => {
  const h = fs.readFileSync(path.join(site, "index.html"), "utf8");
  assert.ok(h.includes('Sending…') && h.includes('送信中…'), "both languages");
  assert.ok(h.includes("function idle()"), "a single place restores the button");
  assert.equal((h.match(/idle\(\)/g) || []).length >= 3, true, "restored in the success path and the failure path");
  assert.ok(!/btn\.disabled=false/.test(h.replace("function idle(){ btn.disabled=false;", "")), "no path re-enables the button without restoring its label");
});
