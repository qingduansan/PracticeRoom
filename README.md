# Practice Room 练习室

一个离线的乐器练习工具，Windows（exe）和安卓（apk）共用同一份网页代码。

**下载：** 见 [Releases](../../releases)。Windows 下载 `PracticeRoom.exe`（需要系统自带的 WebView2，Win10/11 一般已有）；安卓下载 `PracticeRoom.apk`。

## 功能

- 🎼 视奏训练：随机生成乐谱，可调乐器、调号、拍号、难度
- 🥁 节奏训练
- 🎷 即兴训练：和弦进行伴奏（鼓 / 贝斯 / 键盘），可导入 iReal Pro 歌单链接
- 🎹 演奏：MusicXML / ABC 曲谱，内置 Nottingham 传统曲集
- 🎧 录音练习（跟唱 / 扒带）：A/B 循环、变速不变调、乐句分段、跟唱模式（听一遍 → 静音一遍）、移调；扒带用法另有频段过滤、和弦标注、A–B 音高分析与参考音
- 🎤 音高编辑：单声部录音的音高检测与修正，导出 WAV / MIDI
- 📊 练习统计

所有音频与数据只保存在本机，不会上传。

## 构建

需要 Node.js。

```bash
node tools/build.js       # 生成 desktop/lib/index.html（单文件网页）
node tools/build_exe.js   # Windows exe（用系统自带的 .NET Framework csc）
node tools/build_apk.js   # 安卓 apk（需要 JDK 17、Android build-tools 与 android.jar，路径见脚本开头）
```

apk 签名证书（`*.keystore`）不在仓库中；首次构建时会自动生成一个新的。

## 许可证

本项目以 [GPL-3.0](LICENSE) 发布（内置的 Nottingham 曲集整理版为 GPL-3.0）。

## 第三方素材

- 乐谱渲染：[VexFlow](https://github.com/0xfe/vexflow) 4.2.5，Copyright (c) 2010 Mohit Muthanna Cheppudira（MIT）
- 音乐符号字体：[Bravura](https://github.com/steinbergmedia/bravura)，Steinberg Media Technologies（SIL Open Font License 1.1），随 VexFlow 打包
- 键盘 / 贝斯采样：FluidR3_GM SoundFont（Frank Wen 等），经 [gleitz/midi-js-soundfonts](https://github.com/gleitz/midi-js-soundfonts) 预渲染（CC BY 3.0）
- 鼓与打击乐采样：[Versilian Community Sample Library](https://github.com/sgossner/VCSL)（CC0 1.0）
- 内置曲集：Nottingham Music Database（Eric Foxley 等整理的传统曲），整理版来自 [jukedeck/nottingham-dataset](https://github.com/jukedeck/nottingham-dataset)（GPL-3.0）
- WebView2 运行库：Microsoft（WebView2 SDK 允许随应用再分发的 DLL，随 exe 分发）
