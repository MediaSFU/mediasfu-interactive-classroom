import { readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/^\/(?:([A-Za-z]:))/, '$1');
const ignored = new Set(['.git', 'node_modules', 'dist', 'coverage', '.codex-notes']);
const text = new Set(['.js', '.jsx', '.mjs', '.json', '.md', '.css', '.html', '.example']);
const findings = [];
const forbidden = [
  /\b[a-f0-9]{64}\b/i,
  /staging\.mediasfu\.com/i,
  /[A-Z]:[\\/]+Users[\\/]+(?:addo1|Admin)/i,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/,
];

function visit(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (ignored.has(entry.name) || entry.name === '.env') continue;
    const file = join(directory, entry.name);
    if (entry.isDirectory()) visit(file);
    else if (entry.isFile() && (text.has(extname(entry.name)) || entry.name.endsWith('.env.example'))) {
      const value = readFileSync(file, 'utf8');
      if (forbidden.some((pattern) => pattern.test(value))) findings.push(relative(root, file));
    }
  }
}

visit(root);
if (findings.length) {
  console.error(`Public-safety check failed: ${findings.join(', ')}`);
  process.exit(1);
}
console.log('Public-safety check passed.');
