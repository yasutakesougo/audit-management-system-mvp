import { appendFileSync, readFileSync } from 'node:fs';

const [summaryPath] = process.argv.slice(2);
let summary = 'Warning count unavailable (the test or warning guard did not produce a valid report).';
try {
  const { totalWarnings } = JSON.parse(readFileSync(summaryPath, 'utf8'));
  if (Number.isSafeInteger(totalWarnings) && totalWarnings >= 0)
    summary = `Warnings detected: ${totalWarnings}.`;
} catch {
  // The test may already have failed. Never publish report content or read errors.
}
appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### React act warning check\n\n${summary}\n`);
