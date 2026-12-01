import { readFile, writeFile } from 'node:fs/promises';
const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error('Supply a numeric major.minor.patch version');
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const previous = pkg.version;
for (const file of ['package.json', 'package-lock.json', 'manifest.json']) {
  const data = JSON.parse(await readFile(file, 'utf8'));
  data.version = version;
  if (data.packages?.['']) data.packages[''].version = version;
  await writeFile(file, JSON.stringify(data, null, 2) + '\n');
}
await writeFile('README.md', (await readFile('README.md', 'utf8')).replaceAll(`v${previous}`, `v${version}`));
console.log(`Version ${previous} → ${version}`);
