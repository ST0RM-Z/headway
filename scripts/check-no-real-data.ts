/**
 * Safety gate: real transit data must never be committed (or deployed) until a licence or permission
 * is recorded. Fails when anything other than the placeholder is tracked under public/data/.
 */
import { execFileSync } from 'node:child_process';

const tracked = execFileSync('git', ['ls-files', 'public/data'], { encoding: 'utf8' })
  .split('\n')
  .map((l) => l.trim())
  .filter(Boolean)
  .filter((f) => f !== 'public/data/.gitkeep');

if (tracked.length > 0) {
  console.error('Real transit data is tracked in git, which is not allowed until its licence is recorded:');
  for (const f of tracked) console.error(`  ${f}`);
  process.exit(1);
}
console.log('check:data ok (no real transit data is committed)');
