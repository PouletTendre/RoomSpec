import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MODULE_ORDER = [
  'geometry',
  'validator',
  'parser',
  'prompt',
  'presets',
  'storage',
  'svg',
  'app',
];

const _BUILD_IMPORT_RE =
  /^[ \t]*import\s+(?:(?:\*\s+as\s+[A-Za-z_$][\w$]*|[A-Za-z_$][\w$]*|\{[^}]*\})(?:\s*,\s*(?:\*\s+as\s+[A-Za-z_$][\w$]*|\{[^}]*\}))?\s+from\s+)?['"]\.\/[^'"]+['"]\s*;?[ \t]*(?:\r?\n|$)/gm;

const _BUILD_EXPORT_RE =
  /^[ \t]*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm;

const _BUILD_REGEX_PREFIX_KW = new Set([
  'return', 'throw', 'case', 'typeof', 'void', 'delete', 'in', 'instanceof', 'new', 'else', 'do', 'yield', 'await',
]);

export function stripModuleSyntax(source) {
  return source
    .replace(/^\uFEFF/, '')
    .replace(_BUILD_IMPORT_RE, '')
    .replace(_BUILD_EXPORT_RE, '');
}

function _buildExtractTopLevelNames(code) {
  const names = [];
  let i = 0;
  let depth = 0;
  const tplStack = [];
  let mode = 'code'; // 'code' | 'sq' | 'dq' | 'tpl' | 'lineComment' | 'blockComment' | 'regex'
  let inRegexClass = false;
  let canStartRegex = true;

  const isIdentStart = (ch) => /[A-Za-z_$]/.test(ch);
  const isIdentChar = (ch) => /[A-Za-z0-9_$]/.test(ch);

  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];

    if (mode === 'lineComment') {
      if (ch === '\n') mode = 'code';
      i += 1;
      continue;
    }
    if (mode === 'blockComment') {
      if (ch === '*' && next === '/') {
        mode = 'code';
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }
    if (mode === 'sq' || mode === 'dq') {
      const quote = mode === 'sq' ? "'" : '"';
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) {
        mode = 'code';
        canStartRegex = false;
      }
      i += 1;
      continue;
    }
    if (mode === 'regex') {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '[') {
        inRegexClass = true;
      } else if (ch === ']') {
        inRegexClass = false;
      } else if (ch === '/' && !inRegexClass) {
        mode = 'code';
        canStartRegex = false;
      }
      i += 1;
      continue;
    }
    if (mode === 'tpl') {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '$' && next === '{') {
        tplStack.push(depth);
        depth += 1;
        mode = 'code';
        canStartRegex = true;
        i += 2;
        continue;
      }
      if (ch === '`') {
        mode = 'code';
        canStartRegex = false;
      }
      i += 1;
      continue;
    }

    // mode === 'code'
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      mode = 'lineComment';
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      mode = 'blockComment';
      i += 2;
      continue;
    }
    if (ch === "'") {
      mode = 'sq';
      i += 1;
      continue;
    }
    if (ch === '"') {
      mode = 'dq';
      i += 1;
      continue;
    }
    if (ch === '`') {
      mode = 'tpl';
      i += 1;
      continue;
    }
    if (ch === '/' && canStartRegex) {
      mode = 'regex';
      inRegexClass = false;
      i += 1;
      continue;
    }
    if (ch === '{') {
      depth += 1;
      canStartRegex = true;
      i += 1;
      continue;
    }
    if (ch === '}') {
      if (depth > 0) depth -= 1;
      if (tplStack.length > 0 && tplStack[tplStack.length - 1] === depth) {
        tplStack.pop();
        mode = 'tpl';
      } else {
        canStartRegex = false;
      }
      i += 1;
      continue;
    }

    if (isIdentStart(ch)) {
      let end = i + 1;
      while (end < code.length && isIdentChar(code[end])) end += 1;
      const word = code.slice(i, end);

      if (depth === 0) {
        let restIdx = end;
        while (restIdx < code.length && /\s/.test(code[restIdx])) restIdx += 1;

        if (word === 'async' && code.slice(restIdx).startsWith('function') && !isIdentChar(code[restIdx + 8] || '')) {
          restIdx += 8;
          while (restIdx < code.length && /\s/.test(code[restIdx])) restIdx += 1;
          let fnEnd = restIdx;
          while (fnEnd < code.length && isIdentChar(code[fnEnd])) fnEnd += 1;
          const fnName = code.slice(restIdx, fnEnd);
          if (fnName) names.push(fnName);
        } else if (word === 'function' || word === 'class' || word === 'const' || word === 'let' || word === 'var') {
          if (code[restIdx] === '*') {
            restIdx += 1;
            while (restIdx < code.length && /\s/.test(code[restIdx])) restIdx += 1;
          }
          if (isIdentStart(code[restIdx] || '')) {
            let idEnd = restIdx + 1;
            while (idEnd < code.length && isIdentChar(code[idEnd])) idEnd += 1;
            names.push(code.slice(restIdx, idEnd));
          }
        }
      }

      canStartRegex = _BUILD_REGEX_PREFIX_KW.has(word);
      i = end;
      continue;
    }

    if (/[0-9]/.test(ch)) {
      let end = i + 1;
      while (end < code.length && /[0-9a-fA-FxXoObBn._]/.test(code[end])) end += 1;
      canStartRegex = false;
      i = end;
      continue;
    }

    if (ch === ')' || ch === ']') {
      canStartRegex = false;
    } else if ((ch === '+' && next === '+') || (ch === '-' && next === '-')) {
      canStartRegex = false;
      i += 2;
      continue;
    } else {
      canStartRegex = true;
    }
    i += 1;
  }

  return names;
}

export function buildRoomSpec(options = {}) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const rootDir = options.rootDir
    ? path.resolve(options.rootDir)
    : path.resolve(scriptDir, '..');
  const srcDir = path.join(rootDir, 'src');
  const templatePath = path.join(srcDir, 'template.html');
  const stylesPath = path.join(srcDir, 'styles.css');
  const outFile = options.outFile
    ? path.resolve(options.outFile)
    : path.join(rootDir, 'roomspec.html');

  const template = fs.readFileSync(templatePath, 'utf8');
  const styles = fs.readFileSync(stylesPath, 'utf8').trimEnd();

  const includedModules = [];
  const moduleChunks = [];
  const declaredSymbols = new Map();

  for (const modName of MODULE_ORDER) {
    const modPath = path.join(srcDir, `${modName}.js`);
    if (!fs.existsSync(modPath)) {
      continue;
    }
    const raw = fs.readFileSync(modPath, 'utf8');
    const stripped = stripModuleSyntax(raw).trim();
    if (!stripped) continue;

    // Validate each module chunk individually first for clearer error reporting.
    try {
      new Function(`'use strict';\n${stripped}`);
    } catch (err) {
      throw new SyntaxError(
        `Erreur de syntaxe après transformation du module src/${modName}.js : ${err.message}`
      );
    }

    const topLevelNames = _buildExtractTopLevelNames(stripped);
    for (const sym of topLevelNames) {
      if (declaredSymbols.has(sym)) {
        throw new Error(
          `Collision de symbole global "${sym}" entre src/${declaredSymbols.get(sym)}.js et src/${modName}.js.`
        );
      }
      declaredSymbols.set(sym, modName);
    }

    includedModules.push(`src/${modName}.js`);
    moduleChunks.push(`// === src/${modName}.js ===\n${stripped}`);
  }

  const iifeJs = [
    '(function () {',
    "'use strict';",
    '',
    moduleChunks.join('\n\n'),
    '})();',
  ].join('\n');

  if (/<\/script\b/i.test(iifeJs)) {
    throw new Error('Le bundle JS contient une séquence </script> non autorisée en script inline.');
  }

  try {
    new Function(iifeJs);
  } catch (err) {
    throw new SyntaxError(
      `Erreur de syntaxe dans le bundle JS assemblé : ${err.message}`
    );
  }

  if (!template.includes('/* __ROOMSPEC_STYLES__ */')) {
    throw new Error('Marqueur /* __ROOMSPEC_STYLES__ */ introuvable dans src/template.html.');
  }
  if (!template.includes('/* __ROOMSPEC_SCRIPT__ */')) {
    throw new Error('Marqueur /* __ROOMSPEC_SCRIPT__ */ introuvable dans src/template.html.');
  }

  const html = template
    .replace('/* __ROOMSPEC_STYLES__ */', () => styles)
    .replace('/* __ROOMSPEC_SCRIPT__ */', () => iifeJs);

  if (options.write !== false) {
    fs.writeFileSync(outFile, html, 'utf8');
  }

  return {
    outFile,
    html,
    js: iifeJs,
    includedModules,
  };
}

if (
  process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const result = buildRoomSpec();
  console.log(
    `Built ${path.relative(process.cwd(), result.outFile)} (${result.includedModules.length} modules: ${result.includedModules.join(', ')})`
  );
}
