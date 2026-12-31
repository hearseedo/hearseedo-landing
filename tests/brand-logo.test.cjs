const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const zlib = require("node:zlib");

const root = path.join(__dirname, "..");
execFileSync("bash", [path.join(root, "scripts", "build-site.sh")], { cwd: root, stdio: "pipe" });
const site = path.join(root, "_site");

function pngAlphaExtrema(file) {
  const data = fs.readFileSync(file);
  assert.equal(data.subarray(0, 8).toString("binary"), "\x89PNG\r\n\x1a\n");
  let pos = 8;
  let width, height, color;
  const idat = [];
  while (pos < data.length) {
    const len = data.readUInt32BE(pos);
    const type = data.subarray(pos + 4, pos + 8).toString("ascii");
    const chunk = data.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      color = chunk[9];
    } else if (type === "IDAT") idat.push(chunk);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  assert.equal(color, 6, file + " must be RGBA");
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = 4;
  const stride = width * bpp;
  let i = 0;
  let prev = Buffer.alloc(stride);
  let min = 255, max = 0, transparent = 0;
  const paeth = (a, b, c) => {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const filter = raw[i++];
    const row = Buffer.from(raw.subarray(i, i + stride));
    i += stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? row[x - bpp] : 0;
      const up = prev[x];
      const ul = x >= bpp ? prev[x - bpp] : 0;
      if (filter === 1) row[x] = (row[x] + left) & 255;
      else if (filter === 2) row[x] = (row[x] + up) & 255;
      else if (filter === 3) row[x] = (row[x] + ((left + up) >> 1)) & 255;
      else if (filter === 4) row[x] = (row[x] + paeth(left, up, ul)) & 255;
      else if (filter !== 0) throw new Error("unsupported PNG filter " + filter);
    }
    for (let x = 0; x < width; x++) {
      const a = row[x * 4 + 3];
      if (a < min) min = a;
      if (a > max) max = a;
      if (a === 0) transparent++;
    }
    prev = row;
  }
  return { width, height, min, max, transparent };
}

test("header wordmarks are transparent PNGs at the approved size", () => {
  for (const rel of ["images/brand/hearseedo-wordmark.png", "images/brand/hsdv-wordmark.png"]) {
    const info = pngAlphaExtrema(path.join(site, rel));
    assert.equal(info.width, 2048);
    assert.equal(info.height, 682);
    assert.equal(info.min, 0, rel + " needs transparent pixels");
    assert.ok(info.transparent > 100000, rel + " should keep a transparent background");
  }
});

test("platform entrance uses the Hear See Do logo and V exploration uses the V wordmark", () => {
  const html = fs.readFileSync(path.join(site, "index.html"), "utf8");
  assert.match(html, /id="brand-logo"/);
  assert.match(html, /images\/brand\/hearseedo-wordmark\.png/);
  assert.match(html, /images\/brand\/hsdv-wordmark\.png/);
  assert.match(html, /img\.alt=v\?'Hear See Do V':'Hear See Do'/);
  assert.match(html, /brandLogo\(v\)/);
});

test("Four V titles and pathway cards use the V app stage colours", () => {
  const html = fs.readFileSync(path.join(site, "index.html"), "utf8");
  assert.match(html, /h3 class="voice">Voice/);
  assert.match(html, /h3 class="vision">Vision/);
  assert.match(html, /h3 class="venture">Venture/);
  assert.match(html, /h3 class="victory">Victory/);
  assert.match(html, /--pink:#ed408e;--gold:#ffbf30;--green:#a5d34a;--blue:#579aff/);
  assert.match(html, /\.four h3\.voice\{color:var\(--pink\)\}/);
  assert.match(html, /\.four h3\.vision\{color:var\(--gold\)\}/);
  assert.match(html, /\.four h3\.venture\{color:var\(--green\)\}/);
  assert.match(html, /\.four h3\.victory\{color:var\(--blue\)\}/);
  assert.match(html, /\.four article\{padding:20px;border-color:var\(--phase\);border-top:3px solid var\(--phase\)\}/);
  assert.match(html, /\.four article:has\(\.voice\)\{--phase:var\(--pink\)\}/);
  assert.match(html, /\.four article:has\(\.vision\)\{--phase:var\(--gold\)\}/);
  assert.match(html, /\.four article:has\(\.venture\)\{--phase:var\(--green\)\}/);
  assert.match(html, /\.four article:has\(\.victory\)\{--phase:var\(--blue\)\}/);
});

test("pathway cards show approved age-pathway artwork with bilingual alt text", () => {
  const html = fs.readFileSync(path.join(site, "index.html"), "utf8");
  for (const [id, en, ja] of [
    ["junior", "Junior High pathway: Find Your Voice", "中学生パスウェイ：自分の声を見つけよう"],
    ["high", "High School pathway: Design Your Future", "高校生パスウェイ：未来を描こう"],
    ["college", "College / University pathway: Create Real Impact", "大学・短大・専門学校生パスウェイ：社会に役立つものを創ろう"],
  ]) {
    assert.match(html, new RegExp(`data-pathway="${id}"[\\s\\S]*?src="images/pathways/${id}\\.webp"[^>]*loading="lazy"`));
    assert.match(html, new RegExp(`data-alt-en="${en.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
    assert.match(html, new RegExp(`data-alt-ja="${ja}"`));
    assert.ok(fs.existsSync(path.join(site, "images/pathways", id + ".webp")), id + " artwork missing from bundle");
    assert.ok(fs.statSync(path.join(site, "images/pathways", id + ".webp")).size < 80000, id + " artwork should stay compact");
  }
  assert.match(html, /\.card\.age img\{display:block;width:100%;height:148px;object-fit:cover;object-position:center 18%\}/);
  assert.match(html, /img\.alt=language==='ja'\?img\.dataset\.altJa:img\.dataset\.altEn/);
});

test("Family card shows the approved artwork without cropping the logo text", () => {
  const html = fs.readFileSync(path.join(site, "index.html"), "utf8");
  assert.match(html, /id="family-card"><img src="images\/landing\/hearseedo-family\.webp"[^>]*width="1672" height="941" loading="lazy"/);
  assert.match(html, /data-alt-en="HearSeeDo Family — Growing Confidence Together\. Four monkey characters gather around a table to draw and hold a small glowing house\. Confidence First\. Humanity Always\."/);
  assert.match(html, /data-alt-ja="HearSeeDo Family — 一緒に自信を育てる。4匹のサルのキャラクターがテーブルを囲み、絵を描いたり小さな光る家を持ったりしている。Confidence First\. Humanity Always\."/);
  assert.match(html, /#v-card>img,#family-card>img\{height:auto;aspect-ratio:1672\/941;object-fit:contain\}/);
  assert.match(html, /id="v-card"><img src="images\/landing\/hsdv-four-v-pathway\.webp"/);
  assert.ok(!html.includes("images/landing/04-all-levels-community.webp"));
  assert.ok(fs.existsSync(path.join(site, "images/landing/hearseedo-family.webp")));
  assert.ok(fs.statSync(path.join(site, "images/landing/hearseedo-family.webp")).size < 220000);
});
