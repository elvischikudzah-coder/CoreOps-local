"""Trains the small CNN that reads odometer digits (7-segment and ordinary printed digits).

The server cuts each digit out of the dashboard photo as a black-and-white mask and asks this
network which digit it is (0–9) or "not a digit" (10: letters such as "km"/"ODO", broken bars).
Training data is generated: 7-segment digits in many styles (width, bar thickness, gaps, pointed or
square bars, italic slant, worn segments, blur), printed digits from system fonts, and junk.

    ocr-worker/.venv/Scripts/python tools/odometer-cnn/train.py

writes backend/assets/odometer-cnn.bin (float32 weights, read by routes/operations/odometer.rs).
The input layout must match `cnn_input` there: ink = 1.0, the cut-out scaled to 32 px high
(box-averaged), at most 32 wide, centred on a 32×32 square.
"""
import os, random, struct, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
import torch, torch.nn as nn

S = 32
NOT_DIGIT = 10
SEG = {'0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc', '5': 'afgcd',
       '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg'}
VARIANT = {'6': ['fgedc'], '7': ['abcf'], '9': ['abcfg']}   # 6 without top, 7 with left bar, 9 without bottom
VALID = {frozenset(v) for v in SEG.values()} | {frozenset(v) for vs in VARIANT.values() for v in vs}
FONTS = [f for f in ['arial.ttf', 'arialbd.ttf', 'consola.ttf', 'consolab.ttf', 'segoeui.ttf', 'seguisb.ttf', 'calibri.ttf', 'verdana.ttf', 'tahoma.ttf', 'cour.ttf']
         if os.path.exists(os.path.join(os.environ.get('WINDIR', 'C:/Windows'), 'Fonts', f))]
JUNK_TEXT = list('kmODATRIPEHLUFrtbx-:.') + ['km', 'ODO', 'mi', 'TRIP']


def seg_polys(segs, H, r):
    """Polygons of the lit bars of one 7-segment digit, height H, on a canvas with margin."""
    w = H * r.uniform(0.42, 0.68)
    t = H * r.uniform(0.07, 0.17)
    g = H * r.uniform(0.0, 0.05)
    ht = t / 2
    pointed = r.random() < 0.7
    slant = r.choice([0.0, 0.0, r.uniform(0.03, 0.28)])
    m = H * 0.3
    x, y, h, hh = m, m, H, H / 2

    def sk(p):
        return (p[0] + slant * (y + h - p[1]), p[1])

    def hbar(cy):
        if pointed:
            return [(x + g, cy), (x + g + ht, cy - ht), (x + w - g - ht, cy - ht), (x + w - g, cy), (x + w - g - ht, cy + ht), (x + g + ht, cy + ht)]
        return [(x + g + t, cy - ht), (x + w - g - t, cy - ht), (x + w - g - t, cy + ht), (x + g + t, cy + ht)] if r.random() < .5 else \
               [(x + g, cy - ht), (x + w - g, cy - ht), (x + w - g, cy + ht), (x + g, cy + ht)]

    def vbar(cx, y0, y1):
        if pointed:
            return [(cx, y0 + g), (cx + ht, y0 + g + ht), (cx + ht, y1 - g - ht), (cx, y1 - g), (cx - ht, y1 - g - ht), (cx - ht, y0 + g + ht)]
        return [(cx - ht, y0 + g), (cx + ht, y0 + g), (cx + ht, y1 - g), (cx - ht, y1 - g)]

    all_ = {'a': hbar(y + ht), 'g': hbar(y + hh), 'd': hbar(y + h - ht),
            'f': vbar(x + ht, y + ht, y + hh), 'b': vbar(x + w - ht, y + ht, y + hh),
            'e': vbar(x + ht, y + hh, y + h - ht), 'c': vbar(x + w - ht, y + hh, y + h - ht)}
    size = (int(w + 2 * m + slant * H + 4), int(H + 2 * m))
    return [[sk(p) for p in all_[s]] for s in segs], size, (w, t, slant)


def render_segments(segs, r):
    H = r.randint(28, 110)
    polys, size, (w, t, slant) = seg_polys(segs, H, r)
    im = Image.new('L', size, 0)
    d = ImageDraw.Draw(im)
    for p in polys:
        d.polygon(p, fill=255)
    # A neighbour's bar creeping into the cut-out (slanted digits overlap their boxes).
    if r.random() < 0.3:
        ex = r.choice([0, size[0] - 1])
        y0 = r.uniform(0.3, 0.6) * size[1]
        d.rectangle([ex - t * .4, y0, ex + t * .4, y0 + H * r.uniform(.15, .4)], fill=255)
    return im, H


def render_text(text, r):
    H = r.randint(28, 110)
    f = ImageFont.truetype(r.choice(FONTS), H)
    l, tp, rt, bt = f.getbbox(text)
    im = Image.new('L', (rt - l + 20, bt - tp + 20), 0)
    ImageDraw.Draw(im).text((10 - l, 10 - tp), text, fill=255, font=f)
    if r.random() < .3:
        im = im.transform(im.size, Image.AFFINE, (1, r.uniform(-.25, 0), 0, 0, 1, 0), fillcolor=0)
    return im, H


def degrade(im, H, r):
    """Photo effects as they look after the server's local threshold."""
    a = np.asarray(im, np.float32) / 255
    if r.random() < .5:   # worn LCD: holes in the bars
        holes = np.random.default_rng(r.randrange(1 << 30)).random(a.shape) < r.uniform(0, .04)
        a[holes] = 0
    im = Image.fromarray((a * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r.uniform(0, H / 30)))
    a = np.asarray(im, np.float32) / 255
    a = (a > r.uniform(.3, .65)).astype(np.float32)
    if r.random() < .4:   # specks
        n = r.randint(1, 6)
        for _ in range(n):
            yy, xx = r.randrange(a.shape[0]), r.randrange(a.shape[1])
            a[yy:yy + r.randint(1, 3), xx:xx + r.randint(1, 3)] = 1
    return a


def to_input(a, r=None):
    """Tight box around the ink (as the server cuts it), scaled to 32 high, centred. Matches cnn_input()."""
    ys, xs = np.nonzero(a)
    if len(ys) == 0:
        return None
    y0, y1, x0, x1 = ys.min(), ys.max(), xs.min(), xs.max()
    if r is not None:
        j = lambda: r.randint(-2, 2)
        y0, x0 = max(0, y0 + j()), max(0, x0 + j())
        y1, x1 = min(a.shape[0] - 1, max(y0, y1 + j())), min(a.shape[1] - 1, max(x0, x1 + j()))
    c = a[y0:y1 + 1, x0:x1 + 1]
    ch, cw = c.shape
    nw = max(1, min(S, round(cw * S / ch)))
    img = Image.fromarray((c * 255).astype(np.uint8)).resize((nw, S), Image.BOX)
    out = np.zeros((S, S), np.float32)
    off = (S - nw) // 2
    out[:, off:off + nw] = np.asarray(img, np.float32) / 255
    return out


def sample(r):
    k = r.random()
    if k < 0.70:                                  # 7-segment digit
        label = r.randrange(10)
        ch = str(label)
        segs = r.choice([SEG[ch]] * 3 + VARIANT.get(ch, []))
        im, H = render_segments(segs, r)
    elif k < 0.85:                                # printed digit
        label = r.randrange(10)
        im, H = render_text(str(label), r)
    elif k < 0.93:                                # broken / impossible segment patterns
        label = NOT_DIGIT
        while True:
            segs = ''.join(s for s in 'abcdefg' if r.random() < .45)
            if segs and frozenset(segs) not in VALID:
                break
        im, H = render_segments(segs, r)
    else:                                         # letters and labels
        label = NOT_DIGIT
        im, H = render_text(r.choice(JUNK_TEXT), r)
    x = to_input(degrade(im, H, r), r)
    return (x, label) if x is not None else sample(r)


class Net(nn.Module):
    def __init__(self):
        super().__init__()
        self.c1, self.c2, self.c3 = nn.Conv2d(1, 16, 3, padding=1), nn.Conv2d(16, 32, 3, padding=1), nn.Conv2d(32, 32, 3, padding=1)
        self.f1, self.f2 = nn.Linear(32 * 4 * 4, 64), nn.Linear(64, 11)

    def forward(self, x):
        p = nn.functional.max_pool2d
        x = p(torch.relu(self.c1(x)), 2)
        x = p(torch.relu(self.c2(x)), 2)
        x = p(torch.relu(self.c3(x)), 2)
        return self.f2(torch.relu(self.f1(x.flatten(1))))


def dataset(n, seed):
    r = random.Random(seed)
    xs, ys = zip(*(sample(r) for _ in range(n)))
    return torch.tensor(np.stack(xs))[:, None], torch.tensor(ys)


def main():
    torch.manual_seed(1)
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 60000
    print('fonts:', FONTS)
    xtr, ytr = dataset(n, 1)
    xva, yva = dataset(n // 10, 2)
    net = Net()
    opt = torch.optim.Adam(net.parameters(), 2e-3)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, 12)
    for ep in range(12):
        net.train()
        perm = torch.randperm(len(xtr))
        for i in range(0, len(perm), 128):
            b = perm[i:i + 128]
            x = xtr[b]
            if ep > 0:   # a little shift so the centring needn't be exact
                x = torch.roll(x, shifts=(random.randint(-1, 1), random.randint(-2, 2)), dims=(2, 3))
            loss = nn.functional.cross_entropy(net(x), ytr[b])
            opt.zero_grad(); loss.backward(); opt.step()
        sched.step()
        net.eval()
        with torch.no_grad():
            acc = (net(xva).argmax(1) == yva).float().mean().item()
        print(f'epoch {ep + 1}: loss {loss.item():.3f}  validation {acc * 100:.2f}%', flush=True)
    out = os.path.join(os.path.dirname(__file__), '..', '..', 'backend', 'assets', 'odometer-cnn.bin')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'wb') as f:
        for t in [net.c1.weight, net.c1.bias, net.c2.weight, net.c2.bias, net.c3.weight, net.c3.bias, net.f1.weight, net.f1.bias, net.f2.weight, net.f2.bias]:
            f.write(t.detach().numpy().astype('<f4').tobytes())
    # A few inputs and the expected outputs, so the Rust forward pass can be checked against torch.
    with open(out.replace('.bin', '.check.json'), 'w') as f:
        import json
        with torch.no_grad():
            json.dump([{'x': xva[i, 0].numpy().round(4).tolist(), 'logits': net(xva[i:i + 1])[0].numpy().round(4).tolist()} for i in range(3)], f)
    print('saved', os.path.abspath(out))


if __name__ == '__main__':
    main()
