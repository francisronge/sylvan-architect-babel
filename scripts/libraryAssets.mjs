import { readFile } from 'node:fs/promises';
import path from 'node:path';

// These public assets load by URL. A missing model or texture cannot
// break a bundle import, even if it leaves the gallery unusable.
export const libraryFiles = [
  'arrival.webp', 'arrival-portrait.webp', 'binding.webp', 'bounce.webp', 'calf.webp', 'crimson-hexagon.json', 'floor.webp', 'hand.glb',
  'itinerary.webp', 'light.webp', 'pen.webp', 'skin.webp', 'timber.webp', 'twill.webp',
];

export async function libraryAssetFaults(root, dist) {
  const faults = [];
  for (const file of libraryFiles) {
    const source = await readFile(path.join(root, 'public/library', file)).catch(() => null);
    const built = await readFile(path.join(dist, 'library', file)).catch(() => null);
    if (!source?.length) faults.push(`public/library/${file} (missing or empty)`);
    else if (file.endsWith('.webp') &&
      (source.toString('ascii', 0, 4) !== 'RIFF' || source.toString('ascii', 8, 12) !== 'WEBP'
        || source.readUInt32LE(4) + 8 !== source.length)) {
      faults.push(`public/library/${file} (invalid WebP container)`);
    }
    if (!built?.length) faults.push(`dist/library/${file} (missing or empty)`);
    else if (source && !built.equals(source)) faults.push(`dist/library/${file} differs from public/library/${file}`);
  }
  return faults;
}
