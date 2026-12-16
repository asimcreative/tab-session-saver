'use strict';

// Renders the toolbar/store icons from assets/icon.svg.
// Usage: npm run icons

const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'assets', 'icon.svg');
const outDir = path.join(root, 'extension', 'icons');
const sizes = [16, 32, 48, 128];

async function main() {
  const svg = fs.readFileSync(source);
  fs.mkdirSync(outDir, { recursive: true });
  for (const size of sizes) {
    const file = path.join(outDir, `icon-${size}.png`);
    await sharp(svg, { density: Math.max(72, Math.ceil((72 * size) / 128) * 4) })
      .resize(size, size)
      .png({ compressionLevel: 9 })
      .toFile(file);
    console.log(`wrote ${path.relative(root, file)}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
