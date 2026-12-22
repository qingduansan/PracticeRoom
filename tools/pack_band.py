# 打包即兴伴奏用的采样（作为数据读取，不执行任何下载来的脚本）
#  - 键盘 / 贝斯：FluidR3_GM（gleitz/midi-js-soundfonts 预渲染 MP3），CC BY 3.0
#  - 鼓：VCSL，CC0
# 用法: python -I pack_band.py <fluid目录> <vcsl目录> <输出js>
import sys, os, re, json, wave, struct, base64, io, audioop

NOTE_RE = re.compile(r'"([A-G]b?)(-?\d)": "data:audio/mp3;base64,([A-Za-z0-9+/=]+)"')
PCS = {'C': 0, 'Db': 1, 'D': 2, 'Eb': 3, 'E': 4, 'F': 5, 'Gb': 6, 'G': 7, 'Ab': 8, 'A': 9, 'Bb': 10, 'B': 11}

# 乐器：(id, 名称, 文件, 最低 midi, 最高 midi, 每隔几个半音取一个样本)
INSTR = [
    ('piano', '大钢琴', 'acoustic_grand_piano-mp3.js', 38, 86, 1),
    ('epiano', '电钢琴（Rhodes 风格）', 'electric_piano_1-mp3.js', 38, 86, 1),
    ('organ', '风琴（Drawbar）', 'drawbar_organ-mp3.js', 38, 86, 1),
    ('upright', '低音提琴', 'acoustic_bass-mp3.js', 26, 55, 1),
    ('ebass', '电贝斯（指弹）', 'electric_bass_finger-mp3.js', 26, 55, 1),
    # 视奏 / 演奏训练的吉他音色（实际音高 E2–E6；隔一个半音取样，播放时变调补齐）
    ('gtrNylon', '古典吉他（尼龙弦）', 'acoustic_guitar_nylon-mp3.js', 40, 88, 2),
    ('gtrSteel', '民谣吉他（钢弦）', 'acoustic_guitar_steel-mp3.js', 40, 88, 2),
    ('gtrClean', '电吉他（清音）', 'electric_guitar_clean-mp3.js', 40, 88, 2),
    ('gtrJazz', '爵士电吉他', 'electric_guitar_jazz-mp3.js', 40, 88, 2),
]

DRUMS = [
    # (鼓件, 文件, 最长秒数, 音量)
    ('kick', 'kit_kick.wav', 0.6, 1.0),
    ('snare', 'kit_snare.wav', 0.5, 0.9),
    ('xstick', 'kit_xstick.wav', 0.3, 0.8),
    ('hh', 'kit_hh.wav', 0.35, 0.7),
    ('hhPedal', 'kit_hh_pedal.wav', 0.3, 0.6),
    ('hhOpen', 'kit_hh_open.wav', 0.9, 0.6),
    ('ride', 'kit_ride.wav', 1.8, 0.65),
    ('rideBell', 'kit_ride_bell.wav', 1.4, 0.6),
    ('crash', 'kit_crash.wav', 2.6, 0.7),
    ('tomHi', 'kit_tom_hi.wav', 0.8, 0.85),
    ('tomLo', 'kit_tom_lo.wav', 0.9, 0.85),
]
SR = 32000


def midi_of(name, octv):
    return 12 * (int(octv) + 1) + PCS[name]


def load_wav(path):
    w = wave.open(path, 'rb')
    ch, sw, sr, n = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
    raw = w.readframes(n); w.close()
    if sw == 3:
        raw = b''.join(raw[i + 1:i + 3] for i in range(0, len(raw), 3)); sw = 2
    elif sw != 2:
        raw = audioop.lin2lin(raw, sw, 2)
    if ch == 2:
        raw = audioop.tomono(raw, 2, 0.5, 0.5)
    raw, _ = audioop.ratecv(raw, 2, 1, sr, SR, None)
    return list(struct.unpack('<%dh' % (len(raw) // 2), raw))


def trim(x, maxsec, gain):
    peak = max(1, max(abs(v) for v in x))
    st = next((i for i, v in enumerate(x) if abs(v) > peak * 0.05), 0)
    st = max(0, st - int(SR * 0.001))
    x = x[st:st + int(SR * maxsec)]
    end = len(x)
    while end > 1 and abs(x[end - 1]) < peak * 0.002:
        end -= 1
    x = x[:max(end, int(SR * 0.05))]
    fade = min(len(x) // 3, int(SR * 0.12))
    for i in range(fade):
        k = len(x) - fade + i
        x[k] = int(x[k] * (1 - i / fade) ** 2)
    g = 0.9 * 32767 / peak * gain
    return [max(-32767, min(32767, int(v * g))) for v in x]


def wav_bytes(x):
    b = io.BytesIO()
    w = wave.open(b, 'wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes(struct.pack('<%dh' % len(x), *x)); w.close()
    return b.getvalue()


def main(fluid, vcsl, out):
    data = {'instruments': [], 'drums': {}}
    total = 0
    for iid, name, fn, lo, hi, step in INSTR:
        text = open(os.path.join(fluid, fn), encoding='utf-8').read()
        notes = {}
        for nm, octv, b64 in NOTE_RE.findall(text):
            m = midi_of(nm, octv)
            if lo <= m <= hi and (m - lo) % step == 0:
                base64.b64decode(b64, validate=True)  # 校验是合法 base64
                notes[m] = b64
                total += len(b64) * 3 // 4
        data['instruments'].append({'id': iid, 'name': name, 'notes': notes})
        print(iid, len(notes), 'notes')
    for did, fn, mx, g in DRUMS:
        wb = wav_bytes(trim(load_wav(os.path.join(vcsl, fn)), mx, g))
        total += len(wb)
        data['drums'][did] = base64.b64encode(wb).decode('ascii')
    with open(out, 'w', encoding='utf-8') as f:
        f.write('/* 键盘 / 贝斯采样：FluidR3_GM SoundFont（Frank Wen 等），经 gleitz/midi-js-soundfonts 预渲染，CC BY 3.0。\n')
        f.write(' * 鼓采样：Versilian Community Sample Library（VCSL），CC0 1.0。 */\n')
        f.write('const SR_BAND_SAMPLES = ' + json.dumps(data) + ';\n')
    print('total bytes', total)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], sys.argv[3])
