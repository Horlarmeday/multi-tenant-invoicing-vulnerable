import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function readEnvExample(): Record<string, string> {
  const content = readFileSync(resolve(import.meta.dirname, '../../.env.example'), 'utf8');
  const entries = content
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .map((line) => {
      const index = line.indexOf('=');
      return [line.slice(0, index), line.slice(index + 1)] as const;
    });
  return Object.fromEntries(entries);
}
