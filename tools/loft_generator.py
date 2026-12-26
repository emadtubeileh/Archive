import math, random, sys
random.seed(11)
W, D, H = 374, 500, 245            # loft: west-east, north-south, wall height (cm)
T, LOW, X0 = 12, -46, 0         # wall thickness, living-room floor level, how far west the lower room is shown
C, S, K = math.cos(math.radians(30)), math.sin(math.radians(30)), 2.0
INK, SH = '#2b1810', '#3b2212'
def P(u, v, z=0): return ((u + v) * C * K, ((v - u) * S - z) * K)   # true isometric, seen from the south-west
out = []
def pts(ps): return ' '.join(f'{x:.1f},{y:.1f}' for x, y in ps)
def poly(ps, fill, stroke=INK, sw=1.1, op=1, extra=''):
    out.append(f'<polygon points="{pts(ps)}" fill="{fill}"' + (f' stroke="{stroke}" stroke-width="{sw}" stroke-linejoin="round"' if stroke else '') + (f' opacity="{op}"' if op != 1 else '') + f' {extra}/>')
def line(a, b, col=INK, sw=1, op=1):
    out.append(f'<line x1="{a[0]:.1f}" y1="{a[1]:.1f}" x2="{b[0]:.1f}" y2="{b[1]:.1f}" stroke="{col}" stroke-width="{sw}" stroke-linecap="round"' + (f' opacity="{op}"' if op != 1 else '') + '/>')
def shade(h, f):
    r, g, b = (int(h[i:i+2], 16) for i in (1, 3, 5)); return '#%02x%02x%02x' % tuple(max(0, min(255, int(c * f))) for c in (r, g, b))
def box(u0, u1, v0, v1, z0, z1, col, top=None, sw=1.1, fs=.82, fw=.64):
    poly([P(u0, v0, z0), P(u0, v1, z0), P(u0, v1, z1), P(u0, v0, z1)], shade(col, fw), INK, sw)
    poly([P(u0, v1, z0), P(u1, v1, z0), P(u1, v1, z1), P(u0, v1, z1)], shade(col, fs), INK, sw)
    poly([P(u0, v0, z1), P(u1, v0, z1), P(u1, v1, z1), P(u0, v1, z1)], top or col, INK, sw)
def srect(u0, u1, v, z0, z1, col, stroke=INK, sw=.8, op=1, extra=''): poly([P(u0, v, z0), P(u1, v, z0), P(u1, v, z1), P(u0, v, z1)], col, stroke, sw, op, extra)
def wrect(u, v0, v1, z0, z1, col, stroke=INK, sw=.8, op=1, extra=''): poly([P(u, v0, z0), P(u, v1, z0), P(u, v1, z1), P(u, v0, z1)], col, stroke, sw, op, extra)
def frect(u0, u1, v0, v1, z, col, stroke=INK, sw=.8, op=1, extra=''): poly([P(u0, v0, z), P(u1, v0, z), P(u1, v1, z), P(u0, v1, z)], col, stroke, sw, op, extra)
def ring(cu, cv, r, z, col, stroke=INK, sw=1.1, op=1, extra=''): poly([P(cu + r * math.cos(t * math.pi / 24), cv + r * math.sin(t * math.pi / 24), z) for t in range(48)], col, stroke, sw, op, extra)
def cyl(cu, cv, r, z0, z1, col, top=None, sw=1.1, op=1):
    a = [math.radians(45 + 180 * t / 24) for t in range(25)]                       # the half of the rim that faces the viewer
    poly([P(cu + r * math.cos(t), cv + r * math.sin(t), z0) for t in a] + [P(cu + r * math.cos(t), cv + r * math.sin(t), z1) for t in reversed(a)], shade(col, .8), INK, sw, op)
    ring(cu, cv, r, z1, top or col, INK, sw, op)
def shadow(u0, u1, v0, v1, h, op=.3, f='soft'):
    a, b = h * .5, h * .2
    poly([P(u1, v0), P(u1, v1), P(u1 - a, v1 + b), P(u0 - a, v1 + b), P(u0 - a, v0 + b), P(u0, v0)], SH, None, 0, op, f'filter="url(#{f})"')
def grain(axis, a0, a1, b0, b1, plane, z, n, col, op=.55):
    """Wood grain lines on a horizontal board. axis 'u': lines run west-east."""
    for _ in range(n):
        b = random.uniform(b0 + .8, b1 - .8); s = random.uniform(a0, a1 - 12); e = min(a1, s + random.uniform(14, 70))
        line(P(s, b, z) if axis == 'u' else P(b, s, z), P(e, b, z) if axis == 'u' else P(b, e, z), col, .7, op)

WHITE, WOOD, WALL_N, WALL_E, CARPET = '#f7f1e4', '#d49a55', '#f3e3c8', '#e9d3b0', '#e3cfae'
DARK = ['#1c1a20', '#22212a', '#2b2530', '#17161a', '#1f2738', '#33283a', '#20302b', '#3a1f24']
COLOR = ['#7a1a26', '#2e4a78', '#1e4a3c', '#9a7424', '#6a3c84', '#b8474f', '#36907c', '#d49a35', '#efe4cc', '#9a7cc0', '#c4702a', '#46668e']
SPINES = DARK * 3 + COLOR
out.append('<defs><filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="8"/></filter><filter id="softer" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="18"/></filter>'
           '<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f9d79a"/><stop offset=".55" stop-color="#f5a964"/><stop offset="1" stop-color="#dd7742"/></linearGradient></defs>')

def books(axis, a0, a1, plane, z0, zh, palette=None):
    """One shelf, filled by the same rule as the app: 6-8 books, and thickness = (width - ornament - gaps) / books."""
    R = (lambda a, b, zz0, zz1, col, st=INK, sw=.5, op=1: srect(a, b, plane, zz0, zz1, col, st, sw, op)) if axis == 'u' else (lambda a, b, zz0, zz1, col, st=INK, sw=.5, op=1: wrect(plane, a, b, zz0, zz1, col, st, sw, op))
    width, gap = (a1 - a0) - 1.6, .5
    decor = (not palette) and random.random() < .4
    dw = random.uniform(7, 9.5) if decor else 0
    n = random.choice([6, 7] if decor else [6, 7, 8])
    room = (width - dw - gap * (n + (1 if decor else 0) - 1)) * random.uniform(.95, 1)
    raw = [random.uniform(.72, 1.3) for _ in range(n)]; ws = [room * x / sum(raw) for x in raw]
    at = random.randrange(1, n + 1) if decor else -1
    a = a0 + .8
    for j in range(n + 1):
        if j == at:                                                               # an ornament standing on the shelf: a little urn
            col = random.choice(['#d9a84a', '#b9c3c9', '#a5503c', '#6f8f6a', '#e6dcc4'])
            R(a + dw * .12, a + dw * .88, z0, z0 + zh * .34, col, INK, .6); R(a + dw * .3, a + dw * .7, z0 + zh * .34, z0 + zh * .46, shade(col, .85), INK, .6); R(a + dw * .2, a + dw * .8, z0 + zh * .46, z0 + zh * .5, col, INK, .6)
            a += dw + gap
        if j == n: break
        w = ws[j]; h = zh * random.uniform(.64, .93)
        col = random.choice(palette or SPINES); R(a, a + w, z0, z0 + h, col)
        k = random.random(); gilt = '#e2c477' if not palette else '#c9b48a'
        if k < .7: R(a + w * .14, a + w * .86, z0 + h * .62, z0 + h * .76, gilt, None, 0, .9)
        if k < .35: R(a + w * .14, a + w * .86, z0 + h * .1, z0 + h * .13, gilt, None, 0, .8); R(a + w * .14, a + w * .86, z0 + h * .9, z0 + h * .93, gilt, None, 0, .8)
        elif k > .75: R(a + w * .1, a + w * .9, z0 + h * .28, z0 + h * .5, shade(col, 1.6) if col in DARK else shade(col, .72), None, 0, .8)
        a += w + gap

# ---------------- dogs: modelled from rounded solids, sliced into thin layers and stacked, so they sit in the room like the furniture ----------------
def solids(parts, step=.5):
    """parts: (u, v, z, ra, rb, rz, angle°, colour). In this view a higher slice always hides a lower one, so drawing by height is exact."""
    sl = []
    for (u, v, z, ra, rb, rz, ang, col, *lo) in parts:
        lo = lo[0] if lo else .58
        ca, sa = math.cos(math.radians(ang)), math.sin(math.radians(ang)); k = max(2, int(2 * rz / step))
        for i in range(k + 1):
            t = i / k; zz = z - rz + 2 * rz * t; f = math.sqrt(max(0, 1 - (2 * t - 1) ** 2))
            if f < .12: continue
            ps = [P(u + ra * f * math.cos(q) * ca - rb * f * math.sin(q) * sa, v + ra * f * math.cos(q) * sa + rb * f * math.sin(q) * ca, zz) for q in [j * math.pi / 12 for j in range(24)]]
            sl.append((zz, ps, shade(col, lo + (1.08 - lo) * t)))
    sl.sort(key=lambda x: x[0])
    for _, ps, _c in sl: poly(ps, 'none', INK, 2.6)
    for _, ps, c in sl: poly(ps, c, None)

def billy(face, a0, height, shelves, special=None):
    """A Billy. face 's': against the north wall (a0 = west edge); face 'w': against the east wall (a0 = north edge)."""
    if face == 's': u0, u1, v0, v1 = a0, a0 + 80, 0, 28
    else: u0, u1, v0, v1 = W - 28, W, a0, a0 + 80
    box(u0, u1, v0, v1, 0, height, WHITE)
    step = (height - 8) / shelves
    for i in range(shelves):
        z0, z1 = 6 + i * step, 6 + (i + 1) * step - 2
        pal = ['#f2ecdd', '#e9e1cf', '#f7f2e6', '#ddd3bd'] if special == i else None
        if face == 's':
            srect(u0 + 2, u1 - 2, v1, z0, z1, '#b89f7e', INK, .7); srect(u0 + 2, u1 - 2, v1, z1 - 7, z1, '#8f775a', None, 0, .75)
            poly([P(u0 + 2, v1, z0), P(u0 + 2, v1, z1), P(u0 + 7, v1, z1), P(u0 + 7, v1, z0)], '#8f775a', None, 0, .45)
            books('u', u0 + 2, u1 - 2, v1, z0, z1 - z0, pal)
        else:
            wrect(u0, v0 + 2, v1 - 2, z0, z1, '#a58c6c', INK, .7); wrect(u0, v0 + 2, v1 - 2, z1 - 7, z1, '#7d6649', None, 0, .75)
            books('v', v0 + 2, v1 - 2, u0, z0, z1 - z0, pal)

poly([P(0, -T, LOW), P(0, 0, LOW), P(0, 0, H), P(0, -T, H)], shade(WALL_N, .7), INK, 1.4)      # the cut end of the north wall
# ---------------- loft floor ----------------
frect(0, W, 0, D, 0, CARPET, INK, 1.2)
for i in range(1400):
    u, v = random.uniform(2, W - 2), random.uniform(2, D - 2); x, y = P(u, v)
    out.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{random.choice([.8, 1, 1.3])}" fill="{random.choice(["#cdb48c", "#f0e2c6", "#d6c09c", "#c4a97e"])}"/>')
poly([P(24, 28), P(346, 28), P(346, 404), P(318, 404), P(318, 56), P(4, 56)], SH, None, 0, .32, 'filter="url(#soft)"')      # the cases darken the carpet at their feet
shadow(104, 204, 144, 364, 64, .36); shadow(252, 308, 221, 287, 46, .28); shadow(W - 48, W - 20, D - 62, D - 34, 30, .22)
ring(298, 76, 44, 0, SH, None, 0, .36, 'filter="url(#soft)"')

# ---------------- walls: thick, cut away ----------------
poly([P(0, 0, 0), P(W, 0, 0), P(W, 0, H), P(0, 0, H)], WALL_N, INK, 1.2)
poly([P(W, 0, 0), P(W, D, 0), P(W, D, H), P(W, 0, H)], WALL_E, INK, 1.2)
out.append(f'<defs><linearGradient id="wn" gradientUnits="userSpaceOnUse" x1="{P(W,0,0)[0]:.0f}" y1="0" x2="{P(0,0,0)[0]:.0f}" y2="0"><stop offset="0" stop-color="{SH}" stop-opacity="0"/><stop offset="1" stop-color="{SH}" stop-opacity=".3"/></linearGradient>'
           f'<linearGradient id="we" gradientUnits="userSpaceOnUse" x1="0" y1="{P(W,0,H)[1]:.0f}" x2="0" y2="{P(W,0,60)[1]:.0f}"><stop offset="0" stop-color="{SH}" stop-opacity=".26"/><stop offset="1" stop-color="{SH}" stop-opacity="0"/></linearGradient></defs>')
poly([P(0, 0, 0), P(W, 0, 0), P(W, 0, H), P(0, 0, H)], 'url(#wn)', None)
poly([P(W, 0, 0), P(W, D, 0), P(W, D, H), P(W, 0, H)], 'url(#we)', None)
poly([P(W - 30, 0, 0), P(W, 0, 0), P(W, 0, H), P(W - 30, 0, H)], SH, None, 0, .18, 'filter="url(#soft)"')
poly([P(X0, -T, H), P(W + T, -T, H), P(W + T, 0, H), P(X0, 0, H)], '#fbf4e4', INK, 1.4)                    # caps
poly([P(W, 0, H), P(W + T, 0, H), P(W + T, D, H), P(W, D, H)], '#fbf4e4', INK, 1.4)
poly([P(W, D, LOW), P(W + T, D, LOW), P(W + T, D, H), P(W, D, H)], shade(WALL_E, .78), INK, 1.4)
srect(0, W, .2, 0, 9, '#fbf4e4', INK, .7); wrect(W - .2, 0, D, 0, 9, '#efe2c8', INK, .7)                        # skirting

# window on the east wall, clear of the wood top
wv0, wv1, wz0, wz1 = 66, 138, 132, 212
wrect(W - .3, wv0 - 6, wv1 + 6, wz0 - 6, wz1 + 6, '#fbf4e4', INK, 1.1)
wrect(W - .5, wv0, wv1, wz0, wz1, 'url(#sky)', INK, .9)
hill = [P(W - .6, wv0, wz0)] + [P(W - .6, wv0 + (wv1 - wv0) * t / 12, wz0 + 16 + 9 * math.sin(t * 1.1) + 5 * math.sin(t * 2.7)) for t in range(13)] + [P(W - .6, wv1, wz0)]
poly(hill, '#8a5a3c', None, 0, .75)
sx, sy = P(W - .6, wv0 + 46, wz0 + 40); out.append(f'<circle cx="{sx:.1f}" cy="{sy:.1f}" r="11" fill="#fff0c4" opacity=".9"/>')
for k in (1, 2): line(P(W - .7, wv0 + (wv1 - wv0) * k / 3, wz0), P(W - .7, wv0 + (wv1 - wv0) * k / 3, wz1), '#fbf4e4', 3.4); line(P(W - .7, wv0 + (wv1 - wv0) * k / 3, wz0), P(W - .7, wv0 + (wv1 - wv0) * k / 3, wz1), INK, .5)
line(P(W - .7, wv0, wz0 + 44), P(W - .7, wv1, wz0 + 44), '#fbf4e4', 3)
wrect(W - 2, wv0 - 5, wv1 + 5, wz1 - 15, wz1 + 5, '#f1e6cf', INK, .9)
for k in range(1, 5): line(P(W - 2.1, wv0 - 5, wz1 - 15 + k * 4), P(W - 2.1, wv1 + 5, wz1 - 15 + k * 4), '#b8a580', .8)
box(W - 8, W, wv0 - 9, wv1 + 9, wz0 - 9, wz0 - 6, '#fbf4e4')
poly([P(W - 32, wv0 + 4), P(W - 32, wv1 - 4), P(W - 200, wv1 + 50), P(W - 200, wv0 + 58)], '#ffd28a', None, 0, .55, 'filter="url(#soft)"')

# gallery wall and the TV
GOLD, BLK = '#d2a94f', '#231c1a'
def frame(v0, v1, z0, z1, sky, ground=None, fr=GOLD, mat=None):
    wrect(W - .5, v0 + 3.5, v1 + 3.5, z0 - 4.5, z1 - 4.5, SH, None, 0, .28)
    wrect(W - .6, v0, v1, z0, z1, fr, INK, 1)
    m = 2.6
    if mat: wrect(W - .8, v0 + m, v1 - m, z0 + m, z1 - m, mat, INK, .5); m = 8
    wrect(W - 1, v0 + m, v1 - m, z0 + m, z1 - m, sky, INK, .5)
    if ground: wrect(W - 1.1, v0 + m, v1 - m, z0 + m, z0 + m + (z1 - z0 - 2 * m) * .42, ground, None)
frame(176, 204, 196, 236, '#c98a5a', '#5a3d2c'); frame(210, 232, 208, 240, '#4a5878', '#2c3348'); frame(238, 262, 204, 238, '#a9c08a', '#58784f'); frame(208, 246, 192, 202, '#c9b08a')
frame(270, 322, 194, 242, '#fbf4e4', None, BLK, '#fbf4e4'); frame(332, 360, 204, 238, '#5a4660', '#33283a'); frame(344, 362, 150, 184, '#f6ead0', '#d9b98a')
frame(372, 412, 186, 242, '#b8323a', None, GOLD, '#fbf4e4'); frame(368, 396, 134, 178, '#f3e3bf', '#c98a5a'); frame(372, 408, 74, 128, '#46558a', '#2b3558')
out.append(f'<path d="M{P(W-1.2,282,214)[0]:.1f} {P(W-1.2,282,214)[1]:.1f} q10 -12 18 2 q8 12 16 -2 q7 -10 14 4" fill="none" stroke="#b8323a" stroke-width="2.6" stroke-linecap="round"/>')
mx, my = P(W - .8, 352, 128); out.append(f'<ellipse cx="{mx:.1f}" cy="{my:.1f}" rx="8" ry="13" fill="{GOLD}" stroke="{INK}"/><ellipse cx="{mx:.1f}" cy="{my:.1f}" rx="5" ry="9" fill="#f6e9cf" stroke="{INK}" stroke-width=".5"/>')
wrect(W - .5, 178, 342, 106, 184, SH, None, 0, .35)
box(W - 5, W, 172, 336, 113, 190, '#17130f', '#2a2420', 1.2)
wrect(W - 5.1, 175, 333, 116, 187, '#221d1a', INK, .6)
poly([P(W - 5.2, 182, 185), P(W - 5.2, 230, 185), P(W - 5.2, 204, 118), P(W - 5.2, 182, 118)], '#ffd9a0', None, 0, .09); poly([P(W - 5.2, 244, 185), P(W - 5.2, 256, 185), P(W - 5.2, 230, 118), P(W - 5.2, 218, 118)], '#ffd9a0', None, 0, .06)

# the wooden arch, high on the north wall above the short case
au0, au1, az0, az1 = 277, 335, 150, 238
arc = [P(au0, .5, az0), P(au0, .5, az1 - 29)] + [P(au0 + (au1 - au0) * (1 - math.cos(math.pi * t / 16)) / 2, .5, az1 - 29 + 29 * math.sin(math.pi * t / 16)) for t in range(1, 16)] + [P(au1, .5, az1 - 29), P(au1, .5, az0)]
poly([(x + 5, y + 4) for x, y in arc], 'none', SH, 6, .25)
for (c, w) in [(INK, 8), ('#a8773f', 5.6)]:
    poly(arc, 'none', c, w)
    for k in (1, 2): line(P(au0 + (au1 - au0) * k / 3, .5, az0), P(au0 + (au1 - au0) * k / 3, .5, az1 - 6), c, w * .62)
    line(P(au0, .5, az0 + 32), P(au1, .5, az0 + 32), c, w * .62)

# ---------------- the short run: one case on the north wall, five on the east, one L-shaped pine top ----------------
billy('s', 266, 106, 3)
for i in range(5): billy('w', 2 + i * 80, 106, 3)
E = shade(WOOD, .62)
poly([P(266, 31, 106), P(344, 31, 106), P(344, 31, 111), P(266, 31, 111)], shade(WOOD, .82), INK, 1)
poly([P(344, 31, 106), P(344, 405, 106), P(344, 405, 111), P(344, 31, 111)], E, INK, 1)
poly([P(344, 405, 106), P(W, 405, 106), P(W, 405, 111), P(344, 405, 111)], shade(WOOD, .82), INK, 1)
poly([P(266, 0, 111), P(W, 0, 111), P(W, 405, 111), P(344, 405, 111), P(344, 31, 111), P(266, 31, 111)], WOOD, INK, 1.1)
grain('u', 268, 344, 2, 30, 0, 111, 16, '#a8713a'); grain('v', 4, 402, 346, W - 1, 0, 111, 60, '#a8713a')
line(P(344, 31, 111), P(W, 0, 111), '#a8713a', .8, .6)                                # the mitre at the corner
poly([P(346, 30), P(346, 404), P(346, 404, 100), P(346, 30, 100)], SH, None, 0, 0)
# on the north short case: plant in a basket, upright books
cyl(288, 15, 9, 111, 124, '#c9a066');
for t in range(4): line(P(288 + 9 * math.cos(math.radians(45 + t * 45)), 15 + 9 * math.sin(math.radians(45 + t * 45)), 111), P(288 + 9 * math.cos(math.radians(45 + t * 45)), 15 + 9 * math.sin(math.radians(45 + t * 45)), 124), '#8a6434', .7)
px, py = P(288, 15, 124)
for (dx, dy, bend, col) in [(-20, -50, -14, '#4f7f52'), (4, -66, 6, '#5f9460'), (22, -44, 16, '#467448'), (-8, -34, -4, '#6aa068'), (12, -28, 10, '#58905a')]:
    out.append(f'<path d="M{px:.1f} {py:.1f} Q{px + dx / 2 + bend:.1f} {py + dy / 2:.1f} {px + dx:.1f} {py + dy:.1f} Q{px + dx / 2 - bend * .6:.1f} {py + dy / 2 + 6:.1f} {px:.1f} {py:.1f}Z" fill="{col}" stroke="{INK}" stroke-width=".9"/>')
for k, c in enumerate(['#22212a', '#7a1a26', '#efe4cc', '#1f2738', '#9a7424']): box(308 + k * 5.2, 313 + k * 5.2, 6, 24, 111, 140 - (k % 3) * 3, c, None, .7)
# on the east run: candle in the corner, record player, speaker, console, books, cameras, a print, a statue
cyl(W - 15, 13, 5.5, 111, 125, '#f3e6c8'); fx, fy = P(W - 15, 13, 127)
line(P(W - 15, 13, 125), P(W - 15, 13, 127.5), INK, 1.2)
box(W - 28, W - 4, 34, 70, 111, 119, '#efe2c8'); ring(W - 17, 50, 9, 119.2, '#221d1a', INK, .7); ring(W - 17, 50, 3, 119.4, '#c9601e', INK, .5); line(P(W - 7, 62, 120), P(W - 14, 54, 120), INK, 1.6)
box(W - 22, W - 8, 146, 158, 111, 142, '#fbf6ea'); ring(W - 15, 152, 0, 0, 'none', None)
wx, wy = P(W - 22, 152, 132); out.append(f'<ellipse cx="{wx:.1f}" cy="{wy:.1f}" rx="5" ry="7" fill="#d9cdb5" stroke="{INK}" stroke-width=".6"/>')
box(W - 27, W - 5, 232, 264, 111, 115, '#2f4a40'); box(W - 26, W - 8, 235, 260, 115, 119, '#7a1a26'); box(W - 25, W - 9, 238, 258, 119, 126, '#c9a066')
box(W - 27, W - 5, 288, 322, 111, 116, '#1c1a20'); line(P(W - 27, 300, 113.5), P(W - 27, 316, 113.5), '#5ad0ff', 1.2, .8)
wrect(W - 7, 336, 356, 111, 140, GOLD, INK, .9); wrect(W - 7.2, 339, 353, 114, 137, '#5f8f9a', INK, .5)
box(W - 19, W - 8, 364, 377, 111, 121, '#3a3634'); cx, cy = P(W - 19, 370.5, 116); out.append(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="4.2" fill="#8a8f95" stroke="{INK}" stroke-width=".7"/>')
box(W - 17, W - 7, 385, 395, 111, 122, '#2f2a26'); box(W - 15, W - 9, 387, 393, 122, 140, '#3a342e'); ring(W - 12, 390, 3.6, 143, '#3a342e')

# ---------------- the three tall cases, east to west, and what sits on top ----------------
for i in (2, 1, 0): billy('s', 26 + i * 80, 202, 6, 3 if i == 2 else None)
box(32, 66, 6, 23, 202, 208, '#24344a', None, .8); box(34, 64, 7, 22, 208, 213, '#7a1a26', None, .8); box(36, 62, 8, 21, 213, 218, '#efe4cc', None, .8)   # a stack of books
box(70, 76, 6, 23, 202, 236, '#2e4a78', None, .8); box(76.5, 82, 6, 23, 202, 232, '#3a2a22', None, .8); box(82.5, 87, 6, 23, 202, 228, '#9a7424', None, .8)
srect(96, 114, 22, 202, 222, GOLD, INK, .9); srect(98.5, 111.5, 22.2, 204.5, 219.5, '#f3e3bf', INK, .5); srect(118, 142, 22, 202, 230, '#fbf4e4', INK, .9); srect(121, 139, 22.2, 205, 227, '#c9b08a', INK, .5)
def castle(u, col, hh):
    box(u, u + 16, 8, 21, 202, 202 + hh, col, None, .8)
    for du in (0, 6, 12): box(u + du, u + du + 4, 8, 12, 202 + hh, 202 + hh + 4, col, None, .6)
    box(u + 5, u + 11, 11, 17, 202 + hh, 202 + hh + 16, shade(col, .85), None, .8)
    tx, ty = P(u + 8, 14, 202 + hh + 16); out.append(f'<path d="M{tx - 7:.1f} {ty + 1:.1f} L{tx:.1f} {ty - 16:.1f} L{tx + 7:.1f} {ty + 1:.1f}Z" fill="#7a1a26" stroke="{INK}" stroke-width=".8"/>')
castle(174, '#a59a82', 22); castle(196, '#c9b06a', 16)
srect(220, 258, 23, 202, 234, '#e0c48a', INK, 1); srect(224, 254, 23.2, 206, 230, '#f3ead2', INK, .5)
a, b, c, d = P(227, 23.4, 208), P(236, 23.4, 228), P(247, 23.4, 213), P(252, 23.4, 208)
out.append(f'<path d="M{a[0]:.1f} {a[1]:.1f} Q{b[0]:.1f} {b[1]:.1f} {c[0]:.1f} {c[1]:.1f} L{d[0]:.1f} {d[1]:.1f}Z" fill="#35558a" stroke="{INK}" stroke-width=".6"/>')

# ---------------- on the carpet ----------------
ring(306, 70, 37, 0, '#8a7256'); cyl(306, 70, 37, 0, 14, '#b39a78', '#c4ac8a'); ring(306, 70, 25, 14, '#8a7256', INK, .8); ring(306, 70, 25, 8, '#f3e7cf', INK, .8)   # round dog bed
for t in (20, 80, 150, 210, 280, 330): line(P(306 + 27 * math.cos(math.radians(t)), 70 + 27 * math.sin(math.radians(t)), 14), P(306 + 35 * math.cos(math.radians(t)), 70 + 35 * math.sin(math.radians(t)), 14), '#8a7256', .9, .8)
ring(303, 73, 10, 8.1, '#e3d3b4', None, 0, .8)


# brown pit bull, short-haired, curled nose-to-tail in the dog bed
PB, PB2, PB3, PW = '#4f2f22', '#a07c5e', '#ab866a', '#f1e4d0'
PT, PN, PC = '#9c785c', '#b8776c', '#cf4763'
bz = 8
def ring_at(th, R, z, ra, rb, rz, col, turn=90): return (306 + R * math.cos(math.radians(th)), 70 + R * math.sin(math.radians(th)), bz + z, ra, rb, rz, th + turn, col)
pp = [ring_at(th, 11.5, 8.5, 10.5, 9, 8.5, PB) for th in (215, 245, 275, 305, 335, 5)]                        # the back, arched round the far side
pp += [ring_at(35, 11.5, 9, 11, 10, 9, PB), ring_at(62, 13, 6.5, 9, 7.5, 6.5, PB),                               # rump and thigh
       ring_at(92, 15.5, 3.2, 6, 3.4, 3.2, PT), ring_at(112, 16, 2.6, 3.6, 3, 2.6, PW),                           # hind leg and white toes
       ring_at(194, 12, 8, 8.5, 8, 7.5, PB), ring_at(168, 11.5, 8.2, 9.5, 9.5, 7.6, PB),                          # neck, broad head
       ring_at(141, 11.5, 5.6, 6.6, 6.2, 4.8, PB3), ring_at(137, 11.5, 3.6, 5, 4.4, 3, PW), ring_at(124, 12.5, 6, 2.3, 2.2, 1.9, PN),   # muzzle, white chin, nose
       ring_at(176, 19.5, 9.5, 4.2, 2.6, 3, PB2), ring_at(172, 4.5, 11.5, 4, 2.6, 2.6, PB2),                      # small folded ears
       ring_at(160, 20.5, 2.8, 5.5, 3.2, 2.8, PT), ring_at(206, 12, 8.2, 1.5, 8.8, 8.3, PC), ring_at(147, 21, 2.4, 3.4, 3, 2.4, PW),                        # front leg and white toes
       ring_at(153, 8.5, 14.4, 2, .7, .5, INK), ring_at(159, 15.5, 13.2, 2, .7, .5, INK),                         # closed eyes
       ring_at(188, 19, 5, 4.5, 3, 4, PW)]                                                                        # white blaze on the chest
pp += [ring_at(th, 22.5, 1.9, 3.2, 1.35 - (th - 55) * .012, 1.4, PW if th > 108 else PB) for th in range(55, 118, 7)]                # tail, tapering round the front
ring(304, 73, 24, bz + .3, SH, None, 0, .32, 'filter="url(#soft)"')
solids(pp)

tu0, tv0 = 250, 219                                                                 # dark mid-century table
for (u, v) in [(tu0 + 4, tv0 + 4), (tu0 + 56, tv0 + 4), (tu0 + 4, tv0 + 66), (tu0 + 56, tv0 + 66)]: line(P(u, v, 0), P(u, v, 30), INK, 4.2); line(P(u, v, 0), P(u, v, 30), '#6a3a22', 2.4)
box(tu0 + 3, tu0 + 57, tv0 + 3, tv0 + 67, 30, 44, '#5a2f1e'); srect(tu0 + 8, tu0 + 52, tv0 + 67, 33, 41, '#4a2416', INK, .7); cx, cy = P(tu0 + 30, tv0 + 67, 37); out.append(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="2" fill="{GOLD}" stroke="{INK}" stroke-width=".5"/>')
box(tu0, tu0 + 60, tv0, tv0 + 70, 44, 48, '#74402a'); grain('v', tv0 + 2, tv0 + 68, tu0 + 1, tu0 + 59, 0, 48, 18, '#4a2416')
mhx, mhy = P(tu0 + 14.5, tv0 + 22, 52.5)                                              # a mug of coffee: handle, cup, coffee (the steam is drawn live by the app)
out.append(f'<ellipse cx="{mhx:.1f}" cy="{mhy:.1f}" rx="4.6" ry="6" fill="none" stroke="{INK}" stroke-width="5"/><ellipse cx="{mhx:.1f}" cy="{mhy:.1f}" rx="4.6" ry="6" fill="none" stroke="#f3e6c8" stroke-width="2.8"/>')
cyl(tu0 + 20, tv0 + 22, 5, 48, 58, '#f3e6c8'); ring(tu0 + 20, tv0 + 22, 3.9, 58, '#4b2a17', INK, .8); box(tu0 + 30, tu0 + 50, tv0 + 36, tv0 + 62, 48, 51, '#2e4a78', None, .8); box(tu0 + 32, tu0 + 49, tv0 + 39, tv0 + 60, 51, 54, '#efe4cc', None, .8)

# the couch: cream boucle, in the middle of the room, facing the TV, a walkway behind it
CO = '#f1e6cf'
cu0, cu1, cv0, cv1 = 104, 204, 144, 364
for (u, v) in [(cu0 + 4, cv1 - 4), (cu1 - 4, cv1 - 4), (cu0 + 4, cv0 + 4)]: line(P(u, v, 0), P(u, v, 8), INK, 4)
box(cu0 + 22, cu1, cv0, cv0 + 22, 8, 60, CO)                                         # north arm
box(cu0 + 22, cu1, cv0 + 22, cv1 - 22, 8, 26, shade(CO, .9))                         # base
n = 3; cw = (cv1 - cv0 - 44) / n
for i in range(n): box(cu0 + 22, cu1 + 2, cv0 + 22 + i * cw, cv0 + 22 + (i + 1) * cw, 26, 44, shade(CO, 1.02))     # seat cushions
box(cu0 + 26, cu0 + 44, cv0 + 30, cv0 + 78, 44, 80, '#8a6a52')                       # brown pillow
gv0, gv1 = cv0 + 22 + 2 * cw + 4, cv1 - 26                                           # green crochet blanket with sunflowers
poly([P(cu0 + 44, gv0, 44.6), P(cu1 + 2.5, gv0, 44.6), P(cu1 + 2.5, gv1, 44.6), P(cu0 + 44, gv1, 44.6)], '#5c8a4f', INK, 1)
for (du, dv) in [(60, 16), (84, 40), (64, 52), (90, 12)]:
    x, y = P(cu0 + du, gv0 + dv, 45)
    out.append(''.join(f'<circle cx="{x + 4.6 * math.cos(t):.1f}" cy="{y + 2.9 * math.sin(t):.1f}" r="2.3" fill="#f0c23c"/>' for t in [k * math.pi / 3 for k in range(6)]) + f'<circle cx="{x:.1f}" cy="{y:.1f}" r="2.2" fill="#6a3a1a"/>')


# goldendoodle, stretched out asleep along the couch with her chin on her paws
GD, GD2, GD3 = '#b96a3c', '#9a5029', '#cf8a5c'
sz = 44
gp = [(176, 208, sz + 10.5, 13, 15, 10.5, 0, GD), (176, 229, sz + 11.5, 12.5, 24, 11.5, 0, GD), (176, 249, sz + 11.5, 12, 13, 11.5, 0, GD),
      (165, 213, sz + 7, 6, 11, 7, 0, GD2), (187, 213, sz + 7, 6, 11, 7, 0, GD2), (163, 228, sz + 3, 3.6, 7, 3, 0, GD3), (189, 228, sz + 3, 3.6, 7, 3, 0, GD3),   # haunches, hind paws
      (176, 195, sz + 10, 5, 7, 5, 0, GD), (172, 188, sz + 7.5, 5, 6.5, 4.5, 30, GD3),                                                              # tail plume
      (176, 259, sz + 10.5, 8.5, 9, 9, 0, GD), (176, 269, sz + 10, 9, 9.5, 8, 0, GD), (176, 266, sz + 17, 6, 6, 3.6, 0, GD3),                       # neck, head, topknot
      (176, 261.5, sz + 10.5, 10.6, 1.5, 10.2, 0, '#e8826a'), (176, 279, sz + 7, 5.2, 7, 4.4, 0, GD3), (176, 285.4, sz + 7.6, 2.1, 1.9, 1.7, 0, INK),                                                       # muzzle, nose
      (166.5, 267, sz + 8, 3.2, 6.5, 7, 0, GD2), (185.5, 267, sz + 8, 3.2, 6.5, 7, 0, GD2),                                                         # ears
      (169.5, 274, sz + 3.2, 3.6, 12, 3.2, 0, GD), (182.5, 274, sz + 3.2, 3.6, 12, 3.2, 0, GD), (169.5, 285, sz + 2.8, 4, 4.4, 2.8, 0, GD3), (182.5, 285, sz + 2.8, 4, 4.4, 2.8, 0, GD3),
      (172.4, 274.5, sz + 14.2, 1.7, .6, .5, 0, INK), (179.6, 274.5, sz + 14.2, 1.7, .6, .5, 0, INK)]                                               # closed eyes
random.seed(21)
for (cu, cv, cz, ra, rb, rz) in [(176, 208, sz + 10.5, 13, 15, 10.5)] * 16 + [(176, 229, sz + 11.5, 12.5, 24, 11.5)] * 30 + [(176, 249, sz + 11.5, 12, 13, 11.5)] * 14 + [(176, 269, sz + 10, 9, 9.5, 8)] * 5:
    th, ph = random.uniform(0, 2 * math.pi), random.uniform(.12, 1.25)                # a woolly coat: little tufts all over the top
    gp.append((cu + ra * .93 * math.cos(ph) * math.cos(th), cv + rb * .93 * math.cos(ph) * math.sin(th), cz + rz * .93 * math.sin(ph), random.uniform(2.6, 4.2), random.uniform(2.6, 4.2), random.uniform(1.6, 2.4), 0, random.choice([GD, GD, '#c47848', '#ad6034']), .86))
poly([P(160, 190, sz + .3), P(194, 190, sz + .3), P(194, 290, sz + .3), P(160, 290, sz + .3)], SH, None, 0, .3, 'filter="url(#soft)"')
solids(gp)

box(cu0 + 22, cu1, cv1 - 22, cv1, 8, 60, CO)                                         # south arm
box(cu0, cu0 + 22, cv0, cv1, 8, 78, CO)                                              # back
for i in range(1, n): line(P(cu0, cv0 + 22 + i * cw, 78), P(cu0 + 22, cv0 + 22 + i * cw, 78), '#b39f7e', .9)
for i in range(60):                                                                  # boucle fleck
    v = random.uniform(cv0 + 2, cv1 - 2); z = random.uniform(12, 74); x, y = P(cu0, v, z); out.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="1" fill="#8f7c5c" opacity=".5"/>')

# tripod floor lamp at the south end of the east wall
lu, lv = W - 34, D - 48
for (du, dv) in [(4, -22), (-20, 14), (16, 20)]: line(P(lu + du, lv + dv, 0), P(lu - du * .15, lv - dv * .15, 138), INK, 5); line(P(lu + du, lv + dv, 0), P(lu - du * .15, lv - dv * .15, 138), '#d9a866', 3)
ring(lu, lv, 25, 136, '#ffc46a', INK, 1); cyl(lu, lv, 27, 136, 172, '#6a6058', '#857a6e', 1.1)

# railing along the open west edge: white balusters, oak handrail
poly([P(0, 0, 0), P(0, D, 0), P(0, D, LOW), P(0, 0, LOW)], '#c9b594', INK, 1.2); poly([P(0, D, 0), P(W, D, 0), P(W, D, LOW), P(0, D, LOW)], '#e6d6b8', INK, 1.2)
poly([P(0, 0, -7), P(0, D, -7), P(0, D, LOW), P(0, 0, LOW)], '#b49c78', INK, .8); poly([P(0, D, -7), P(W, D, -7), P(W, D, LOW), P(0, D, LOW)], '#cdb994', INK, .8)   # carpet and subfloor above, the slab below
for k in range(1, 9): line(P(0, D * k / 9, -7), P(0, D * k / 9, LOW), '#8f775a', .7, .5)
for k in range(1, 7): line(P(W * k / 7, D, -7), P(W * k / 7, D, LOW), '#a58c6c', .7, .5)
line(P(0, 0, 7), P(0, D, 7), INK, 4.4); line(P(0, 0, 7), P(0, D, 7), '#fbf4e4', 2.8)
for v in range(0, D + 1, 12):
    post = v % 120 == 0 or v == D - 8
    line(P(0, v, 0), P(0, v, 97), INK, 7 if post else 3.4); line(P(0, v, 0), P(0, v, 97), '#fbf4e4', 5 if post else 2)
line(P(0, 0, 98), P(0, D, 98), INK, 8.5); line(P(0, 0, 98), P(0, D, 98), '#c88a48', 6); line(P(0, 4, 99.5), P(0, D - 4, 99.5), '#e6b678', 1.4, .8)

# ---------------- light, grade, grain ----------------
xs = [P(u, v, z) for u in (X0, W + T) for v in (-T, D) for z in (LOW, H)]
x0, x1 = min(p[0] for p in xs) - 36, max(p[0] for p in xs) + 36; y0, y1 = min(p[1] for p in xs) - 30, max(p[1] for p in xs) + 170
sil = pts([P(X0, -T, H), P(W + T, -T, H), P(W + T, D, H), P(W + T, D, LOW), P(X0, D, LOW), P(X0, -T, LOW)])
FULL = f'x="{x0:.0f}" y="{y0:.0f}" width="{x1 - x0:.0f}" height="{y1 - y0:.0f}"'
def glow(pt, r, g, op): out.append(f'<circle cx="{pt[0]:.0f}" cy="{pt[1]:.0f}" r="{r}" fill="url(#{g})" opacity="{op}" clip-path="url(#room)" style="mix-blend-mode:screen"/>')
out.append(f'<defs><clipPath id="room"><polygon points="{sil}"/></clipPath><radialGradient id="gw"><stop offset="0" stop-color="#ffc98a"/><stop offset="1" stop-color="#ffc98a" stop-opacity="0"/></radialGradient><radialGradient id="gl"><stop offset="0" stop-color="#ff9530"/><stop offset=".5" stop-color="#f07a1c" stop-opacity=".45"/><stop offset="1" stop-color="#f07a1c" stop-opacity="0"/></radialGradient>'
           f'<radialGradient id="bg" cx=".5" cy=".45" r=".75"><stop offset="0" stop-color="#4a2c18"/><stop offset="1" stop-color="#1a0d06"/></radialGradient>'
           f'<filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" seed="4"/><feColorMatrix type="saturate" values="0"/></filter></defs>')
out.append(f'<rect {FULL} fill="#f1b072" opacity=".46" clip-path="url(#room)" style="mix-blend-mode:multiply"/>')
glow(P(W, (wv0 + wv1) / 2, (wz0 + wz1) / 2), 520, 'gw', .5); glow(P(lu, lv, 150), 360, 'gl', .42); glow(P(lu - 40, lv - 24, 0), 230, 'gl', .2); glow(P(W - 15, 13, 128), 70, 'gl', .22)
out.append(f'<polygon points="{sil}" fill="none" stroke="{INK}" stroke-width="4.5" stroke-linejoin="round"/>')
out.append(f'<rect {FULL} filter="url(#grain)" opacity=".2" clip-path="url(#room)" style="mix-blend-mode:soft-light"/>')
gsh = pts([P(-6, 30, -150), P(W + T - 20, 30, -150), P(W + T - 20, D - 6, -150), P(-6, D - 6, -150)])
svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x0:.0f} {y0:.0f} {x1 - x0:.0f} {y1 - y0:.0f}" width="{x1 - x0:.0f}" height="{y1 - y0:.0f}"><polygon points="{gsh}" fill="#0a0502" opacity=".75" filter="url(#softer)"/>' + '\n'.join(out) + '</svg>'
import json
def sil_box(u0, u1, v0, v1, h): return [[round(x - x0, 1), round(y - y0, 1)] for x, y in [P(u0, v0, 0), P(u0, v1, 0), P(u1, v1, 0), P(u1, v1, h), P(u1, v0, h), P(u0, v0, h)]]
hot = [sil_box(26 + i * 80, 106 + i * 80, 0, 28, 202) for i in range(3)] + [sil_box(266, 346, 0, 31, 111)] + [sil_box(W - 30, W, 2 + i * 80, 82 + i * 80, 111) for i in range(5)]
fl = P(W - 15, 13, 127); mg = P(tu0 + 20, tv0 + 22, 58)
q = lambda t: [round(t[0] - x0, 1), round(t[1] - y0, 1)]
extra = {'tv': [q(P(W - 5.1, v, z)) for v, z in [(175, 116), (333, 116), (333, 187), (175, 187)]], 'doodle': q(P(176, 236, 55)), 'pit': q(P(306, 70, 17))}
json.dump({**extra, 'w': round(x1 - x0), 'h': round(y1 - y0), 'hot': hot, 'flame': [round(fl[0] - x0, 1), round(fl[1] - y0, 1)], 'mug': [round(mg[0] - x0, 1), round(mg[1] - y0, 1)]}, open(sys.argv[2], 'w'))
open(sys.argv[1], 'w').write(svg); print(len(svg), round(x1 - x0), round(y1 - y0))
