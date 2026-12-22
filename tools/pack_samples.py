# 把 VCSL（CC0）采样裁剪成短小的单声道 16-bit WAV，输出为 JS（base64），嵌入程序。
# 用法: python -I pack_samples.py <采样目录> <输出 js>
import sys, os, wave, struct, base64, json, audioop

SR = 32000
MAX_SEC = 0.45

# 音色套装：accent（每小节第一拍）、down（普通正拍）、sub（细分/反拍）
# 每个角色：(文件, 变调半音, 音量)。变调用重采样实现，用于让同一乐器的三种角色在音高上明显区分。
KITS = [
    ('woodblock', '木鱼', ('wood_f.wav', -5, 1.0), ('wood_mp.wav', 0, 0.8), ('wood_pp.wav', 7, 0.6)),
    ('claves', '拍板 Claves', ('clave1_f.wav', -7, 1.0), ('clave2_m.wav', 0, 0.8), ('clave2_p.wav', 7, 0.6)),
    ('cowbell', '牛铃', ('cow1_f.wav', -3, 1.0), ('cow1_n.wav', 2, 0.8), ('cow1_mute.wav', 7, 0.65)),
    ('agogo', '阿哥哥铃（低 / 高）', ('agogo_lo.wav', 0, 1.0), ('agogo_hi.wav', 0, 0.8), ('agogo_hi_p.wav', 5, 0.6)),
    ('snare', '军鼓（重击 / 鼓边 / 轻点）', ('snare_f.wav', 0, 1.0), ('snare_stick.wav', 0, 0.85), ('snare_tap.wav', 4, 0.6)),
    ('woodsnare', '木鱼 + 军鼓边', ('wood_f.wav', -5, 1.0), ('snare_stick.wav', 0, 0.8), ('wood_pp.wav', 7, 0.6)),
    ('clap', '拍手 + 沙锤', ('clap_f.wav', -2, 1.0), ('clap_p.wav', 3, 0.8), ('shk_dn.wav', 0, 0.6)),
    ('tamb', '牛铃 + 铃鼓 + 沙锤', ('cow1_f.wav', -3, 1.0), ('tamb.wav', 0, 0.75), ('shk_up.wav', 0, 0.6)),
]


def load(path):
    w = wave.open(path, 'rb')
    ch, sw, sr, n = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
    raw = w.readframes(n)
    w.close()
    if sw == 3:  # 24-bit -> 16-bit
        raw = b''.join(raw[i + 1:i + 3] for i in range(0, len(raw), 3))
        sw = 2
    elif sw != 2:
        raw = audioop.lin2lin(raw, sw, 2); sw = 2
    if ch == 2:
        raw = audioop.tomono(raw, 2, 0.5, 0.5)
    raw, _ = audioop.ratecv(raw, 2, 1, sr, SR, None)
    return list(struct.unpack('<%dh' % (len(raw) // 2), raw))


def shift(x, semi):
    if not semi: return x
    r = 2 ** (semi / 12.0)
    n = int(len(x) / r)
    out = []
    for i in range(n):
        p = i * r; j = int(p); f = p - j
        a = x[j]; b = x[j + 1] if j + 1 < len(x) else 0
        out.append(int(a + (b - a) * f))
    return out


def trim(x, gain):
    peak = max(1, max(abs(v) for v in x))
    thr = peak * 0.04
    st = next((i for i, v in enumerate(x) if abs(v) > thr), 0)
    st = max(0, st - int(SR * 0.0015))
    x = x[st:st + int(SR * MAX_SEC)]
    # 尾部：低于 -50dB 截断，并做 30ms 淡出
    end = len(x)
    floor = peak * 0.003
    while end > 1 and abs(x[end - 1]) < floor:
        end -= 1
    x = x[:max(end, int(SR * 0.05))]
    fade = min(len(x), int(SR * 0.03))
    for i in range(fade):
        x[len(x) - fade + i] = int(x[len(x) - fade + i] * (1 - i / fade))
    k = 0.89 * 32767 / peak * gain
    return [max(-32767, min(32767, int(v * k))) for v in x]


def to_wav(x):
    import io
    b = io.BytesIO()
    w = wave.open(b, 'wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes(struct.pack('<%dh' % len(x), *x)); w.close()
    return b.getvalue()


def main(src, out):
    kits = []
    total = 0
    for kid, name, *parts in KITS:
        roles = {}
        for role, (fn, semi, gain) in zip(('accent', 'down', 'sub'), parts):
            data = to_wav(trim(shift(load(os.path.join(src, fn)), semi), gain))
            total += len(data)
            roles[role] = base64.b64encode(data).decode('ascii')
        kits.append({'id': kid, 'name': name, **roles})
    with open(out, 'w', encoding='utf-8') as f:
        f.write('/* 采样来源：Versilian Community Sample Library (VCSL)，作者 Sam Gossner 等，CC0 1.0 公有领域。\n')
        f.write(' * https://github.com/sgossner/VCSL  已裁剪为单声道 %d Hz。 */\n' % SR)
        f.write('const SR_SAMPLES = ' + json.dumps(kits, ensure_ascii=False) + ';\n')
    print('kits', len(kits), 'bytes', total)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
