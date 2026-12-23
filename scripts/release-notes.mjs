// Prints the section of CHANGELOG.md for one version: the notes of its release. Used by .github/workflows/release.yml.
import { readFileSync } from 'node:fs';

const version = process.argv[2];
const log = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const start = version ? log.indexOf(`\n## [${version}]`) : -1;
if (start < 0) { console.error(`CHANGELOG.md has no section "## [${version}]".`); process.exit(1); }
const body = log.slice(log.indexOf('\n', start + 1) + 1);
// Up to the next version, or to the link definitions at the end.
const end = body.search(/^(## \[|\[[^\]\n]+\]: )/m);
console.log((end < 0 ? body : body.slice(0, end)).trim());
