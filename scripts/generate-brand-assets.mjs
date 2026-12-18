import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'assets', 'forslog-logo.svg');
const output = path.join(root, 'public');

if (!fs.existsSync(source)) {
  throw new Error(`Canonical FORSLOG founder logo is missing: ${source}`);
}

const sourceSvg = fs.readFileSync(source, 'utf8');
const openTagEnd = sourceSvg.indexOf('>');
const closeTagStart = sourceSvg.lastIndexOf('</svg>');
if (openTagEnd < 0 || closeTagStart <= openTagEnd) {
  throw new Error('Canonical FORSLOG SVG is malformed.');
}
const markMarkup = sourceSvg.slice(openTagEnd + 1, closeTagStart);
const markViewBox = '0 0 905 1681';

const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-labelledby="title">
<title id="title">FORSLOG</title>
<rect width="512" height="512" rx="104" fill="#fff"/>
<svg x="118" y="18" width="276" height="476" viewBox="${markViewBox}" preserveAspectRatio="xMidYMid meet">${markMarkup}</svg>
</svg>`;

const wordmarkSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1160 220" role="img" aria-labelledby="title">
<title id="title">FORSLOG</title>
<svg x="0" y="8" width="112" height="204" viewBox="${markViewBox}" preserveAspectRatio="xMidYMid meet">${markMarkup}</svg>
<text x="150" y="153" font-family="Arial,sans-serif" font-size="132" font-weight="700" letter-spacing="5" fill="#202b43">FORSLOG</text>
</svg>`;

fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(path.join(output, 'icon.svg'), iconSvg);
fs.writeFileSync(path.join(output, 'forslog-wordmark.svg'), wordmarkSvg);

async function renderSvg(svg, name, width, height, background = { r: 255, g: 255, b: 255, alpha: 1 }) {
  const image = sharp(Buffer.from(svg)).resize(width, height, {
    fit: 'contain',
    background,
  });
  await image.png().toFile(path.join(output, name));
}

async function renderIcon(name, size, innerSize = size) {
  const pad = Math.max(0, Math.floor((size - innerSize) / 2));
  const resized = await sharp(Buffer.from(iconSvg))
    .resize(innerSize, innerSize, { fit: 'contain', background: '#ffffff' })
    .png()
    .toBuffer();
  await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  })
    .composite([{ input: resized, left: pad, top: pad }])
    .png()
    .toFile(path.join(output, name));
}

await renderSvg(wordmarkSvg, 'brand-logo.png', 1160, 220, { r: 255, g: 255, b: 255, alpha: 0 });
await renderIcon('favicon-32x32.png', 32);
await renderIcon('apple-touch-icon.png', 180);
await renderIcon('brand-icon.png', 192);
await renderIcon('pwa-192x192.png', 192);
await renderIcon('pwa-512x512.png', 512);
await renderIcon('pwa-maskable-512x512.png', 512, 340);

// Exact Windows AppX logo dimensions; consumed by the RNW packaging workflow.
await renderIcon('windows-square44.png', 88);
await renderIcon('windows-square150.png', 300);
await renderIcon('windows-lockscreen.png', 48);
await renderIcon('windows-square44-24.png', 24);
await renderIcon('windows-store-logo.png', 50);
await renderSvg(wordmarkSvg, 'windows-wide310x150.png', 620, 300, { r: 255, g: 255, b: 255, alpha: 0 });

console.log('Generated all Web/PWA brand assets from assets/forslog-logo.svg (founder mark).');
