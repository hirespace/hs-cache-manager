// HS-21900 (copied from js-logic, HS-21622): the publish workflow's version check.
//   node .github/scripts/publish-check.mjs <versions.json> <version>
// versions.json is `npm view <pkg> versions --json` (a single version comes back as a string, not an array).
// Exits 1 when <version> is not X.Y.Z or is already published. Otherwise prints `true` when <version> is above
// every published release (it takes the `latest` dist-tag and release), else `false` (a backport).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RELEASE = /^\d+\.\d+\.\d+$/;
const parts = (v) => v.split('.').map(Number);
const isAbove = (a, b) => {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

export const checkVersion = (versions, version) => {
  if (!RELEASE.test(version ?? '')) throw new Error(`Version '${version}' is not X.Y.Z`);
  const published = Array.isArray(versions) ? versions : [versions];
  if (published.includes(version)) throw new Error(`${version} is already published. Refusing.`);
  const releases = published.filter((v) => RELEASE.test(v));
  // An empty list means the registry read went wrong, not that this is the first release.
  if (releases.length === 0) throw new Error('No published release in the registry list');
  return releases.every((v) => isAbove(version, v));
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file, version] = process.argv.slice(2);
  try {
    console.log(String(checkVersion(JSON.parse(readFileSync(file, 'utf8')), version)));
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
