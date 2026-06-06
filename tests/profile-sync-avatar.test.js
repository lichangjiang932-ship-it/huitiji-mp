// Regression: profile fields sync consistently and replaced avatars are cleaned up.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const syncPath = path.join(root, 'miniprogram/utils/profile-sync.js');
assert.ok(fs.existsSync(syncPath), 'profile-sync helper should exist');

const storage = {};
global.wx = {
  getStorageSync: (key) => storage[key],
  setStorageSync: (key, value) => { storage[key] = value; },
  removeStorageSync: (key) => { delete storage[key]; },
};
global.getApp = () => ({ globalData: { privacyAgreed: true, cloudReady: true, openid: 'oTEST' } });

delete require.cache[require.resolve('../miniprogram/utils/profile-sync.js')];
const ProfileSync = require('../miniprogram/utils/profile-sync.js');

const patch = ProfileSync.buildPatch({
  avatar: '',
  nickname: '',
  region: '北京',
  gender: '',
  studentGrade: '',
  vip: true,
});
assert.deepStrictEqual(patch, {
  avatar: '',
  studentGrade: '',
  nickname: '',
  region: '北京',
  gender: '',
}, 'profile patch should preserve clearable strings and exclude sensitive fields');

ProfileSync.queuePendingPatch({ nickname: '新昵称', region: '' });
ProfileSync.queuePendingPatch({ nickname: '', gender: '保密' });
assert.deepStrictEqual(ProfileSync.getPendingPatch(), {
  nickname: '',
  region: '',
  gender: '保密',
}, 'pending profile patches should merge without dropping empty strings');

const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const profilePage = read('miniprogram/pages/profile/profile.js');
const profileEditPage = read('miniprogram/packageMore/profile-edit/profile-edit.js');
const app = read('miniprogram/app.js');
const setProfile = read('cloudfunctions/setProfile/index.js');

assert.ok(/profile-sync/.test(profilePage), 'first login should use profile-sync');
assert.ok(/profile-sync/.test(profileEditPage), 'profile edit should use profile-sync');
assert.ok(/avatarUploading/.test(profileEditPage) && /if \(this\.data\.avatarUploading\)/.test(profileEditPage),
  'profile edit should not save a temporary avatar while upload is in flight');
assert.ok(/flushPendingPatch/.test(app), 'session initialization should flush pending profile changes');
assert.ok(/hasOwnProperty\.call\(cu,\s*k\)/.test(app),
  'cloud profile merge should distinguish missing fields from empty strings');
assert.ok(/deleteFile/.test(setProfile), 'setProfile should delete a replaced owned avatar');
assert.ok(/typeof event\[k\] === 'string'/.test(setProfile),
  'setProfile should accept clearable string fields');
assert.ok(/event\.avatar === ''/.test(setProfile),
  'setProfile should allow clearing an avatar');

console.log('profile sync avatar ok');
