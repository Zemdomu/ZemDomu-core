import fs from 'fs';
import path from 'path';

export function findTsConfig(start: string): string | undefined {
  let directory = path.resolve(start);
  while (true) {
    const candidate = path.join(directory, 'tsconfig.json');
    try { if (fs.statSync(candidate).isFile()) return candidate; } catch { /* Continue to the filesystem root. */ }
    const parent = path.dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}
