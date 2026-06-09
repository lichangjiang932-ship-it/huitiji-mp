const assert = require('assert');
const path = require('path');

let pageDef;
const timers = [];
const relaunches = [];

const originalSetTimeout = global.setTimeout;
const originalClearTimeout = global.clearTimeout;

global.Page = def => { pageDef = def; };
global.wx = {
  getStorageSync(key) {
    return key === 'onboardingDone' ? 1 : null;
  },
  reLaunch(opt) {
    relaunches.push(opt && opt.url);
  }
};
global.setTimeout = (fn, ms) => {
  const id = timers.length + 1;
  timers.push({ id, fn, ms, cleared: false });
  return id;
};
global.clearTimeout = (id) => {
  const timer = timers.find(item => item.id === id);
  if (timer) timer.cleared = true;
};

try {
  const modPath = path.resolve(__dirname, '../miniprogram/pages/splash/splash.js');
  delete require.cache[modPath];
  require(modPath);

  assert.ok(pageDef && typeof pageDef.onLoad === 'function',
    'splash page should register onLoad');

  pageDef.onLoad();
  assert.strictEqual(timers.length, 1,
    'splash onLoad should schedule exactly one delayed route');

  assert.ok(typeof pageDef.onUnload === 'function',
    'splash should clear delayed route when page unloads');

  pageDef.onUnload();
  if (!timers[0].cleared) timers[0].fn();

  assert.strictEqual(relaunches.length, 0,
    'stale splash timer must not reLaunch after the page has unloaded');
  assert.ok(timers[0].cleared,
    'splash route timer should be cleared on unload');
} finally {
  global.setTimeout = originalSetTimeout;
  global.clearTimeout = originalClearTimeout;
}

console.log('splash route timer ok');
