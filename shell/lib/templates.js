const fs = require('fs');
const vm = require('vm');

const cache = new Map();

function loadTemplates(file) {
  if (cache.has(file)) return cache.get(file);
  if (typeof global.window === 'undefined') global.window = global;
  global.__vd_version_info__ = { noCss: true };
  global.__webview_engine_version__ = 0.02;
  global.__rpxRecalculatingFuncs__ = global.__rpxRecalculatingFuncs__ || [];
  vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: file });
  const code = global.__wxAppCode__ || {};
  const bundle = {
    code,
    wxml(route) { return code[route + '.wxml']; },
    json(route) { return code[route + '.json']; },
  };
  cache.set(file, bundle);
  return bundle;
}

module.exports = { loadTemplates };
