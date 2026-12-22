// 编译便携版 exe：node tools/build_exe.js   （需要 Windows 自带的 .NET Framework 4.x csc）
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), d = path.join(root, 'desktop');
require('./build.js');
// build.js 直接输出到 desktop/lib/index.html（仅作为 exe 的内嵌资源，不单独发布）
const csc = path.join(process.env.WINDIR || 'C:\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const L = (f) => path.join(d, 'lib', f);
const out = path.join(root, 'PracticeRoom.exe');
const args = ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
  '/out:' + out, '/win32icon:' + path.join(d, 'icon.ico'),
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
  '/r:' + L('Microsoft.Web.WebView2.Core.dll'), '/r:' + L('Microsoft.Web.WebView2.WinForms.dll'),
  ...['Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll', 'index.html'].map((f) => `/resource:${L(f)},${f}`),
  path.join(d, 'PracticeRoom.cs')];
try { execFileSync(csc, args, { stdio: 'inherit' }); } catch (e) { console.error('编译失败'); process.exit(1); }
console.log('exe ok', (fs.statSync(out).size / 1024 | 0) + 'KB');
