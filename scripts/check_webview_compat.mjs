import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const checks = [
  ['mock rewards enabled', /allowWebMockFallback["']?\s*[:=]\s*(?:true\b|!0\b)/],
  ['unsupported JS operator', /\?\.(?!\d)|\?\?|\|\|=|&&=/],
  ['unsupported CSS', /\binset\s*:|:has\(|:not\([^()]*\s[^()]*\)/],
];
const root = process.argv[2] ?? 'dist';
const files = readdirSync(root, { recursive: true }).filter(name => /\.(?:m?js|css|html)$/i.test(name));
if (!files.some(name => name.endsWith('.js'))) throw Error('Build the game before checking WebView compatibility');
for (const name of files) {
  const content = readFileSync(join(root, name), 'utf8');
  for (const [issue, pattern] of checks) {
    const match = pattern.exec(content);
    if (match) throw Error(`${name} at ${match.index} — ${issue} (${match[0]})`);
  }
}
console.log(`[check_webview_compat] PASS (${files.length} files, 0 incompatible tokens, 0 enabled mock rewards)`);
