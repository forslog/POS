import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'assets', 'iconbrico.png');
const output = path.join(root, 'public');

// Keep every installed/web icon derived from the single approved source image.
async function render(name, size, innerSize = size) {
  await sharp(source)
    .resize(innerSize, innerSize, { fit: 'contain', background: '#ffffff' })
    .extend({
      top: Math.floor((size - innerSize) / 2),
      bottom: Math.ceil((size - innerSize) / 2),
      left: Math.floor((size - innerSize) / 2),
      right: Math.ceil((size - innerSize) / 2),
      background: '#ffffff',
    })
    .resize(size, size)
    .png()
    .toFile(path.join(output, name));
}

await render('favicon-32x32.png', 32);
await render('apple-touch-icon.png', 180);
await render('brand-icon.png', 192);
await render('pwa-192x192.png', 192);
await render('pwa-512x512.png', 512);
// Keep the actual mark inside Android/browser maskable safe area.
await render('pwa-maskable-512x512.png', 512, 340);
console.log('Generated favicon, Apple touch icon and PWA icons from assets/iconbrico.png');
