const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const consoleHtml = read('dashboard/saas.html');
const adminHtml = read('dashboard/admin.html');
const shellJs = read('public/saas/saas.js');
const shellCss = read('public/saas/saas.css');
const adminJs = read('public/saas/views-admin.js');
const hubRouter = read('api/hub/router.js');

for (const [name, html] of [['console', consoleHtml], ['admin', adminHtml]]) {
  assert.match(html, /id="loginTotp"[^>]+autocomplete="one-time-code"/, `${name} login must expose the TOTP challenge`);
  assert.match(html, /id="loginUser"[^>]+name="login"[^>]+autocomplete="username"/, `${name} login identifier needs form metadata`);
  assert.match(html, /id="loginPass"[^>]+name="password"[^>]+autocomplete="current-password"/, `${name} password needs form metadata`);
  assert.doesNotMatch(html, /id="settingsBtn"/, `${name} must not duplicate the account menu behind a settings button`);
}

assert.match(shellJs, /code === 'TOTP_REQUIRED' \|\| code === 'TOTP_INVALID'/, 'login UI must handle the API TOTP challenge');
assert.doesNotMatch(shellJs, /id: 'settings', label: 'Settings'/, 'Settings must not be duplicated in sidebar and account menu');
assert.doesNotMatch(shellCss, /transition:\s*all\b/, 'UI transitions must name the properties they animate');
assert.doesNotMatch(adminJs, /<label style="display:flex[^`]+<label class="switch"/, 'member switch markup must not nest labels');
assert.match(
  hubRouter,
  /row\.role === 'super_admin' && req\.hubUser\.role !== 'super_admin'/,
  'regular admins must not be allowed to edit super-admin accounts',
);

console.log('SaaS login/user UI checks passed');
