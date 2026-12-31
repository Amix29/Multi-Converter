import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { qualityRoot, readQualityReferences, sha256, verifyQualityFixture } from "./lib/ocr-quality.mjs";

// Deliberate updates only. All three native jobs consume the same PNG bytes.
// Reference text is independent of OCR output and never inferred from pixels.
if (process.platform !== "win32") throw Error("Render the reference images using Windows fonts.");
const cases = await readQualityReferences();
const manifest = {
  schemaVersion: 1,
  license: "CC0-1.0",
  provenance: "Original synthetic examples rendered in Chromium on Windows. Fonts are not redistributed. Photo and scan defects are simulated.",
  cases: {},
};
const output = path.join(qualityRoot, "images");
const previous = process.argv.includes("--append")
  ? JSON.parse(await readFile(path.join(qualityRoot, "manifest.json"), "utf8")) : null;
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const fonts = ["Arial", "Georgia", "Calibri", "Consolas", "Segoe UI", "Trebuchet MS", "Impact", "Times New Roman",
    "Tahoma", "Microsoft YaHei", "SimSun", "Yu Gothic", "MS Gothic"];
  await page.evaluate(async list => {
    for (const font of list) {
      const source = font === "Yu Gothic" ? 'local("YuGothic-Regular"),local("Yu Gothic Regular")'
        : font === "MS Gothic" ? 'local("MS Gothic"),local("MS-Gothic")' : 'local("' + font + '")';
      await new FontFace("probe", source).load().catch(() => { throw Error("Missing font " + font); });
    }
  }, fonts);
  for (const item of cases) {
    if (previous?.cases[item.id]) {
      verifyQualityFixture(item, previous, await readFile(path.join(output, item.id + ".png")));
      manifest.cases[item.id] = previous.cases[item.id];
      continue;
    }
    const png = Buffer.from(await page.evaluate(render, item), "base64");
    manifest.cases[item.id] = { image: sha256(png), text: sha256(item.lines.join("\n")) };
    await writeFile(path.join(output, item.id + ".png"), png);
  }
  await writeFile(path.join(qualityRoot, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log("Generated", cases.length, "OCR quality fixtures");
} finally {
  await browser.close();
}

async function render({ category, layout, lines, id, language }) {
  const canvas = document.createElement("canvas");
  const w = canvas.width = 1080;
  const h = canvas.height = category === "structured" ? 550 : category === "design" ? 540 : 320;
  const c = canvas.getContext("2d");
  const rtl = language === "ar";
  if (rtl) {
    c.direction = "rtl";
    c.textAlign = "right";
  }
  const ink = "#182527";
  function rect(x, y, width, height, color) {
    c.fillStyle = color;
    c.fillRect(x, y, width, height);
  }
  function disk(x, y, radius, color) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, radius, 0, Math.PI * 2);
    c.fill();
  }
  const boxes = [];
  function line(n, x, y, maxWidth, font, size, style = "", color = ink) {
    const text = lines[n];
    const serif = font === "Georgia" || font === "Times New Roman";
    if (language === "zh-CN") font = serif ? "SimSun" : "Microsoft YaHei";
    if (language === "ja") font = font === "Consolas" || serif ? "MS Gothic" : "Yu Gothic";
    if (rtl) {
      font = serif ? "Times New Roman" : font === "Arial" ? "Arial" : "Tahoma";
      // Keep the poster art clear. In tables place labels on the right, values on the left.
      x = category === "design" ? x + maxWidth : w - x;
    }
    const measure = px => {
      c.font = style + " " + px + 'px "' + font + '"';
      return c.measureText(text);
    };
    let m = measure(size);
    while (m.width > maxWidth && size > 30) m = measure(--size);
    const left = x - m.actualBoundingBoxLeft, right = x + m.actualBoundingBoxRight;
    const top = y - m.actualBoundingBoxAscent, bottom = y + m.actualBoundingBoxDescent;
    if (m.width > maxWidth || left < 25 || right > w - 25 || top < 25 || bottom > h - 25 ||
        boxes.some(b => b.right > left && b.left < right && b.bottom > top && b.top < bottom)) {
      throw Error("Overlapping or clipped text on " + id + " line " + n);
    }
    boxes.push({ left, right, top, bottom });
    c.fillStyle = color;
    c.fillText(text, x, y);
  }
  rect(0, 0, w, h, "#fff");
  if (category === "design") {
    const themes = {
      concert: ["#181237", "#ffeaba", "#fc705b", "Impact", ""],
      travel: ["#c9efeb", "#133d53", "#ff914c", "Georgia", "italic"],
      menu: ["#fff2d6", "#273d25", "#d45f34", "Times New Roman", "bold italic"],
      cover: ["#5d243e", "#fff4d2", "#e7aecc", "Georgia", "bold"],
      workshop: ["#ffdc62", "#2a2734", "#7163d8", "Trebuchet MS", "bold"],
    };
    const [paper, text, accent, face, style] = themes[layout];
    rect(0, 0, w, h, paper);
    if (layout === "concert") {
      for (let i = 0; i < 13; i++) rect(738 + i * 27, 419, 17, -100 - 234 * Math.abs(Math.sin(i * 0.39)), accent);
    } else if (layout === "travel") {
      disk(913, 188, 122, accent);
      for (let i = 0; i < 4; i++) {
        c.fillStyle = i % 2 ? "#157776" : "#298e96";
        c.beginPath();
        c.moveTo(732, h);
        c.quadraticCurveTo(805 + i * 42, 212 + i * 60, w, 208 + i * 90);
        c.lineTo(w, h);
        c.fill();
      }
    } else if (layout === "menu") {
      disk(885, 261, 142, "#fffdf1");
      disk(885, 261, 107, accent);
      disk(917, 240, 26, "#ffd564");
      disk(863, 272, 45, "#ffd564");
      rect(65, 87, 580, 3, text);
    } else if (layout === "cover") {
      for (let i = 0; i < 7; i++) {
        rect(750 + i * 40, 100 + 50 * Math.cos(i * 0.9), 32, 326, i % 2 ? accent : text);
      }
    } else {
      for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) {
        disk(778 + j * 72, 90 + i * 72, 32, (i + j) % 3 ? accent : text);
      }
    }
    line(0, 55, 215, 648, face, 96, style, text);
    line(1, 60, 311, 650, "Segoe UI", 44, "bold", text);
    line(2, 60, 454, 651, "Calibri", 36, "", text);
  } else if (category === "structured") {
    const menu = layout === "prices";
    const accent = menu ? "#6d1f24" : "#124958";
    rect(0, 0, w, h, menu ? "#fff6e3" : "#f9faf9");
    rect(0, 0, w, 118, accent);
    line(0, 64, 81, 940, menu ? "Georgia" : "Segoe UI", 54, "bold", "#fff");
    for (let row = 0; row < 3; row++) {
      const y = 225 + row * 130;
      const style = row === 2 && layout === "invoice" ? "bold" : "";
      if (row === 1 && layout === "stock") rect(0, y - 78, w, 128, "#e5e9f1");
      rect(53, y + 48, 974, 2, "#c2ccc6");
      line(1 + row * 2, 65, y, 492, menu ? "Georgia" : "Arial", 44, style);
      line(2 + row * 2, 652, y, 370, layout === "contacts" ? "Segoe UI" : "Consolas", 44, style);
    }
  } else {
    const faces = { letter: "Georgia", notice: "Arial", memo: "Calibri", book: "Times New Roman",
      note: "Trebuchet MS", double: "Consolas", quotes: "Georgia", marks: "Segoe UI" };
    if (layout === "tight") c.wordSpacing = "-4px";
    if (layout === "wide") c.wordSpacing = "10px";
    if (layout === "contrast") rect(0, 0, w, h, "#dcdad4");
    if (layout === "rotation") {
      c.translate(w / 2, h / 2);
      c.rotate(-3.5 * Math.PI / 180);
      c.translate(-w / 2, -h / 2);
    }
    for (const i of [0, 1]) {
      line(i, 70, 127 + i * 93, 940, faces[layout] ?? "Arial", 51, layout === "notice" ? "bold" : "",
        layout === "contrast" ? "#93918f" : ink);
    }
  }
  if (boxes.length !== lines.length) throw Error("Missing lines in " + id);
  if (layout === "compression") {
    const compressed = new Image();
    compressed.src = canvas.toDataURL("image/jpeg", 0.12);
    await compressed.decode();
    c.drawImage(compressed, 0, 0);
  }
  if (layout === "blur" || layout === "perspective") {
    const paper = await createImageBitmap(canvas);
    rect(0, 0, w, h, layout === "blur" ? "#fff" : "#595751");
    if (layout === "blur") {
      c.filter = "blur(1.6px)";
      c.drawImage(paper, 0, 0);
    } else {
      // A trapezoidal page with uneven light, like a phone held at an angle.
      for (let y = 0; y < h; y++) {
        const inset = 80 - y * 0.2;
        c.drawImage(paper, 0, y, w, 1, inset, y, w - inset * 2, 1);
      }
      const shade = c.createLinearGradient(0, 0, w, h);
      shade.addColorStop(0, "#43291b77");
      shade.addColorStop(1, "#43291b00");
      rect(0, 0, w, h, shade);
    }
    paper.close();
  }
  return canvas.toDataURL("image/png").split(",")[1];
}
