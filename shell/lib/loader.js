const fs = require('fs');
const path = require('path');

function extractModules(file) {
  const code = fs.readFileSync(file, 'utf8');
  const modules = new Map();
  let pos = 0;
  while (true) {
    const start = code.indexOf('define("', pos);
    if (start === -1) break;
    const nameEnd = code.indexOf('",function(', start);
    if (nameEnd === -1) throw new Error('bad module header at ' + start);
    const name = code.slice(start + 8, nameEnd);
    const fnStart = code.indexOf('function(', start);
    const end = code.indexOf('},{isPage:', fnStart);
    if (end === -1) throw new Error('bad module end for ' + name);
    modules.set(name, code.slice(fnStart, end + 1));
    pos = end + 1;
  }
  return modules;
}

class Loader {
  constructor(file) {
    this.modules = extractModules(file);
    this.cache = new Map();
    this.fns = new Map();
    this.failures = [];
  }

  resolve(id, parent) {
    let target = id;
    if (!target.startsWith('@babel/runtime/')) {
      if (target.startsWith('.')) {
        target = path.posix.join(path.posix.dirname(parent), target);
      }
      target = path.posix.normalize(target);
    }
    const candidates = [target, target + '.js'];
    for (const c of candidates) if (this.modules.has(c)) return c;
    const base = path.posix.basename(target) + (target.endsWith('.js') ? '' : '.js');
    if (this.modules.has(base)) return base;
    return null;
  }

  fn(id) {
    if (!this.fns.has(id)) {
      this.fns.set(id, new Function('return (' + this.modules.get(id) + ')')());
    }
    return this.fns.get(id);
  }

  require(id, parent) {
    const resolved = this.resolve(id, parent || '');
    if (!resolved) throw new Error('module not found: ' + id + ' (from ' + parent + ')');
    if (this.cache.has(resolved)) return this.cache.get(resolved).exports;
    const mod = { exports: {}, id: resolved };
    this.cache.set(resolved, mod);
    const self = this;
    const req = function (name) { return self.require(name, resolved); };
    const globals = require('./globals');
    if (!global.__wxModuleStack) global.__wxModuleStack = [];
    global.__wxModuleStack.push(resolved);
    try {
      self.fn(resolved)(
        req, mod, mod.exports,
        globals.window, globals.document, {}, globals, {},
        globals, {}, {}, {}, {}, {}, {}, {},
        {}, {}, {}, {}, {}, global.wx, global.Reporter, {}, {}
      );
    } catch (e) {
      this.cache.delete(resolved);
      throw new Error('evaluate ' + resolved + ': ' + (e && e.stack || e));
    } finally {
      global.__wxModuleStack.pop();
    }
    return mod.exports;
  }
}

module.exports = { extractModules, Loader };
