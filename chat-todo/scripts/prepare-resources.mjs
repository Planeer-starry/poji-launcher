// Verifies that the pinned, prebuilt resources are staged before packaging.
// The heavy runtimes are intentionally not fetched at install time; the model is
// downloaded by the app on first run. See README.md for how this directory was produced.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = path.resolve(import.meta.dirname, '..');
const required = [
  'resources/astrbot/launch_backend.py',
  'resources/astrbot/python/python.exe',
  'resources/astrbot/app/main.py',
  'resources/astrbot/runtime-manifest.json',
  'resources/llama/llama-server.exe',
  'resources/plugins/chat_todo_ingress/main.py',
  'resources/plugins/chat_todo_ingress/metadata.yaml',
  'resources/wecom-sdk/wecom_pull.py',
  'resources/wecom-sdk/WeWorkFinanceSdk.dll',
  'resources/icons/icon.ico',
  'resources/icons/icon.png',
  'resources/manifest.json',
];
let bad = 0;
for (const rel of required) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) { console.error(`MISSING ${rel}`); bad += 1; }
}
if (bad) process.exit(1);
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'resources/astrbot/runtime-manifest.json'), 'utf8'));
if (manifest.coreVersion !== '4.30.5' || manifest.desktopVersion !== '4.30.5') {
  console.error(`Unexpected AstrBot runtime version: ${manifest.coreVersion}/${manifest.desktopVersion}`);
  process.exit(1);
}
const meta = JSON.parse(fs.readFileSync(path.join(root, 'resources/manifest.json'), 'utf8'));
const shaFile = (rel) => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, rel))).digest('hex');
console.log(JSON.stringify({
  ok: true,
  astrbot: `${manifest.coreVersion} (${manifest.sourceCommit})`,
  python: manifest.python,
  llama: meta.llamaCpp.release,
  model: `${meta.model.repo}@${meta.model.revision.slice(0, 12)} ${meta.model.file}`,
  modelBundled: false,
  wecomDllSha256: shaFile('resources/wecom-sdk/WeWorkFinanceSdk.dll'),
  iconSha256: shaFile('resources/icons/icon.ico'),
}, null, 2));
