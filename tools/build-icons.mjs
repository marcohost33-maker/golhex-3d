// Renders app/icon.svg into the PNG icons of the installable web version (app/*.png).
//
//   node tools/build-icons.mjs
//
// Run by hand after a change of the drawing; the PNG files are committed. PNG bytes depend on the browser
// version, so there is no byte check: tests/build-pages.test.ts checks size and format of the committed files.
// Maskable icons (Android cuts them to a circle or rounded square) and the iOS icon are full-bleed; the maskable
// drawing stays inside the safe zone, the circle with 80 % of the icon width (W3C manifest, "icon masks").
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const app = fileURLToPath(new URL('../app/', import.meta.url));
const svg = readFileSync(join(app, 'icon.svg'), 'utf8');
// [file, pixels, scale of the column, corner radius of the ground in viewBox units]
const ICONS = [
  ['favicon-48.png', 48, 1.08, 96],
  ['icon-192.png', 192, 1, 96],
  ['icon-512.png', 512, 1, 96],
  ['apple-touch-icon.png', 180, 0.9, 0],
  ['icon-maskable-192.png', 192, 0.9, 0],
  ['icon-maskable-512.png', 512, 0.9, 0],
];
const browser = await chromium.launch();
try {
  for (const [file, px, scale, radius] of ICONS) {
    const page = await browser.newPage({ viewport: { width: px, height: px } });
    const drawing = svg
      .replace('<rect id="grund"', `<rect id="grund" rx="${radius}"`)
      .replace('<g id="saeule"', `<g id="saeule" transform="translate(256 256) scale(${scale}) translate(-256 -255)"`);
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${px}px;height:${px}px}</style>${drawing}`);
    writeFileSync(join(app, file), await page.screenshot({ omitBackground: true }));
    await page.close();
    console.log(`wrote app/${file} (${px} px)`);
  }
} finally { await browser.close(); }
