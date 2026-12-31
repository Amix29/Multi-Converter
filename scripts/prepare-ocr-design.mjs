import { chromium } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// Render only when updating reference artwork. CI reads the committed PNGs.
// Each tuple specifies the text origin, typeface, pixel size and optional CSS.
const dir = "tests/fixtures/ocr/design";
const manifestFile = path.join(dir, "manifest.json");
const manifest = JSON.parse(await readFile(manifestFile, "utf8"));
// Supply IDs to render new artwork without replacing earlier reference PNGs.
const selected = new Set(process.argv.slice(2));
for (const id of selected) if (!manifest.cases.some(item => item.id === id)) throw Error("Unknown design " + id);
const poster = {
  color: "#123c42", background: "#f6f1d8",
  art: `<circle cx="1110" cy="370" r="205" fill="#ff985d"/>
    <path d="M820 530Q1030 370 1230 480T1550 410V800H820Z" fill="#48abab"/>
    <path d="M0 708Q270 646 550 710T1120 615T1500 595V800H0Z" fill="#0b646c"/>`,
  rows: [
    [74, 90, "Georgia", 92, "font-style:italic"],
    [78, 280, "Arial", 49],
    [78, 380, "Arial", 49],
    [78, 480, "Arial", 49],
  ],
};
const layouts = {
  "fr-poster": {
    color: "#fff1d2", background: "#161838",
    art: `<circle cx="1130" cy="280" r="230" fill="#ffac74"/>
      <circle cx="1040" cy="191" r="205" fill="#161838"/>
      <path d="M800 620Q1040 440 1240 540T1600 515V800H800Z" fill="#8f8bed"/>
      <path d="M0 743Q350 605 660 710T1200 649T1540 580V800H0Z" fill="#414296"/>
      <path d="M1195 65l9 35 35 9-35 9-9 35-9-35-35-9 35-9Z" fill="#fff1d2"/>`,
    rows: [
      [75, 62, "Arial", 34, "letter-spacing:5px;font-weight:bold;color:#ffac74"],
      [68, 165, "Georgia", 119, "font-style:italic"],
      [76, 344, "Georgia", 52],
      [78, 503, "Segoe UI", 44, "font-weight:600"],
      [78, 582, "Segoe UI", 34],
    ],
  },
  "en-cover": {
    color: "#193c36", background: "#f3e8cd",
    art: `<path d="M68 165H1372" stroke="#193c36" stroke-width="4"/>
      <circle cx="1105" cy="456" r="245" fill="#f1744f"/>
      <path d="M785 520Q890 380 1075 490T1440 455V800H785Z" fill="#459f94"/>
      <path d="M785 605Q890 465 1075 575T1440 540V800H785Z" fill="#193c36"/>`,
    rows: [
      [68, 18, "Impact", 108, "letter-spacing:3px"],
      [69, 239, "Georgia", 78, "letter-spacing:-2px"],
      [72, 383, "Georgia", 43, "font-style:italic"],
      [74, 618, "Arial", 36, "font-weight:bold"],
      [74, 693, "Consolas", 30],
    ],
  },
  "es-ticket": {
    color: "#411929", background: "#f15338",
    art: `<rect x="74" y="61" width="1292" height="678" rx="32" fill="#fff0bd"/>
      <path d="M90 525H1350" fill="none" stroke="#411929" stroke-width="3" stroke-dasharray="14 14"/>
      <circle cx="74" cy="525" r="33" fill="#f15338"/><circle cx="1366" cy="525" r="33" fill="#f15338"/>
      <circle cx="1130" cy="290" r="150" fill="#411929"/><path d="M1092 216L1210 290 1092 364Z" fill="#fff0bd"/>`,
    rows: [
      [148, 135, "Arial", 36, "letter-spacing:6px;font-weight:bold"],
      [141, 215, "Impact", 108],
      [149, 394, "Trebuchet MS", 47],
      [150, 607, "Consolas", 43], [812, 607, "Consolas", 43],
    ],
  },
  "de-agenda": {
    color: "#14262c", background: "#d7f393",
    art: `<path d="M75 332H1365M75 467H1365M75 602H1365" stroke="#14262c" stroke-width="3"/>
      <g fill="#14262c" transform="translate(1210,170)">${Array.from({ length: 10 }, (_, n) =>
        '<rect transform="rotate(' + n * 18 + ')" x="-125" y="-13" width="250" height="26"/>').join("")}</g>`,
    rows: [
      [76, 54, "Consolas", 38, "letter-spacing:4px"],
      [69, 122, "Arial", 112, "letter-spacing:-4px;font-weight:900"],
      [76, 370, "Consolas", 46], [526, 370, "Arial", 46],
      [76, 505, "Consolas", 46], [526, 505, "Arial", 46],
      [76, 672, "Georgia", 43, "font-style:italic"],
    ],
  },
  "it-menu": {
    color: "#153e2e", background: "#fcf2d9",
    art: `<rect x="32" y="32" width="1376" height="736" fill="none" stroke="#153e2e" stroke-width="3"/>
      <ellipse cx="1060" cy="428" rx="198" ry="138" transform="rotate(-32 1060 428)" fill="#ffcb32"/>
      <path d="M1120 280Q1000 260 924 139Q1100 124 1120 280M1120 280Q1130 100 1290 130Q1240 266 1120 280" fill="#26764d"/>`,
    rows: [
      [101, 80, "Georgia", 78, "font-weight:bold"],
      [105, 212, "Georgia", 52, "font-style:italic;color:#a43625"],
      [108, 346, "Calibri", 48], [108, 427, "Calibri", 48], [108, 508, "Calibri", 48],
      [108, 655, "Consolas", 35],
    ],
  },
  "pt-card": {
    color: "#fff9e8", background: "linear-gradient(112deg,#411b67,#77347a 66%,#e88079)",
    art: `<circle cx="1125" cy="395" r="240" fill="#ffb562"/>
      <path d="M865 415H1440V800H865Z" fill="#682570"/>
      <path d="M910 445H1440M932 493H1440M957 559H1440M988 647H1440" stroke="#ef746d" stroke-width="15"/>`,
    rows: [
      [76, 61, "Segoe UI", 33, "letter-spacing:6px;font-weight:bold"],
      [67, 151, "Georgia", 143, "font-style:italic"],
      [75, 379, "Trebuchet MS", 55], [78, 541, "Calibri", 44],
      [78, 642, "Calibri", 42, "font-weight:bold;color:#ffe1a6"],
    ],
  },
  "ja-exhibit": {
    color: "#122440", background: "#f7f3e6",
    art: `<circle cx="1054" cy="292" r="192" fill="#f05a3b"/>
      <path d="M794 510L1095 250 1440 520V800H705Z" fill="#456189"/>
      <path d="M960 366L1095 250 1229 355 1110 320 1075 350 1056 312Z" fill="#fff"/>
      <path d="M610 745Q978 556 1440 592V800H610Z" fill="#122440"/>`,
    rows: [
      [84, 79, "Yu Gothic", 45, "font-weight:bold;letter-spacing:7px"],
      [70, 193, "Yu Gothic", 146, "font-weight:bold"],
      [79, 447, "Yu Gothic", 50], [83, 636, "Yu Gothic", 37, "font-weight:bold"],
    ],
  },
  "en-table": {
    color: "#191f29", background: "#acd5fa",
    art: `<rect x="230" width="980" height="800" fill="#fffcf4"/>
      <path d="M315 212H1125M315 537H1125" stroke="#191f29" stroke-width="3" stroke-dasharray="12 9"/>`,
    rows: [
      [314, 75, "Arial", 68, "font-weight:900;letter-spacing:5px"],
      [315, 260, "Consolas", 44], [315, 346, "Consolas", 44],
      [315, 438, "Consolas", 44, "font-weight:bold"],
      [315, 625, "Consolas", 43],
    ],
  },
  "ar-concert": {
    rtl: true, color: "#fff2ce", background: "#142e43",
    art: `<path d="M56 800V345a260 260 0 0 1 520 0V800" fill="#185360"/>
      <path d="M330 134A148 148 0 1 0 514 327A130 130 0 0 1 330 134Z" fill="#f3bd76"/>
      <g transform="translate(282 568) rotate(34)">
        <path d="M-25 -270Q-35 -192 -124 -105C-275 53 -135 189 0 189S275 53 124 -105Q35 -192 25 -270Z" fill="#ef875a"/>
        <path d="M-23 -403H23V-230H-23Z" fill="#803e37"/>
        <path d="M-23 -403L-51 -461H-9L23 -403Z" fill="#ef875a"/>
        <g fill="#142e43"><circle cy="-36" r="49"/><circle cx="-85" cy="27" r="20"/>
          <circle cx="85" cy="27" r="20"/><rect x="-47" y="106" width="94" height="12"/></g>
        <path d="M-12 -398V108M-4 -398V108M4 -398V108M12 -398V108" stroke="#fff2ce" stroke-width="2"/>
      </g>
      <path d="M697 377H1342" stroke="#f3bd76" stroke-width="2"/>`,
    rows: [
      [98, 68, "Tahoma", 40, "font-weight:bold;color:#f3bd76"],
      [92, 145, "Times New Roman", 149, "font-weight:bold"],
      [98, 428, "Tahoma", 54], [98, 534, "Tahoma", 48],
      [98, 668, "Arial", 43, "color:#ffe0a6"],
    ],
  },
  "ru-festival": {
    color: "#13314e", background: "#e1f4ff",
    art: `<circle cx="1135" cy="269" r="218" fill="#ff806c"/>
      <path d="M735 575L1010 236 1145 388 1275 215 1450 423V800H735Z" fill="#6ba6db"/>
      <path d="M855 426L1010 236 1091 327 1006 297 972 354 956 324Z" fill="#fffdf3"/>
      <path d="M768 530Q1032 391 1440 524V800H768Z" fill="#295788"/>
      <path d="M718 590Q1120 491 1440 605V800H718Z" fill="#e1f4ff"/>
      <g fill="#13314e">
        <path d="M905 432l-85 235h170ZM1326 318l-112 326h224ZM1146 467l-62 137h124Z"/>
        <path d="M832 758Q1182 469 1440 684V800H832Z"/>
        <path d="M905 608V725M1146 570V660M1326 595V679" stroke="#13314e" stroke-width="16"/>
      </g>
      <path d="M846 72l9 48 48 9-48 9-9 48-9-48-48-9 48-9Z" fill="#295788"/>
      <path d="M78 464H710" stroke="#295788" stroke-width="3"/>`,
    rows: [
      [78, 71, "Arial", 38, "font-weight:bold;letter-spacing:5px;color:#295788"],
      [69, 158, "Georgia", 98, "font-weight:bold"],
      [77, 322, "Georgia", 52, "font-style:italic"],
      [78, 526, "Segoe UI", 49, "font-weight:600"],
      [78, 639, "Arial", 39],
    ],
  },
  "zh-CN-lecture": {
    color: "#193d35", background: "#fff5d9",
    art: `<circle cx="1110" cy="283" r="204" fill="#e46848"/>
      <path d="M812 546V328H916V196H985V312H1025V257H1088V475H1171V334H1249V547Z" fill="#3c8877"/>
      <path d="M1034 616V403H1096V241H1174V368H1230V295H1320V666Z" fill="#193d35"/>
      <path d="M846 357H886M846 384H886M846 411H886M936 233H966M936 260H966M936 287H966
        M1116 279H1154M1116 308H1154M1116 337H1154M1252 333H1298M1252 362H1298" stroke="#fff5d9" stroke-width="10"/>
      <path d="M760 490Q940 479 1060 562Q1180 479 1360 490V719Q1180 708 1060 756Q940 708 760 719Z" fill="#193d35"/>
      <path d="M779 465Q940 463 1060 552Q1180 463 1341 465V684Q1180 682 1060 733Q940 682 779 684Z" fill="#f5d399"/>
      <path d="M1060 552V733M811 523Q938 521 1018 579M811 566Q938 564 1018 622M811 609Q938 607 1018 665
        M1309 523Q1182 521 1102 579M1309 566Q1182 564 1102 622M1309 609Q1182 607 1102 665" stroke="#a56240" stroke-width="4" fill="none"/>
      <path d="M82 483H681" stroke="#193d35" stroke-width="2"/>`,
    rows: [
      [82, 71, "Microsoft YaHei", 40, "font-weight:bold;letter-spacing:9px;color:#a93e27"],
      [74, 185, "SimSun", 115, "font-weight:bold"],
      [80, 368, "Microsoft YaHei", 44],
      [81, 554, "Microsoft YaHei", 44, "font-weight:bold"],
      [81, 656, "Microsoft YaHei", 38],
    ],
  },
};
for (const [style, spacing] of Object.entries({
  normal: "normal", tight: "-0.11em", wide: "0.28em", tracked: "normal",
})) {
  layouts["fr-" + style] = { ...poster, spacing, tracking: style === "tracked" ? "0.08em" : "normal" };
}

if (process.platform !== "win32") throw Error("Render design reference images on Windows.");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 800 }, deviceScaleFactor: 1 });
  for (const item of manifest.cases) {
    if (selected.size && !selected.has(item.id)) continue;
    const layout = layouts[item.id];
    if (!Object.hasOwn(layouts, item.id) || layout.rows.length !== item.lines.length) throw Error(item.id);
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>
      body{margin:0;background:${layout.background};color:${layout.color}}
      div{position:absolute;white-space:pre;line-height:1.2;
        word-spacing:${layout.spacing ?? "normal"};letter-spacing:${layout.tracking ?? "normal"}}
      </style><svg width="1440" height="800">${layout.art}</svg>`);
    await page.evaluate(async ({ rows, lines, rtl }) => {
      for (const [i, [x, y, font, size, style = ""]] of rows.entries()) {
        const face = new FontFace("probe", font === "Yu Gothic"
          ? 'local("YuGothic-Regular"),local("Yu Gothic Regular"),local("Yu Gothic")'
          : 'local("' + font + '")');
        await face.load().catch(() => { throw Error("Missing font: " + font); });
        const line = document.createElement("div");
        if (rtl) line.dir = "rtl";
        line.style.cssText = `${rtl ? "right" : "left"}:${x}px;top:${y}px;font-family:"${font}";font-size:${size}px;${style}`;
        line.textContent = lines[i];
        document.body.append(line);
      }
      await document.fonts.ready;
      const boxes = Array.from(document.querySelectorAll("div"), line => line.getBoundingClientRect());
      for (const [i, box] of boxes.entries()) {
        if (box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth || boxes.slice(i + 1).some(other =>
          box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top)) {
          throw Error("Layout overlap near " + lines[i]);
        }
      }
    }, { rows: layout.rows, lines: item.lines, rtl: layout.rtl });
    const png = await page.screenshot({ animations: "disabled" });
    await writeFile(path.join(dir, item.id + ".png"), png);
    item.sha256 = createHash("sha256").update(png).digest("hex");
  }
  await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
} finally {
  await browser.close();
}
