// Gera a imagem de compartilhamento da loja (1200x630, JPEG) a partir do emblema.
// Uso: node scripts/make-og-image.mjs  → apps/storefront/public/brand/og-image.jpg
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

const crest = await readFile('apps/storefront/public/brand/ramazzoni-crest.svg', 'utf8');
const inner = crest.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/<rect[^>]*\/>/, '');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <radialGradient id="g" cx="50%" cy="38%" r="70%">
      <stop offset="0" stop-color="#2a211a"/><stop offset="1" stop-color="#0b0908"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#g)"/>
  <path d="M420 600 V250 A180 180 0 0 1 780 250 V600" fill="none" stroke="#c8a45d" stroke-opacity="0.35" stroke-width="3"/>
  <g transform="translate(480 120) scale(1.5)">${inner}</g>
  <text x="600" y="400" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="76" letter-spacing="10" fill="#f1e6d2">RAMAZZONI</text>
  <text x="600" y="450" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="26" letter-spacing="12" fill="#c8a45d">THE GALLERY</text>
  <text x="600" y="520" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-size="30" fill="#d9ccb6">Muito mais que roupas.</text>
</svg>`;
await sharp(Buffer.from(svg)).jpeg({ quality: 86, mozjpeg: true }).toFile('apps/storefront/public/brand/og-image.jpg');
console.log('ok');
