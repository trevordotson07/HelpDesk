import { readFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.argv[2];
if (!root) throw new Error('Usage: node scripts/check-packaged-guides.mjs <package-root>');
const manifest = await readFile(path.join(root, 'apps/web/src/product-guides.ts'), 'utf8');
const names = [...new Set([...manifest.matchAll(/\bimage:'([a-z0-9-]+)'/g)].map(match => match[1]))];
if (!names.length) throw new Error('No product guide images found in the manifest.');
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
for (const name of names) {
  const image = await readFile(path.join(root, 'apps/web/public/guides', `${name}.png`));
  if (!image.subarray(0, signature.length).equals(signature)) throw new Error(`Invalid guide PNG: ${name}`);
}
process.stdout.write(names.map(name => `${name}.png`).join(' '));
