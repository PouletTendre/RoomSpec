import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD_SCRIPT = path.join(ROOT_DIR, 'scripts', 'build.mjs');
const OUTPUT_HTML = path.join(ROOT_DIR, 'roomspec.html');

test('scripts/build.mjs generates standalone roomspec.html with inline CSS, valid IIFE JS, no residual import/export, and no external network URLs', () => {
  execFileSync(process.execPath, [BUILD_SCRIPT], { cwd: ROOT_DIR, stdio: 'pipe' });

  assert.ok(fs.existsSync(OUTPUT_HTML), 'roomspec.html doit être généré à la racine');
  const html = fs.readFileSync(OUTPUT_HTML, 'utf8');

  assert.match(html, /<!DOCTYPE html>/i);
  assert.match(html, /<html\b[^>]*lang="fr"/i);
  assert.match(html, /<style\b[^>]*>[\s\S]*?<\/style>/i);
  assert.match(html, /<script\b[^>]*>[\s\S]*?<\/script>/i);
  assert.match(html, /id="roomspec-app"/);

  // Extract inline script body
  const scriptMatches = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal(scriptMatches.length, 1, 'Un unique bloc <script> inline est attendu');
  assert.doesNotMatch(scriptMatches[0][1], /\bsrc\s*=/i, 'Aucun script externe autorisé');

  const jsCode = scriptMatches[0][2].trim();
  assert.match(jsCode, /^\(function\s*\(\)\s*\{/);
  assert.match(jsCode, /'use strict';/);
  assert.match(jsCode, /\}\)\(\);$/);

  // No residual import/export statements at statement boundaries
  assert.doesNotMatch(jsCode, /(?:^|\n)[ \t]*import\b/);
  assert.doesNotMatch(jsCode, /(?:^|\n)[ \t]*export\b/);

  // Must parse cleanly as valid JavaScript
  assert.doesNotThrow(() => new Function(jsCode), 'Le JS assemblé doit être syntaxiquement valide');

  // Inline SVG data-URI favicon prevents 404 console errors without external requests
  assert.match(html, /<link\b[^>]*rel=["']icon["'][^>]*href=["']data:image\/svg\+xml,/i);

  // No external CDN/network URLs (only standard SVG XML namespace allowed)
  assert.doesNotMatch(html, /<link\b[^>]*rel\s*=\s*["']stylesheet["']/i);
  assert.doesNotMatch(html, /@import\s+url\(/i);
  const urls = html.match(/https?:\/\/[^\s"'<>`)]+/gi) || [];
  for (const url of urls) {
    assert.ok(
      url === 'http://www.w3.org/2000/svg' || url === 'http://www.w3.org/1999/xlink',
      `URL externe non autorisée détectée dans roomspec.html : ${url}`
    );
  }
});

test('scripts/build.mjs is deterministic and preserves string literals with $ replacements or export words', async () => {
  const { buildRoomSpec } = await import('../scripts/build.mjs');

  const first = buildRoomSpec({ write: false });
  const second = buildRoomSpec({ write: false });
  assert.equal(first.html, second.html);
  assert.equal(first.js, second.js);

  // Verify existing modules appear in exact topological order
  const expectedOrder = ['src/geometry.js', 'src/parser.js', 'src/presets.js', 'src/storage.js', 'src/svg.js'];
  for (const mod of expectedOrder) {
    assert.ok(first.includedModules.includes(mod), `Module manquant dans le build : ${mod}`);
  }
  let prevPos = -1;
  for (const mod of first.includedModules) {
    const pos = first.js.indexOf(`// === ${mod} ===`);
    assert.ok(pos > prevPos, `Ordre topologique invalide autour de ${mod}`);
    prevPos = pos;
  }
});

test('scripts/build.mjs includes validator.js and prompt.js when present, strips multi-line imports, and rejects top-level collisions', async () => {
  const os = await import('node:os');
  const { buildRoomSpec } = await import('../scripts/build.mjs');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'roomspec-build-test-'));
  try {
    const tmpSrc = path.join(tmpRoot, 'src');
    fs.mkdirSync(tmpSrc, { recursive: true });
    fs.writeFileSync(
      path.join(tmpSrc, 'template.html'),
      '<!DOCTYPE html><html lang="fr"><head><style>/* __ROOMSPEC_STYLES__ */</style></head><body><div id="roomspec-app"></div><script>/* __ROOMSPEC_SCRIPT__ */</script></body></html>'
    );
    fs.writeFileSync(path.join(tmpSrc, 'styles.css'), 'body { color: #1E293B; }');

    fs.writeFileSync(
      path.join(tmpSrc, 'geometry.js'),
      'export function geoA() { return "export $1 $$ untouched"; }\n'
    );
    fs.writeFileSync(
      path.join(tmpSrc, 'validator.js'),
      [
        'import {',
        '  geoA,',
        "} from './geometry.js';",
        'export function valB() { return geoA(); }',
      ].join('\n')
    );
    fs.writeFileSync(
      path.join(tmpSrc, 'prompt.js'),
      'import { valB } from "./validator.js";\nexport function prmC() { return valB(); }\n'
    );
    fs.writeFileSync(
      path.join(tmpSrc, 'app.js'),
      'import { prmC } from "./prompt.js";\nexport function initApp() { return prmC(); }\n'
    );

    const out = buildRoomSpec({ rootDir: tmpRoot, outFile: path.join(tmpRoot, 'roomspec.html') });
    assert.deepEqual(out.includedModules, [
      'src/geometry.js',
      'src/validator.js',
      'src/prompt.js',
      'src/app.js',
    ]);
    assert.match(out.js, /"export \$1 \$\$ untouched"/);
    assert.doesNotMatch(out.js, /(?:^|\n)[ \t]*(?:import|export)\b/);
    assert.doesNotThrow(() => new Function(out.js));

    // Verify top-level function collision across modules is rejected
    fs.writeFileSync(
      path.join(tmpSrc, 'presets.js'),
      'function geoA() { return "collision"; }\n'
    );
    assert.throws(
      () => buildRoomSpec({ rootDir: tmpRoot, write: false }),
      /collision|geoA|déjà déclaré/i
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

