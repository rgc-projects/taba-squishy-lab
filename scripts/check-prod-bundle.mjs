import fs from 'node:fs';
import path from 'node:path';

const distDir = path.resolve(process.cwd(), 'dist');
if (!fs.existsSync(distDir)) {
  console.error('FAIL: dist/ directory not found. Run npm run build first.');
  process.exit(1);
}

const forbiddenTokens = ['DevVfxLab', 'mountDevVfxLab', 'src/dev/', 'uStressHeatmap', 'setDebugFlags',
  'AudioLabTab', 'ShellLabTab', 'PhysicsSandboxTab', 'LabControls', 'debugAdvancePlate',
  'F9 Lab', 'lab-chip', 'lab-panel', '+500 币', '解锁全部'];
const maxTotalBytes = 3.5 * 1024 * 1024; // 3.5 MB budget (well under 5 MB H5/minigame target)

let totalBytes = 0;
const violations = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    const stat = fs.statSync(full);
    totalBytes += stat.size;
    if (/\.(js|mjs|html|css)$/i.test(entry.name)) {
      const text = fs.readFileSync(full, 'utf8');
      for (const token of forbiddenTokens) {
        if (text.includes(token)) {
          violations.push(`${path.relative(distDir, full)} contains forbidden dev token "${token}"`);
        }
      }
    }
  }
}

walk(distDir);

const totalKb = (totalBytes / 1024).toFixed(1);
console.log(`[check-prod-bundle] Total dist size: ${totalKb} KB`);

if (violations.length > 0) {
  console.error('FAIL: Dev residue detected in production bundle:');
  for (const v of violations) console.error('  -', v);
  process.exit(1);
}

if (totalBytes > maxTotalBytes) {
  console.error(`FAIL: dist/ exceeds budget (${totalKb} KB > ${(maxTotalBytes / 1024).toFixed(0)} KB)`);
  process.exit(1);
}

console.log('[check-prod-bundle] PASS: 0 Dev residue, bundle size within budget.');
