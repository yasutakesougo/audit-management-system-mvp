import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('DEEP_DIAGNOSTIC_PATH_REQUIRED');
let data;
try {
  data = JSON.parse(await readFile(join(input, 'bootstrap-diagnostics.json'), 'utf8'));
} catch {
  data = { error: true };
}
const capped = (x) => Array.isArray(x) ? x.slice(0, 1000) : [];
const diagnostic = {
  error: data.error ? { name: 'capture-failed' } : null,
  pageErrors: capped(data.pageErrors).map(() => ({ name: 'redacted' })),
  requestFailures: capped(data.requestFailures).map((failure) =>
    typeof failure?.url === 'string' && failure.url.startsWith('https://example.sharepoint.com/') &&
      failure.errorText === 'net::ERR_NAME_NOT_RESOLVED'
      ? { url: 'https://example.sharepoint.com/redacted', errorText: 'net::ERR_NAME_NOT_RESOLVED' }
      : { url: 'redacted', errorText: 'redacted' }),
};
await mkdir(output, { recursive: true });
await writeFile(join(output, 'bootstrap-diagnostics.json'), JSON.stringify(diagnostic) + '\n');
