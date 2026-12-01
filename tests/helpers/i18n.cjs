const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '../..');

/** Loads the real `i18n` module (pure TypeScript) with a fresh language state. */
function loadI18n() {
  const cache = new Map();
  function load(absolute) {
    if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} };
    cache.set(absolute, module);
    const source = ts.transpileModule(fs.readFileSync(absolute, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const localRequire = (id) => {
      const base = path.resolve(path.dirname(absolute), id);
      const resolved = [base + '.ts', path.join(base, 'index.ts')].find((file) => fs.existsSync(file));
      if (!id.startsWith('.') || !resolved) throw new Error(`Unexpected i18n dependency: ${id}`);
      return load(resolved);
    };
    new Function('require', 'module', 'exports', source)(localRequire, module, module.exports);
    return module.exports;
  }
  return load(path.join(root, 'i18n/index.ts'));
}

module.exports = { loadI18n };
