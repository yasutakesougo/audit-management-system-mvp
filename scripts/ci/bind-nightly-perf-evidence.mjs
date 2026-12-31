import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const requireEvidence = (condition) => {
  if (!condition) throw new Error('INVALID_NIGHTLY_PERF_EVIDENCE');
};
// Runner identity is restored outside the intentionally scrubbed namespace.
// Only the already sanitized report is read; outcome and measurements are immutable.
export function bindNightlyPerfEvidence(evidence, env, checkoutSha) {
  const sha = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
  const id = (value) => typeof value === 'string' && /^[1-9][0-9]*$/.test(value);
  requireEvidence(evidence && typeof evidence === 'object' && !Array.isArray(evidence));
  requireEvidence(sha(env.PERF_CANDIDATE_SHA) && checkoutSha === env.PERF_CANDIDATE_SHA && evidence.candidateSha === checkoutSha);
  const metadata = { runId: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT, job: env.GITHUB_JOB, workflowSha: env.GITHUB_WORKFLOW_SHA };
  requireEvidence(id(metadata.runId) && id(metadata.attempt) && metadata.job === 'perf-health' && sha(metadata.workflowSha));
  for (const [key, value] of Object.entries(metadata)) requireEvidence(evidence[key] === null || evidence[key] === value);
  requireEvidence((env.ISOLATED_PERF_OUTCOME === 'success' && evidence.status === 'pass') || (env.ISOLATED_PERF_OUTCOME === 'failure' && evidence.status === 'stop'));
  return { ...evidence, ...metadata };
}
function main() {
  const path = process.env.PERF_EVIDENCE;
  requireEvidence(typeof path === 'string' && path.startsWith('/') && fs.lstatSync(path).isFile());
  const checkoutSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const bound = bindNightlyPerfEvidence(JSON.parse(fs.readFileSync(path, 'utf8')), process.env, checkoutSha);
  const tmp = path + '.bound';
  fs.writeFileSync(tmp, JSON.stringify(bound, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  try { fs.renameSync(tmp, path); } finally { fs.rmSync(tmp, { force: true }); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch { console.error('INVALID_NIGHTLY_PERF_EVIDENCE'); process.exitCode = 1; }
}
