// 打包安卓 APK：node tools/build_apk.js [--with-data <userdata.json>] [--with-perform <perform_books.json>] [--with-solo <solo 目录>]
// 工具链：G:\BangDream\.tools\（JDK 17、build-tools 34、android-34 android.jar），不依赖 Gradle
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), A = path.join(root, 'android');
const T = path.join(root, '..', '.tools');
const JDK = path.join(T, fs.readdirSync(T).find((d) => d.startsWith('jdk-17')));
const BT = path.join(T, 'android-14'), JAR = path.join(T, 'android-34', 'android.jar');
const OUT = path.join(A, 'build');
const run = (exe, args, opt) => execFileSync(exe, args, Object.assign({ stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { JAVA_HOME: JDK, PATH: path.join(JDK, 'bin') + ';' + process.env.PATH }) }, opt || {}));
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });
const di = process.argv.indexOf('--with-data'); const dataFile = di > 0 ? process.argv[di + 1] : null;

require('./build.js');
rm(OUT); fs.mkdirSync(OUT, { recursive: true });
// 1) assets
const www = path.join(OUT, 'assets', 'www'); fs.mkdirSync(www, { recursive: true });
fs.copyFileSync(path.join(root, 'desktop', 'lib', 'index.html'), path.join(www, 'index.html'));
if (dataFile) fs.copyFileSync(dataFile, path.join(www, 'userdata.json'));
const si = process.argv.indexOf('--with-solo'); if (si > 0) fs.cpSync(process.argv[si + 1], path.join(www, 'solo'), { recursive: true });
const pi = process.argv.indexOf('--with-perform'); if (pi > 0) fs.copyFileSync(process.argv[pi + 1], path.join(www, 'perform_books.json'));
// 2) 图标（复用桌面图标里的 256px PNG）
const ico = fs.readFileSync(path.join(root, 'desktop', 'icon.ico'));
const n = ico.readUInt16LE(4); let png = null;
for (let i = 0; i < n; i++) { const e = 6 + 16 * i; const w = ico[e] || 256, sz = ico.readUInt32LE(e + 8), off = ico.readUInt32LE(e + 12); if (w === 0 || w === 256) png = ico.subarray(off, off + sz); }
['mipmap-mdpi', 'mipmap-xxhdpi'].forEach((d) => fs.writeFileSync(path.join(A, 'res', d, 'ic_launcher.png'), png));
// 3) 资源编译与链接
const flat = path.join(OUT, 'res.zip');
run(path.join(BT, 'aapt2.exe'), ['compile', '--dir', path.join(A, 'res'), '-o', flat]);
const gen = path.join(OUT, 'gen'); fs.mkdirSync(gen);
const unsigned = path.join(OUT, 'app.unsigned.apk');
run(path.join(BT, 'aapt2.exe'), ['link', '-o', unsigned, '-I', JAR, '--manifest', path.join(A, 'AndroidManifest.xml'), '--java', gen, flat, '--auto-add-overlay', '--min-sdk-version', '24', '--target-sdk-version', '29', '--version-code', '1', '--version-name', '2.0']);
// 4) 编译 Java → dex
const cls = path.join(OUT, 'classes'); fs.mkdirSync(cls);
const srcs = [];
const walk = (d) => fs.readdirSync(d).forEach((f) => { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (f.endsWith('.java')) srcs.push(p); });
walk(path.join(A, 'src')); walk(gen);
run(path.join(JDK, 'bin', 'javac.exe'), ['-encoding', 'UTF-8', '--release', '11', '-classpath', JAR, '-d', cls, ...srcs]);
const classFiles = []; const walkc = (d) => fs.readdirSync(d).forEach((f) => { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walkc(p); else if (f.endsWith('.class')) classFiles.push(p); }); walkc(cls);
const dexDir = path.join(OUT, 'dex'); fs.mkdirSync(dexDir);
run('cmd.exe', ['/c', path.join(BT, 'd8.bat'), '--min-api', '24', '--lib', JAR, '--output', dexDir, ...classFiles]);
// 5) 把 classes.dex 加进 APK（用 Java 自带的 jar 工具追加，assets 保持不压缩以便快速读取）
run(path.join(JDK, 'bin', 'jar.exe'), ['uf', unsigned, '-C', dexDir, 'classes.dex']);
// assets：jar 工具在 Windows 上也写入正斜杠路径（aapt2 -A 在 Windows 会写成反斜杠，安卓读不到）
run(path.join(JDK, 'bin', 'jar.exe'), ['uf0', unsigned, '-C', OUT, 'assets']);
// 6) 对齐与签名（自签名证书，首次生成后复用，保证以后能覆盖安装）
const aligned = path.join(OUT, 'app.aligned.apk');
run(path.join(BT, 'zipalign.exe'), ['-f', '-p', '4', unsigned, aligned]);
const ks = path.join(A, 'practiceroom.keystore');
if (!fs.existsSync(ks)) run(path.join(JDK, 'bin', 'keytool.exe'), ['-genkeypair', '-keystore', ks, '-storepass', 'practiceroom', '-keypass', 'practiceroom', '-alias', 'pr', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '36500', '-dname', 'CN=Practice Room']);
const apk = path.join(root, dataFile ? 'PracticeRoom_含我的数据.apk' : 'PracticeRoom.apk');
run('cmd.exe', ['/c', path.join(BT, 'apksigner.bat'), 'sign', '--ks', ks, '--ks-pass', 'pass:practiceroom', '--key-pass', 'pass:practiceroom', '--ks-key-alias', 'pr', '--out', apk, aligned]);
const v = run('cmd.exe', ['/c', path.join(BT, 'apksigner.bat'), 'verify', '--print-certs', apk]).toString();
console.log('apk ok', path.basename(apk), (fs.statSync(apk).size / 1024 / 1024).toFixed(1) + 'MB', v.split('\n')[0]);
