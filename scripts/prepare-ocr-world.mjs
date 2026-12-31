import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { readWorldReferences, worldDigest, worldRoot } from "./lib/ocr-world.mjs";

// Maintainer-only renderer. CI reads the pinned PNGs without system fonts.
assert.equal(process.platform, "win32", "Render world fixtures on Windows with the reference fonts");
const out = process.argv[2] ? path.resolve(process.argv[2]) : worldRoot;
const fonts = {
  Arabic: ["Arial", "Times New Roman"], Hebrew: ["Arial", "Times New Roman"],
  Japanese: ["Yu Gothic Medium", "MS Gothic"], Hangul: ["Malgun Gothic"],
  "zh-Hans": ["Microsoft YaHei", "SimSun"], "zh-Hant": ["Microsoft JhengHei"],
  Thai: ["Leelawadee UI", "Tahoma"], Ethiopic: ["Ebrima"],
  Latin: ["Segoe UI", "Times New Roman"], Cyrillic: ["Arial", "Georgia"], Greek: ["Segoe UI", "Georgia"],
};
const cases = await readWorldReferences();
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const manifest = {
    schemaVersion: 1, license: "CC0-1.0",
    provenance: "Original synthetic examples, rendered offline with Chromium " + browser.version() +
      " on Windows. Fonts are not redistributed. All image defects are simulated.",
    cases: {},
  };
  const rendered = new Map();
  for (const item of cases) {
    const { script, language, source } = item;
    const faces = fonts[language] ?? fonts[script] ?? ["Nirmala UI"];
    const face = source === "message" && script === "Latin" ? "Consolas"
      : faces[Number(["quotes", "poster", "dense"].includes(source)) % faces.length];
    const png = Buffer.from(await page.evaluate(draw, { ...item, face }), "base64");
    manifest.cases[item.id] = worldDigest(item, png);
    rendered.set(item.id, png);
  }
  assert.equal(new Set(Object.values(manifest.cases).map(x => x.image)).size, cases.length);
  await mkdir(path.join(out, "images"), { recursive: true });
  for (const [id, png] of rendered) await writeFile(path.join(out, "images", id + ".png"), png);
  await writeFile(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log("Generated", cases.length, "world OCR fixtures");
} finally {
  await browser.close();
}

async function draw({ id, direction, face, lines, layout, source }) {
  const rtl = direction === "rtl";
  const family = '"Fixture"';
  document.fonts.clear();
  const font = await new FontFace("Fixture", 'local("' + face + '")').load()
    .catch(() => { throw new Error(id + " missing font " + face); });
  document.fonts.add(font);
  // A non-empty measurement alone cannot detect a missing character box.
  const glyph = document.createElement("canvas");
  glyph.width = 120; glyph.height = 92;
  const probe = glyph.getContext("2d");
  probe.font = "44px " + family;
  function raster(char) {
    probe.clearRect(0, 0, 120, 92);
    probe.fillText(char, 18, 60);
    return glyph.toDataURL();
  }
  const empty = raster(" ");
  const missing = raster("\u{10ffff}");
  for (const char of new Set(lines.join(""))) {
    if (/[\p{M}\s]/u.test(char)) continue;
    const bitmap = raster(char);
    if (bitmap === empty || bitmap === missing) throw new Error(id + " missing glyph " + char);
  }

  const canvas = document.createElement("canvas");
  const width = canvas.width = 1060;
  const height = canvas.height = { document: 356, quotes: 280, mixed: 304, receipt: 350,
    poster: 460, dense: 352, message: 260, transit: 268 }[source];
  const ctx = canvas.getContext("2d");
  const ink = "#172532";
  const boxes = [];
  function rect(x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }
  function line(n, center, size, opts = {}) {
    const text = lines[n];
    const left = opts.left ?? 62, right = opts.right ?? width - 62;
    ctx.direction = direction;
    ctx.textAlign = rtl ? "right" : "left";
    const anchor = rtl ? right : left;
    let m;
    for (; size >= 23; size--) {
      ctx.font = (opts.bold ? "bold " : "") + size + "px " + family;
      m = ctx.measureText(text);
      if (m.width <= right - left && m.actualBoundingBoxAscent + m.actualBoundingBoxDescent <= (opts.height ?? 75)) break;
    }
    const y = Math.round(center + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
    const box = { l: anchor - m.actualBoundingBoxLeft, r: anchor + m.actualBoundingBoxRight,
      t: y - m.actualBoundingBoxAscent, b: y + m.actualBoundingBoxDescent };
    if (size < 23 || box.l < left - 12 || box.r > right + 12 || box.t < 20 || box.b > height - 20 ||
        box.r <= box.l || box.b <= box.t ||
        boxes.some(v => v.l < box.r && box.l < v.r && v.t < box.b + 5 && box.t < v.b + 5)) {
      throw new Error(id + " clipped or colliding block " + n);
    }
    boxes.push(box);
    ctx.fillStyle = opts.color ?? ink;
    ctx.fillText(text, anchor, y);
  }
  rect(0, 0, width, height, "#fff");
  switch (source) {
    case "document":
      lines.forEach((_, i) => line(i, 78 + i * 99, 46));
      break;
    case "quotes":
      lines.forEach((_, i) => line(i, 85 + i * 110, 50));
      break;
    case "mixed":
      lines.forEach((_, i) => line(i, 100 + i * 104, 46));
      break;
    case "receipt":
      rect(0, 0, width, height, "#fffdf3");
      for (let i = 0; i < 3; i++) {
        const y = 69 + i * 105;
        line(i * 2, y, 44, rtl ? { left: 510 } : { right: 550 });
        line(i * 2 + 1, y, 42, rtl ? { right: 400 } : { left: 660 });
        if (i < 2) rect(56, y + 52, width - 112, 2, "#c8c0ab");
      }
      break;
    case "poster": {
      rect(0, 0, width, height, "#21203b");
      const x = rtl ? 134 : 926;
      for (let r = 92; r >= 24; r -= 18) {
        ctx.beginPath();
        ctx.arc(x, 109, r, 0, Math.PI * 2);
        ctx.fillStyle = r % 36 === 20 ? "#ff9476" : "#21203b";
        ctx.fill();
      }
      line(0, 110, 90, { bold: true, height: 128, left: rtl ? 260 : 62, right: rtl ? 998 : 800, color: "#ffe7ad" });
      rect(62, 215, 936, 3, "#ff9476");
      line(1, 295, 49, { color: "#fff" });
      line(2, 389, 36, { color: "#e5dcff" });
      break;
    }
    case "dense":
      lines.forEach((_, i) => line(i, 62 + i * 76, 35, { height: 59 }));
      break;
    case "message":
      rect(0, 0, width, height, "#eaefef");
      rect(30, 25, 1000, 93, "#fff");
      rect(30, 141, 1000, 94, "#d3ebdd");
      lines.forEach((_, i) => line(i, 72 + 116 * i, 42, { height: 68 }));
      break;
    case "transit":
      rect(0, 0, width, height, "#102e35");
      line(0, 77, 51, { bold: true, color: "#ffdb87" });
      line(1, 189, 43, { color: "#fff" });
      break;
  }
  const work = document.createElement("canvas");
  work.width = width; work.height = height;
  const c = work.getContext("2d");
  c.fillStyle = "#fff"; c.fillRect(0, 0, width, height);
  if (layout === "rotation") {
    c.translate(width / 2, height / 2);
    c.rotate((rtl ? -1 : 1) * Math.PI / 45);
    c.filter = "blur(0.7px)";
    c.drawImage(canvas, -width / 2, -height / 2);
  } else if (layout === "shadow") {
    c.transform(0.95, 0.023, -0.07, 0.96, 38, -7);
    c.drawImage(canvas, 0, 0);
    c.resetTransform();
    const shade = c.createLinearGradient(0, 0, width, height);
    shade.addColorStop(0, "#242731a8"); shade.addColorStop(.63, "#27202408"); shade.addColorStop(1, "#ffe4a980");
    c.fillStyle = shade; c.fillRect(0, 0, width, height);
  } else if (layout === "compression") {
    const small = document.createElement("canvas");
    small.width = Math.round(width * .55); small.height = Math.round(height * .55);
    small.getContext("2d").drawImage(canvas, 0, 0, small.width, small.height);
    const jpg = new Image();
    jpg.src = small.toDataURL("image/jpeg", .32);
    await jpg.decode();
    c.drawImage(jpg, 0, 0, width, height);
  } else if (layout === "faded") {
    c.filter = "blur(1px) contrast(30%)";
    c.drawImage(canvas, 0, 0);
  } else {
    return canvas.toDataURL().split(",")[1];
  }
  return work.toDataURL().split(",")[1];
}
