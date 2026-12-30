/*
 * Searching for the Camel
 * An endless runner starring Atef, with his cat ears, glasses and beard.
 *
 * Everything is drawn in code on a 320x180 canvas, then scaled up with no
 * smoothing. The file runs top to bottom:
 *   1. Settings      4. Scenery        7. Game state and update
 *   2. Pixel tools   5. Text           8. Drawing
 *   3. Sprites       6. Spawning       9. Input, sizing and main loop
 */
(() => {
  'use strict';

  // ---------------------------------------------------------------- 1. Settings

  const W = 320;               // size of the game world in art pixels
  const H = 180;
  const GROUND = 150;          // y of the sand Atef runs on
  const ATEF_X = 46;           // where Atef stays on screen

  const START_SPEED = 118;     // pixels per second
  const TOP_SPEED = 285;       // approached slowly, never passed
  const SPEED_RAMP = 75;       // bigger = slower build-up (seconds)

  const JUMP_HEIGHT = 48;
  const GRAVITY = 1040;
  const JUMP_VELOCITY = Math.sqrt(2 * GRAVITY * JUMP_HEIGHT);
  const JUMP_TIME = (2 * JUMP_VELOCITY) / GRAVITY;
  const FAST_FALL = 3200;      // gravity after pressing Down in mid-air
  const JUMP_BUFFER = 0.13;    // a jump pressed this early still counts on landing

  const HAWK_PACE = 1.15;      // hawks close in a little faster than the ground
  const MIN_JUMP_WINDOW = 0.15; // seconds of slack every jump must allow

  const STAR_POINTS = 10;
  const PIXELS_PER_POINT = 10;
  const HIGH_SCORE_KEY = 'searching-for-the-camel.high-score';

  const STEP = 1 / 120;        // fixed physics step, so every screen plays the same

  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const mod = (a, n) => ((a % n) + n) % n;
  const rand = (lo, hi) => lo + Math.random() * (hi - lo);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];

  // ------------------------------------------------------------- 2. Pixel tools

  function newCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    return { canvas: c, ctx };
  }

  // A small grid of colours to paint sprites on before turning them into a canvas.
  class Grid {
    constructor(w, h) {
      this.w = w;
      this.h = h;
      this.cells = new Array(w * h).fill(null);
    }

    get(x, y) {
      return x < 0 || y < 0 || x >= this.w || y >= this.h ? null : this.cells[y * this.w + x];
    }

    set(x, y, color) {
      x = Math.round(x);
      y = Math.round(y);
      if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.cells[y * this.w + x] = color;
    }

    rect(x, y, w, h, color) {
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, color);
    }

    disc(cx, cy, rx, ry, color) {
      for (let y = Math.floor(cy - ry); y <= cy + ry; y++) {
        for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
          if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) this.set(x, y, color);
        }
      }
    }

    line(x0, y0, x1, y1, size, color) {
      const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
      const off = Math.floor(size / 2);
      for (let i = 0; i <= steps; i++) {
        const x = Math.round(lerp(x0, x1, i / steps));
        const y = Math.round(lerp(y0, y1, i / steps));
        this.rect(x - off, y - off, size, size, color);
      }
    }

    poly(points, color) {
      const ys = points.map((p) => p[1]);
      for (let y = Math.floor(Math.min(...ys)); y <= Math.max(...ys); y++) {
        const hits = [];
        for (let i = 0; i < points.length; i++) {
          const [x0, y0] = points[i];
          const [x1, y1] = points[(i + 1) % points.length];
          const cy = y + 0.01;
          if (y0 <= cy !== y1 <= cy) hits.push(x0 + ((cy - y0) / (y1 - y0)) * (x1 - x0));
        }
        hits.sort((a, b) => a - b);
        for (let i = 0; i + 1 < hits.length; i += 2) {
          for (let x = Math.round(hits[i]); x <= Math.round(hits[i + 1]); x++) this.set(x, y, color);
        }
      }
    }

    stamp(rows, palette, x, y) {
      rows.forEach((row, j) => {
        for (let i = 0; i < row.length; i++) {
          if (palette[row[i]]) this.set(x + i, y + j, palette[row[i]]);
        }
      });
    }

    outline(color) {
      const edge = [];
      for (let y = 0; y < this.h; y++) {
        for (let x = 0; x < this.w; x++) {
          if (this.get(x, y)) continue;
          if (this.get(x - 1, y) || this.get(x + 1, y) || this.get(x, y - 1) || this.get(x, y + 1)) {
            edge.push([x, y]);
          }
        }
      }
      edge.forEach(([x, y]) => this.set(x, y, color));
      return this;
    }

    // Paint one outlined body part and lay it over what is already here.
    part(outlineColor, paint) {
      const layer = new Grid(this.w, this.h);
      paint(layer);
      layer.outline(outlineColor);
      layer.cells.forEach((c, i) => { if (c) this.cells[i] = c; });
      return this;
    }

    // Cut away empty space around the drawing.
    trim() {
      let x0 = this.w, y0 = this.h, x1 = 0, y1 = 0;
      this.cells.forEach((c, i) => {
        if (!c) return;
        const x = i % this.w, y = Math.floor(i / this.w);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x);
        y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      });
      const out = new Grid(x1 - x0 + 1, y1 - y0 + 1);
      for (let y = 0; y < out.h; y++) {
        for (let x = 0; x < out.w; x++) out.set(x, y, this.get(x + x0, y + y0));
      }
      return out;
    }

    toCanvas() {
      const { canvas, ctx } = newCanvas(this.w, this.h);
      this.cells.forEach((c, i) => {
        if (!c) return;
        ctx.fillStyle = c;
        ctx.fillRect(i % this.w, Math.floor(i / this.w), 1, 1);
      });
      canvas.solid = this.cells.map(Boolean); // which pixels count in a collision
      return canvas;
    }
  }

  // ----------------------------------------------------------------- 3. Sprites

  // --- Atef ---

  const INK = '#1c1016';
  const LOOK = {
    k: '#201d26', // cat ears
    e: '#7f7a87', // inside of the ears
    H: '#1d1418', // hair and eyebrows
    i: '#43313a', // hair catching the light
    s: '#c5876a', // skin
    u: '#dca286', // lit skin
    t: '#99604b', // shaded skin
    r: '#d56a62', // rosy cheeks
    G: '#3c3a47', // glasses frame
    L: '#eaf1ee', // lens
    W: '#ffffff', // glare on the lens
    E: '#1c1016', // pupil
    M: '#40251f', // mustache and beard
    o: '#4b1722', // open mouth
    T: '#ec9198', // tongue
    l: '#c4646f', // crease of the tongue
  };
  const SHIRT = { mid: '#2f6650', lit: '#458a6c', dark: '#1f4638', collar: '#d9d3ca', print: '#a9c4b4' };
  const JEANS = { near: '#3f4d78', far: '#2b3556' };
  const SHOE = { near: '#f4efe6', far: '#b8b0ad' };

  // The face carries the glasses, and every pose stamps this same face, so
  // they are always on. Only the ears change: up, or folded back to duck.
  const EARS_UP = [
    '...k................k...',
    '..kkk..............kkk..',
    '..kekk............kkek..',
    '..keekk..........kkeek..',
    '..keeekk.HHHHHH.kkeeek..',
    '..kkeeekHHHiiHHHkeeekk..',
    '..HkkeekHHiiiiHHkkekkH..',
  ];
  const EARS_BACK = [
    '.kkkk..HHHHHHHHHH..kkkk.',
    'keeekkHHHHiiiHHHHHkkeeek',
    '.kkeekkHHiiiiHHHHkkeekk.',
  ];
  const FACE = [
    '..HHHiiiiHHHHHHHHHHHHH..',
    '..HHHHssuuuuuuusssHHHH..',
    '..HHssuuuuuuuuuussssH...',
    '..HHssuuuuuuuuuusssss...',
    '..HtsHHHHHHsssHHHHHHs...',
    '..HtsGGGGGGsssGGGGGGs...',
    '..ttGttttttGsGttttttG...',
    '..GGGLLLLLLGGGLLLLLLG...',
    '.sttGLLLLLLGsGLLLLLLG...',
    '.sttGLLLLLLGuGLLLLLLG...',
    '..tssGGGGGGuuuGGGGGGs...',
    '...srrrrrssuuuusrrrrs...',
    '...ssrrrrssuuuutsrrrs...',
    '...tssssssstttttsssss...',
    '...tsssssMMMMMMMMMsss...',
    '...tssssMMooooooooMMs...',
    '...MtsssMoooooooooMss...',
    '....MtssMoTTTTTTToMs....',
    '....MMMsMoTTTlTTToMM....',
    '.....MMMMMTTTlTTTMM.....',
    '......MMMMTTTlTTTM......',
    '..........TTTTTTT.......',
    '...........TTTTT........',
  ];

  // The Game Over character: black and white, big dark glasses, no joy left.
  const SAD_LOOK = {
    H: '#151515', i: '#3d3d3d', s: '#9c9c9c', u: '#bababa', t: '#737373', G: '#101010',
    L: '#d6d6d6', W: '#ffffff', E: '#101010', m: '#5e5e5e', n: '#333333',
  };
  const SAD_FACE = [
    '.......HHHHHHHHH........',
    '.....HHHHiiiHHHHHH......',
    '....HHHiiiiHHHHHHHH.....',
    '...HHHHHHHHHHHHHHHHH....',
    '...HHHttsssssssttHHH....',
    '..HHHtssuuuuuuusstHHH...',
    '..HHtssuuuuuuuuussttH...',
    '..HHtsstttsssstttsstH...',
    '..HtGGGGGGGssGGGGGGGt...',
    '..tGtttttttGGtttttttG...',
    '.GGGLLLLLLLGGLLLLLLLGs..',
    '..tGLLLLLLLGGLLLLLLLGss.',
    '..tGLLLLLLLGGLLLLLLLGst.',
    '..ttGGGGGGGssGGGGGGGsst.',
    '...tsssssstuutsssssss...',
    '...tssssstsuustssssst...',
    '...ttsssstnttnttssstt...',
    '....ttssssttttssssst....',
    '....ttsssssssssssstt....',
    '....ttssmmmmmmmmsstt....',
    '.....ttnnnnnnnnnntt.....',
    '.....tnsmmmmmmmsnst.....',
    '......ttttssssttt.......',
    '........ttttttt.........',
  ];

  const ATEF_W = 50;
  const ATEF_H = 52;
  const ATEF_ANCHOR = 24;      // sprite column that sits on ATEF_X
  const ATEF_FEET = 50;        // sprite row that rests on the ground

  function paintHead(g, x, y, ears, look) {
    g.part(INK, (h) => {
      h.stamp([...ears, ...FACE], LOOK, x, y);
      const eyes = y + ears.length + 7; // first row of lens below the eyelids
      [x + 5, x + 14].forEach((lens) => {
        if (look === 'blink') {
          h.rect(lens, eyes, 6, 2, LOOK.t);
          h.rect(lens + 1, eyes + 1, 4, 1, LOOK.E);
        } else {
          if (look === 'wide') h.rect(lens, eyes - 1, 6, 1, LOOK.L);
          h.rect(lens + 3, eyes, 2, 2, LOOK.E);
          h.set(lens, eyes, LOOK.W);
        }
      });
    });
  }

  function paintLeg(g, [hx, hy, fx, fy], side) {
    g.part(INK, (l) => {
      l.line(hx, hy, fx, fy - 2, 3, JEANS[side]);
      l.rect(fx - 1, fy - 1, 5, 2, SHOE[side]);
    });
  }

  // `peace` puts two fingers up.
  function paintArm(g, [sx, sy, ex, ey], side, peace) {
    const skin = side === 'near' ? LOOK.u : LOOK.s;
    g.part(INK, (a) => {
      a.line(sx, sy, ex, ey, 2, skin);
      a.rect(ex - 1, ey - 1, 3, 3, skin);
      if (peace) {
        a.rect(ex - 1, ey - 2, 4, 4, skin);
        a.line(ex - 1, ey - 2, ex - 3, ey - 7, 1, skin);
        a.line(ex, ey - 2, ex - 2, ey - 7, 1, skin);
        a.line(ex + 2, ey - 2, ex + 4, ey - 7, 1, skin);
        a.line(ex + 1, ey - 2, ex + 3, ey - 7, 1, skin);
      }
      a.line(sx, sy, lerp(sx, ex, 0.4), lerp(sy, ey, 0.4), 3, side === 'near' ? SHIRT.mid : SHIRT.dark);
    });
  }

  function paintShirt(g, x, y) {
    g.part(INK, (b) => {
      b.rect(x, y + 1, 11, 9, SHIRT.mid);
      b.rect(x + 1, y, 9, 1, SHIRT.mid);
      b.rect(x, y + 1, 2, 8, SHIRT.lit);
      b.rect(x + 9, y + 1, 2, 9, SHIRT.dark);
      b.rect(x + 2, y, 7, 2, SHIRT.collar);
      [2, 4, 5, 7, 8].forEach((dx) => b.set(x + dx, y + 6, SHIRT.print));
    });
  }

  function gray(color) {
    if (!color) return null;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
    const v = Math.round(r * 0.3 + g * 0.59 + b * 0.11).toString(16).padStart(2, '0');
    return `#${v}${v}${v}`;
  }

  function makeAtef(pose) {
    const g = new Grid(ATEF_W, ATEF_H);
    const lift = pose.lift || 0;
    const up = ([a, b, c, d]) => [a, b - lift, c, d - lift];
    if (pose.farArm) paintArm(g, up(pose.farArm), 'far', pose.peace === 'far');
    paintLeg(g, pose.farLeg, 'far');
    if (pose.sad) {
      // Sat down on the sand, looking at nothing.
      paintShirt(g, 19, 39);
      paintLeg(g, pose.nearLeg, 'near');
      paintArm(g, pose.nearArm, 'near');
      g.part(INK, (h) => {
        h.stamp(SAD_FACE, SAD_LOOK, 13, 17);
        [18, 27].forEach((x) => { h.rect(x + 1, 28, 2, 2, SAD_LOOK.E); h.set(x + 3, 27, SAD_LOOK.W); });
      });
      g.cells = g.cells.map(gray);
    } else if (pose.crouch) {
      // Down on all fours, back rounded, chin near the sand.
      paintLeg(g, pose.nearLeg, 'near');
      g.part(INK, (b) => {
        b.disc(15, 40, 8, 6.5, SHIRT.dark);
        b.disc(15, 39, 7.5, 5.5, SHIRT.mid);
        b.disc(13, 37, 4.5, 2.4, SHIRT.lit);
      });
      paintArm(g, pose.nearArm, 'near');
      paintHead(g, 20, 24, EARS_BACK, pose.eyes);
    } else {
      paintLeg(g, pose.nearLeg, 'near');
      paintShirt(g, 19, 34 - lift);
      if (pose.nearArm) paintArm(g, up(pose.nearArm), 'near', pose.peace === 'near');
      paintHead(g, 13, 6 - lift, EARS_UP, pose.eyes);
    }
    return g.toCanvas();
  }

  const idle = (eyes, lift) => makeAtef({
    eyes, lift, peace: 'near',
    farLeg: [27, 44, 27, 50], nearLeg: [22, 44, 21, 50],
    farArm: [30, 38, 32, 43], nearArm: [19, 38, 10, 36],
  });

  const ATEF = {
    run: [
      { lift: 0, farLeg: [23, 44, 16, 48], nearLeg: [26, 44, 30, 50], farArm: [30, 38, 35, 39], nearArm: [19, 38, 14, 41] },
      { lift: 1, farLeg: [24, 43, 21, 47], nearLeg: [25, 43, 24, 50], farArm: [30, 38, 33, 42], nearArm: [19, 38, 18, 43] },
      { lift: 0, farLeg: [26, 44, 30, 50], nearLeg: [23, 44, 16, 48], farArm: [29, 38, 24, 42], nearArm: [20, 38, 28, 41] },
      { lift: 1, farLeg: [25, 43, 24, 50], nearLeg: [24, 43, 21, 47], farArm: [30, 38, 30, 43], nearArm: [19, 38, 22, 43] },
    ].map(makeAtef),
    rise: makeAtef({
      eyes: 'wide', peace: 'far',
      farLeg: [27, 44, 29, 47], nearLeg: [23, 44, 19, 49], farArm: [30, 38, 38, 35], nearArm: [19, 38, 13, 40],
    }),
    fall: makeAtef({
      eyes: 'wide',
      farLeg: [27, 44, 27, 49], nearLeg: [23, 44, 20, 50], farArm: [30, 38, 37, 33], nearArm: [19, 38, 11, 33],
    }),
    duck: [
      { farLeg: [12, 44, 15, 50], nearLeg: [11, 44, 8, 50], nearArm: [19, 43, 19, 49] },
      { farLeg: [12, 44, 9, 50], nearLeg: [12, 44, 14, 50], nearArm: [19, 43, 21, 49] },
    ].map((p) => makeAtef({ ...p, crouch: true })),
    idle: { open: idle('open', 0), sway: idle('open', 1), blink: idle('blink', 0) },
    over: makeAtef({
      sad: true, farLeg: [27, 47, 36, 50], nearLeg: [24, 48, 32, 50], farArm: [30, 42, 34, 46], nearArm: [19, 42, 14, 49],
    }),
  };

  // --- Obstacles ---

  const CACTUS = { ink: '#123c36', dark: '#25714d', mid: '#3c9c57', light: '#7fce72', spine: '#f3f0b8', bloom: '#ff5f8f', bloomLit: '#ffb0c4' };
  const ROCK = { ink: '#33233f', dark: '#65507a', mid: '#8d77a0', light: '#bfaccb' };

  function bloom(g, x, y) {
    g.rect(x - 1, y, 3, 2, CACTUS.bloom);
    g.set(x, y - 1, CACTUS.bloom);
    g.set(x, y, CACTUS.bloomLit);
  }

  function paintBarrel(g, cx, base, r) {
    g.part(CACTUS.ink, (b) => {
      const cy = base - r + 1;
      b.disc(cx, cy, r, r, CACTUS.mid);
      for (let y = Math.floor(cy - r); y <= cy + r; y++) {
        [[-0.62, CACTUS.light], [-0.15, CACTUS.dark], [0.35, CACTUS.light], [0.72, CACTUS.dark]].forEach(([k, c]) => {
          const x = Math.round(cx + k * Math.sqrt(Math.max(0, r * r - (y - cy) ** 2)));
          if (b.get(x, y)) b.set(x, y, c);
        });
      }
      for (let y = Math.round(cy - r) + 3; y < cy + r - 1; y += 3) b.set(cx + 1, y, CACTUS.spine);
      bloom(b, cx, Math.round(cy - r));
    });
  }

  function paintPaddle(g, cx, cy, rx, ry) {
    g.part(CACTUS.ink, (p) => {
      p.disc(cx, cy, rx, ry, CACTUS.dark);
      p.disc(cx - 0.6, cy - 0.6, rx * 0.8, ry * 0.8, CACTUS.mid);
      p.disc(cx - 1.4, cy - 1.8, rx * 0.35, ry * 0.35, CACTUS.light);
      p.set(cx + 1, cy - 2, CACTUS.spine);
      p.set(cx - 1, cy + 1, CACTUS.spine);
      p.set(cx + 2, cy + 2, CACTUS.spine);
    });
  }

  function paintPear(g, x, base) {
    paintPaddle(g, x + 10, base - 5, 5.5, 5.5);
    paintPaddle(g, x + 5, base - 13, 4, 5);
    paintPaddle(g, x + 15, base - 14, 4.2, 5.2);
    g.part(CACTUS.ink, (f) => { bloom(f, x + 4, base - 19); bloom(f, x + 16, base - 20); });
  }

  function paintSaguaro(g, x, base) {
    const tube = (t, cx, y0, y1) => {
      t.disc(cx, y0 + 2, 2.4, 2.4, CACTUS.mid);
      t.rect(cx - 2, y0 + 2, 5, y1 - y0 - 1, CACTUS.mid);
      t.rect(cx - 1, y0 + 1, 1, y1 - y0, CACTUS.light);
      t.rect(cx + 2, y0 + 2, 1, y1 - y0 - 1, CACTUS.dark);
    };
    g.part(CACTUS.ink, (s) => {
      s.rect(x + 3, base - 12, 6, 4, CACTUS.mid);
      s.rect(x + 3, base - 9, 6, 1, CACTUS.dark);
      s.rect(x + 11, base - 16, 6, 4, CACTUS.mid);
      s.rect(x + 11, base - 13, 6, 1, CACTUS.dark);
      tube(s, x + 3, base - 18, base - 11);
      tube(s, x + 17, base - 23, base - 15);
      tube(s, x + 10, base - 26, base);
      s.rect(x + 11, base - 22, 1, 20, CACTUS.dark);
      for (let y = base - 21; y < base - 2; y += 4) s.set(x + 8, y, CACTUS.spine);
      bloom(s, x + 10, base - 26);
    });
  }

  function paintRock(g, points, lit, shade) {
    g.part(ROCK.ink, (r) => {
      r.poly(points, ROCK.mid);
      r.poly(shade, ROCK.dark);
      r.poly(lit, ROCK.light);
    });
  }

  function drawn(w, h, paint) {
    const g = new Grid(w, h);
    paint(g);
    return g.trim().toCanvas();
  }

  const SPRITES = {
    barrel: drawn(24, 24, (g) => paintBarrel(g, 11, 20, 6)),
    pear: drawn(30, 34, (g) => paintPear(g, 4, 30)),
    saguaro: drawn(30, 40, (g) => paintSaguaro(g, 4, 34)),
    grove: drawn(50, 34, (g) => { paintPear(g, 12, 30); paintBarrel(g, 9, 30, 5); paintBarrel(g, 36, 30, 6); }),
    pebble: drawn(24, 20, (g) => paintRock(g,
      [[2, 16], [3, 11], [7, 7], [12, 7], [14, 10], [17, 11], [19, 16]],
      [[4, 11], [7, 8], [11, 8], [9, 11]],
      [[10, 16], [12, 11], [17, 12], [19, 16]])),
    boulder: drawn(34, 28, (g) => paintRock(g,
      [[2, 24], [3, 16], [7, 13], [10, 8], [17, 8], [20, 12], [25, 14], [27, 24]],
      [[4, 17], [8, 13], [11, 9], [16, 9], [13, 14], [9, 17]],
      [[15, 24], [17, 16], [20, 13], [25, 15], [27, 24]])),
    ledge: drawn(48, 28, (g) => {
      paintRock(g,
        [[19, 24], [21, 13], [25, 10], [32, 10], [34, 14], [39, 16], [41, 24]],
        [[22, 14], [26, 11], [31, 11], [28, 15]],
        [[31, 24], [32, 16], [35, 15], [39, 17], [41, 24]]);
      paintRock(g,
        [[2, 24], [3, 18], [8, 14], [15, 14], [18, 17], [23, 19], [25, 24]],
        [[4, 18], [9, 15], [14, 15], [11, 18]],
        [[14, 24], [17, 18], [23, 20], [25, 24]]);
    }),
  };

  // --- Hawk ---

  const HAWK_PALETTE = {
    b: '#6e3a35', d: '#4a2430', l: '#9c5a45', c: '#f7dcae', s: '#c98a62',
    y: '#ffc23d', o: '#e08a1e', w: '#fff4d6', k: '#1c1838', r: '#c4473a', t: '#8a332f',
  };
  const HAWK_INK = '#2a1424';
  const HAWK_BODY = [
    '....bbbbb.................',
    '..bbbbbbbbbbb.............',
    '.bkkbbbbbbbbbbbbb.....rrrr',
    'yywkbbbbbbbbbbbbbbbbrrrtrr',
    'yo.ccbbbbbbbbbbbbbbrrtrrrt',
    '.o.cccsccsccsbbbbbbbrrrtrr',
    '....cccsccsccscbbb....rrrr',
    '......ccccccccc...........',
    '.........y..y.............',
    '........yy.yy.............',
  ];

  // One wing outline per flap frame, measured from the shoulder. `lift` bobs the body.
  const HAWK_FLAPS = [
    { lift: 0, wing: [[-4, 0], [-1, -8], [6, -14], [15, -16], [12, -12], [15, -11], [11, -8], [13, -6], [9, -4], [6, 0]] },
    { lift: 1, wing: [[-4, 0], [0, -5], [8, -8], [19, -8], [15, -5], [17, -3], [12, -2], [13, 0], [7, 1]] },
    { lift: 3, wing: [[-4, -1], [6, -1], [13, 3], [18, 8], [13, 7], [13, 9], [8, 6], [7, 8], [0, 4]] },
    { lift: 1, wing: [[-4, 0], [0, -5], [8, -8], [19, -8], [15, -5], [17, -3], [12, -2], [13, 0], [7, 1]] },
  ];
  const HAWK_W = 34;
  const HAWK_H = 34;
  const HAWK = HAWK_FLAPS.map(({ lift, wing }) => {
    const g = new Grid(HAWK_W, HAWK_H);
    const y = 22 - lift;
    const paintWing = (dx, fill, tip) => g.part(HAWK_INK, (p) => {
      p.poly(wing.map(([px, py]) => [13 + dx + px, y + 3 + py]), tip);
      p.poly(wing.map(([px, py]) => [13 + dx + px * 0.72, y + 3 + py * 0.72]), fill);
    });
    paintWing(-3, HAWK_PALETTE.d, HAWK_PALETTE.d);
    g.part(HAWK_INK, (b) => b.stamp(HAWK_BODY, HAWK_PALETTE, 2, y));
    paintWing(2, HAWK_PALETTE.l, HAWK_PALETTE.d);
    return g.toCanvas();
  });

  // --- Star and camel ---

  const STAR_ROWS = [
    ['....y....', '...yyy...', '...ywy...', 'yyywwyyyy', '.yywyyyo.', '..yyyyo..', '..yyyoo..', '.yyo.ooo.', '.oo...oo.'],
    ['....y....', '...yy....', '...ywy...', '..ywwyyo.', '..ywyyo..', '...yyo...', '..yyyoo..', '..yo.oo..', '..o...o..'],
    ['....y....', '....y....', '....y....', '....w....', '....y....', '....y....', '....o....', '....o....', '....o....'],
  ];
  const STAR = [0, 1, 2, 1].map((i) => {
    const g = new Grid(11, 11);
    g.part('#8a3b12', (s) => s.stamp(STAR_ROWS[i], { y: '#ffd52e', w: '#fffbe0', o: '#f79a1c' }, 1, 1));
    return g.toCanvas();
  });

  // Stars are a treat, so they can be caught from slightly further away.
  const STAR_REACH = { width: 15, height: 15, solid: new Array(15 * 15).fill(true) };

  const CAMEL_ROWS = [
    '.................aa...',
    '.......aaa......aaaaa.',
    '......aaaaa.....aaaaaa',
    '.....aaaaaaa....aaa...',
    '....aaaaaaaaa...aaa...',
    '..aaaaaaaaaaaa.aaaa...',
    '.aaaaaaaaaaaaaaaaa....',
    'a.aaaaaaaaaaaaaaa.....',
    'a.aaaaaaaaaaaaa.......',
    '..aaa.......aaa.......',
  ];
  const CAMEL_LEGS = [
    ['..a.a.......a.a.......', '..a.a.......a..a......', '.a...a.....a...a......', '.a...a.....a....a.....'],
    ['..aaa.......aaa.......', '...aa.......aa........', '...aa........aa.......', '...a.a.......aa.......'],
  ];
  const CAMEL = CAMEL_LEGS.map((legs) => {
    const g = new Grid(22, 14);
    g.stamp([...CAMEL_ROWS, ...legs], { a: '#a5604f' }, 0, 0);
    return g.toCanvas();
  });

  // ----------------------------------------------------------------- 4. Scenery

  // Fixed random numbers, so the desert looks the same every time.
  function seeded(seed) {
    let a = seed;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const SKY = (() => {
    const { canvas, ctx } = newCanvas(W, GROUND);
    const bands = ['#3fa9b8', '#5cb9bd', '#7cc8c0', '#9fd5c1', '#c3dfbf', '#e3e5bb', '#f8e3b1', '#fdd6a0'];
    const size = 17;
    bands.forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, i * size, W, GROUND);
      if (!i) return;
      // A dithered seam between two sky colours.
      for (let x = 0; x < W; x += 4) {
        ctx.fillRect(x, i * size - 2, 2, 1);
        ctx.fillRect(x + 2, i * size - 4, 1, 1);
      }
    });
    const sun = new Grid(40, 40);
    sun.disc(20, 20, 17, 17, '#fff0b8');
    sun.disc(20, 20, 13.5, 13.5, '#fffbe2');
    ctx.drawImage(sun.toCanvas(), 262, 34);
    return canvas;
  })();

  // One repeating strip of sand dunes. `top` remembers the height of each column.
  function makeDunes(width, height, base, dunes, colors) {
    const { canvas, ctx } = newCanvas(width, height);
    const top = new Array(width).fill(height - base);
    ctx.fillStyle = colors.lit;
    ctx.fillRect(0, height - base, width, base);
    dunes.forEach(({ x, peak, left, right }) => {
      for (let d = -left; d <= right; d++) {
        const u = 1 - Math.abs(d) / (d < 0 ? left : right);
        const rise = d < 0 ? u * u * (3 - 2 * u) : Math.pow(u, 1.5);
        const h = base + Math.round((peak - base) * rise);
        const col = mod(x + d, width);
        top[col] = Math.min(top[col], height - h);
        for (let y = height - h; y < height; y++) {
          const below = y - (height - peak);
          const ridge = below * 0.5 + Math.sin(below / 5) * 3.5;
          const depth = y - (height - h);
          const shaded = d > ridge && depth < (right - d) * 0.6; // thins out to a point
          ctx.fillStyle = shaded ? colors.shade : depth < 1 ? colors.edge : colors.lit;
          ctx.fillRect(col, y, 1, 1);
        }
      }
    });
    return { canvas, top, width, height };
  }

  const FAR_DUNES = makeDunes(640, 50, 20, [
    { x: 40, peak: 36, left: 120, right: 90 }, { x: 330, peak: 40, left: 130, right: 100 },
    { x: 520, peak: 34, left: 110, right: 110 }, { x: 180, peak: 47, left: 110, right: 80 },
    { x: 440, peak: 43, left: 90, right: 70 }, { x: 610, peak: 42, left: 100, right: 80 },
  ], { lit: '#f3c199', edge: '#fcd8ae', shade: '#e2a486' });

  const NEAR_DUNES = makeDunes(720, 26, 5, [
    { x: 100, peak: 14, left: 120, right: 110 }, { x: 380, peak: 13, left: 150, right: 120 },
    { x: 620, peak: 15, left: 130, right: 110 }, { x: 250, peak: 22, left: 110, right: 80 },
    { x: 500, peak: 19, left: 100, right: 70 }, { x: 10, peak: 20, left: 90, right: 70 },
  ], { lit: '#eeb173', edge: '#f8cb8e', shade: '#d18f5c' });

  const SAND = (() => {
    const width = 640;
    const { canvas, ctx } = newCanvas(width, H - GROUND);
    const rnd = seeded(7);
    const dot = (x, y, w, h, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
      if (x + w > width) ctx.fillRect(x - width, y, w, h);
    };
    dot(0, 0, width, H - GROUND, '#f2c36e');
    dot(0, 0, width, 1, '#a8663c');
    dot(0, 1, width, 2, '#fbdc92');
    dot(0, 20, width, 10, '#e9b35f');
    for (let i = 0; i < 150; i++) {
      const y = 4 + Math.floor(rnd() * 25);
      const len = 3 + Math.floor(rnd() * (4 + y * 0.6));
      const x = Math.floor(rnd() * width);
      dot(x, y, len, 1, '#d99a4e');
      dot(x + 1, y + 1, len, 1, '#fbdc92');
    }
    for (let i = 0; i < 46; i++) {
      const x = Math.floor(rnd() * width);
      const y = 5 + Math.floor(rnd() * 22);
      dot(x, y, 2, 2, '#a8707a');
      dot(x, y, 1, 1, '#d8aeb0');
    }
    for (let i = 0; i < 14; i++) {
      const x = Math.floor(rnd() * width);
      const y = 7 + Math.floor(rnd() * 18);
      dot(x, y - 3, 1, 4, '#8f8a45');
      dot(x + 2, y - 4, 1, 5, '#a9a352');
      dot(x + 4, y - 2, 1, 3, '#8f8a45');
    }
    return canvas;
  })();

  const CLOUDS = [
    [[14, 12, 9, 6], [26, 9, 11, 9], [39, 13, 9, 5]],
    [[10, 12, 7, 5], [20, 10, 9, 7]],
    [[12, 13, 10, 5], [26, 11, 9, 7], [38, 8, 10, 9], [52, 13, 10, 5]],
  ].map((puffs) => {
    const g = new Grid(66, 20);
    puffs.forEach(([x, y, rx, ry]) => g.disc(x, y, rx, ry, '#d9ebdc'));
    puffs.forEach(([x, y, rx, ry]) => g.disc(x - 0.5, y - 1.8, rx - 0.5, ry - 0.8, '#fffdf0'));
    g.rect(0, 16, 66, 4, null);
    return g.trim().toCanvas();
  });
  const CLOUD_SPAN = 460;
  const CLOUD_SPOTS = [
    { art: 0, x: 20, y: 34, pace: 0.05 }, { art: 1, x: 150, y: 22, pace: 0.035 },
    { art: 2, x: 250, y: 46, pace: 0.06 }, { art: 1, x: 370, y: 60, pace: 0.075 },
  ];

  // -------------------------------------------------------------------- 5. Text

  // A 5x7 pixel alphabet. Each letter is seven rows, written as two hex digits.
  const FONT = {
    A: '0E11111F111111', B: '1E11111E11111E', C: '0E11101010110E', D: '1E11111111111E',
    E: '1F10101E10101F', F: '1F10101E101010', G: '0E11101711110E', H: '1111111F111111',
    I: '0E04040404040E', J: '0702020202120C', K: '11121418141211', L: '1010101010101F',
    M: '111B1515111111', N: '11191513111111', O: '0E11111111110E', P: '1E11111E101010',
    Q: '0E11111115120D', R: '1E11111E141211', S: '0F10100E01011E', T: '1F040404040404',
    U: '1111111111110E', V: '11111111110A04', W: '11111115151B11', X: '11110A040A1111',
    Y: '11110A04040404', Z: '1F01020408101F',
    0: '0E11131519110E', 1: '040C040404040E', 2: '0E11010608101F', 3: '1E01010E01011E',
    4: '02060A121F0202', 5: '1F101E0101110E', 6: '0608101E11110E', 7: '1F010204080808',
    8: '0E11110E11110E', 9: '0E11110F01020C',
    '.': '00000000000C0C', '!': '04040404040004', '+': '0004041F040400', ':': '000C0C000C0C00',
    '/': '01010204081010', '-': '0000001F000000', "'": '04040800000000',
    t: '08081C08080906', e: '00000E111F100E', f: '0609081C080808', // for the name tag
    '^': '040E1504040404', _: '04040404150E04', // drawn as up and down arrows
  };

  const textWidth = (text, scale = 1) => (text.length * 6 - 1) * scale;

  const textCache = new Map();
  function textSprite(text, color, scale, outline) {
    const key = [text, color, scale, outline].join('|');
    let sprite = textCache.get(key);
    if (sprite) return sprite;
    if (textCache.size > 240) textCache.clear();
    const pad = outline ? scale : 0;
    const { canvas, ctx } = newCanvas(textWidth(text, scale) + pad * 2, 7 * scale + pad * 2 + (outline ? scale : 0));
    const write = (dx, dy, fill) => {
      ctx.fillStyle = fill;
      [...text].forEach((ch, i) => {
        const rows = FONT[ch];
        if (!rows) return;
        for (let y = 0; y < 7; y++) {
          const bits = parseInt(rows.slice(y * 2, y * 2 + 2), 16);
          for (let x = 0; x < 5; x++) {
            if (bits & (16 >> x)) ctx.fillRect(pad + dx + (i * 6 + x) * scale, pad + dy + y * scale, scale, scale);
          }
        }
      });
    };
    if (outline) {
      for (let dy = -1; dy <= 2; dy++) for (let dx = -1; dx <= 1; dx++) write(dx * scale, dy * scale, outline);
    }
    write(0, 0, color);
    sprite = { canvas, pad };
    textCache.set(key, sprite);
    return sprite;
  }

  // The Game Over line, "هي فين الفرحه". Arabic letters join up, so the whole
  // phrase is one picture: a row of pixels per string, as hex digits.
  const WHERE_IS_THE_JOY = drawn(133, 25, (g) => [
    '000000000700000000000380000000000', '000000000701820000000380000000000',
    '000000000703860000000380000000000', '0000000000038e0000000000000000000',
    '020000000003ce0038000000000000300', '0600000007038e0038000380000000780',
    '060000000f838e00380407c00000007c0', '1e01c0000fc38e00000c07c00000007e0',
    '3e07f00019c38e00008c0ce0000000ff0', '660ff8001ec38e0000fe0f60000601df0',
    'e6007c031fc38e0081fe0fe0001f019b8', 'fe001f078fc38e0181fe07e0103f81138',
    'ffffffc7ffff8e0100f7ffe0107ffff18', 'fbffffc3ffff8e010063ffe030f1ffff8',
    '33ffffc1ffff8c030063ffe020f9ffff8', '01ffffc1ffff8c038063ffc020fcff9f0',
    '0000000180000803c1c00000707e00030', '0000000380000001ffc000007c1e00000',
    '000001cf00000001ff8000003ffc00000', '000001ff00000000ff39c0003ff800000',
    '000000fe000000003c39c0001fe000000', '0000007c000000000039c000000000000',
    '0000000000000000000000001ce000000', '0000000000000000000000001ce000000',
    '0000000000000000000000001ce000000',
  ].forEach((row, y) => [...row].forEach((digit, i) => {
    for (let b = 0; b < 4; b++) if (parseInt(digit, 16) & (8 >> b)) g.set(i * 4 + b, y, '#ffe9bd');
  })));

  // ---------------------------------------------------------------- 6. Spawning

  const groundType = (art, from) => ({
    art: SPRITES[art],
    from, // seconds into the run before it can appear
    width: SPRITES[art].width,
  });
  const GROUND_TYPES = [
    groundType('barrel', 0),
    groundType('pebble', 0),
    groundType('pear', 6),
    groundType('boulder', 6),
    groundType('saguaro', 14),
    groundType('ledge', 18),
    groundType('grove', 24),
  ];

  // `birds` lists each hawk as [offset, height of its belly above the ground].
  // The low hawk skims just over Atef's hair when he ducks.
  const flyType = (birds, from) => ({
    birds, from, flies: true, width: HAWK_W + Math.max(...birds.map((b) => b[0])),
  });
  const HAWK_TYPES = [
    flyType([[0, 30]], 11),
    flyType([[0, 30], [9, 54]], 40), // a pair, one above the other: ducking is the only way
  ];

  // Collisions compare the drawings themselves, so the maths below also works
  // from the drawings. For each sprite column: its lowest and highest solid row.
  function columns(sprites) {
    return Array.from({ length: sprites[0].width }, (_, x) => {
      let low = -1;
      let high = Infinity;
      sprites.forEach(({ width, height, solid }) => {
        for (let y = 0; y < height; y++) {
          if (!solid[y * width + x]) continue;
          low = Math.max(low, y);
          high = Math.min(high, y);
        }
      });
      return { low, high, used: low >= 0 };
    });
  }
  const RUN_COLUMNS = columns(ATEF.run);
  const AIR_COLUMNS = columns([ATEF.rise, ATEF.fall]);
  const ATEF_FRONT = RUN_COLUMNS.reduce((last, c, x) => (c.used ? x : last), 0);

  // As an obstacle slides past, `shift` counts the pixels its left edge has
  // moved beyond Atef's. This lists how high his feet must be at each shift.
  function clearances(art, atef) {
    const tops = columns([art]);
    const needs = [];
    for (let shift = 1 - ATEF_W; shift < art.width; shift++) {
      let need = 0;
      atef.forEach((mine, x) => {
        const theirs = tops[x + shift];
        if (mine.used && theirs && theirs.used) need = Math.max(need, mine.low - ATEF_FEET + art.height - theirs.high);
      });
      if (need > 0) needs.push([shift, need]);
    }
    return needs;
  }
  GROUND_TYPES.forEach((type) => {
    type.onFoot = clearances(type.art, RUN_COLUMNS);
    type.inAir = clearances(type.art, AIR_COLUMNS);
  });

  const riseTime = (height) => (JUMP_VELOCITY - Math.sqrt(2 * GRAVITY * Math.max(0, JUMP_HEIGHT - height))) / GRAVITY;

  // The earliest and latest moments to jump and still clear this obstacle, in
  // seconds from when its left edge lines up with Atef's.
  function jumpSpan(type, speed) {
    let earliest = -Infinity;
    let latest = Infinity;
    const limit = (shift, rise) => {
      latest = Math.min(latest, shift / speed - rise);
      earliest = Math.max(earliest, (shift + 1) / speed - JUMP_TIME + rise);
    };
    type.onFoot.forEach(([shift]) => limit(shift, 0));
    type.inAir.forEach(([shift, need]) => limit(shift, need < JUMP_HEIGHT ? riseTime(need) : Infinity));
    return { earliest, latest };
  }

  function jumpWindow(type, speed) {
    const { earliest, latest } = jumpSpan(type, speed);
    return latest - earliest;
  }

  // The shortest time between two obstacles that still leaves room to finish
  // the last move, react, and make the next one.
  function minimumGap(before, after, speed, difficulty) {
    const recover = before.flies ? (before.width + ATEF_W) / (speed * HAWK_PACE) : JUMP_TIME;
    const windUp = after.flies ? 0.05 : Math.max(0, -ATEF_FRONT / speed - jumpSpan(after, speed).latest);
    return recover + windUp + lerp(0.7, 0.3, difficulty);
  }

  function pickType(speed, seconds, hawksInARow) {
    if (hawksInARow < 2 && Math.random() < 0.32) {
      const hawks = HAWK_TYPES.filter((t) => seconds >= t.from);
      if (hawks.length) return pick(hawks);
    }
    return pick(GROUND_TYPES.filter((t) => seconds >= t.from && jumpWindow(t, speed) >= MIN_JUMP_WINDOW));
  }

  function planNext(before) {
    const g = game;
    g.hawkRun = before && before.flies ? g.hawkRun + 1 : 0;
    const type = pickType(g.speed, g.seconds, g.hawkRun);
    const difficulty = (g.speed - START_SPEED) / (TOP_SPEED - START_SPEED);
    const spare = Math.pow(Math.random(), 1.5) * lerp(1.3, 0.9, difficulty);
    g.next = { type, gap: before ? minimumGap(before, type, g.speed, difficulty) + spare : 0 };
  }

  function trySpawn() {
    const g = game;
    const { type, gap } = g.next;
    const startX = W + 6;
    const pace = type.flies ? HAWK_PACE : 1;
    const travel = (startX - (ATEF_X - ATEF_ANCHOR + ATEF_FRONT)) / (g.speed * pace);
    const arrival = g.seconds + travel;
    if (arrival < g.lastArrival + gap) return;

    const x = Math.floor(g.distance) + startX;
    g.obstacles.push({ type, x, phase: Math.random() * 4 });
    g.lastArrival = arrival;
    planNext(type);
    placeStars(type, x);
  }

  function placeStars(type, x) {
    const g = game;
    const add = (sx, height) => g.stars.push({ x: Math.round(sx), y: GROUND - height, phase: Math.random() * 4 });
    const roll = Math.random();
    if (roll < 0.33) {
      if (type.flies) {
        // Low stars for ducking through, timed to meet Atef under the hawk.
        const meet = ATEF_X + 6 + g.distance + (g.lastArrival - g.seconds) * g.speed;
        [0, 13, 26].forEach((dx) => add(meet + dx, 8));
      } else {
        // An arc that traces the ideal jump over this obstacle.
        const middle = x + type.width / 2;
        [-0.15, 0, 0.15].forEach((t) => add(middle + t * g.speed, JUMP_HEIGHT - (GRAVITY * t * t) / 2 + 20));
      }
    } else if (roll < 0.68) {
      // A treat on the open sand before the next obstacle.
      const middle = x + g.speed * (g.next.gap / 2 + 0.08);
      if (g.next.gap > 1.95 && Math.random() < 0.5) add(middle, 62);
      else [-14, 0, 14].forEach((dx) => add(middle + dx, 14));
    }
  }

  // --------------------------------------------------- 7. Game state and update

  function loadHighScore() {
    try {
      return Math.max(0, parseInt(localStorage.getItem(HIGH_SCORE_KEY), 10) || 0);
    } catch (e) {
      return 0; // storage can be blocked, and the game should still run
    }
  }

  function saveHighScore(value) {
    try {
      localStorage.setItem(HIGH_SCORE_KEY, String(value));
    } catch (e) { /* the score still counts until the page closes */ }
  }

  const statusLine = document.getElementById('status');
  let highScore = loadHighScore();
  let state = 'start';         // start, running, paused or over
  let clock = 0;               // keeps ticking on every screen, for idle animation
  let stateClock = 0;          // seconds since the state last changed
  let game;

  const camel = { x: 0, away: 0 };

  function setState(next) {
    state = next;
    stateClock = 0;
  }

  function resetGame() {
    game = {
      seconds: 0,
      distance: 0,
      speed: START_SPEED,
      bonus: 0,
      starCount: 0,
      height: 0,               // Atef's feet above the ground
      velocity: 0,
      jumpWanted: 0,
      diving: false,           // Down was pressed in mid-air
      stride: 0,
      obstacles: [],
      stars: [],
      dust: [],
      popups: [],
      lastArrival: 0,
      hawkRun: 0,
      next: null,
      newRecord: false,
    };
    planNext(null);
    camel.x = 169;
    camel.away = 0;
  }

  const score = () => Math.floor(game.distance / PIXELS_PER_POINT) + game.bonus;
  const airborne = () => game.height > 0 || game.velocity > 0;
  const ducking = () => (keys.duck || clock < keys.duckUntil) && !airborne();

  function startRun() {
    resetGame();
    keys.duckUntil = 0;
    statusLine.textContent = '';
    setState('running');
  }

  function endRun() {
    const final = score();
    game.newRecord = final > highScore;
    if (game.newRecord) {
      highScore = final;
      saveHighScore(final);
    }
    statusLine.textContent = `Game over. Score ${final}. High score ${highScore}.`;
    setState('over');
  }

  function puff(x, y, count, colors, spread, lift) {
    for (let i = 0; i < count; i++) {
      const life = rand(0.25, 0.5);
      game.dust.push({ x, y, vx: rand(-spread, spread), vy: rand(-lift, 0), life, full: life, color: pick(colors) });
    }
  }
  const SAND_DUST = ['#fbdc92', '#d99a4e', '#fff0c4'];

  // Where each sprite sits on screen. Drawing and collisions both use these, so
  // what you see is exactly what can hit you.
  const atefAt = () => ({
    art: atefSprite(), x: ATEF_X - ATEF_ANCHOR, y: Math.round(GROUND + 1 - ATEF_FEET - game.height),
  });
  function obstacleAt(o) {
    if (!o.type.flies) {
      return [{ art: o.type.art, x: o.x - Math.floor(game.distance), y: GROUND + 2 - o.type.art.height }];
    }
    return o.type.birds.map(([dx, belly], i) => ({
      art: HAWK[Math.floor(clock * 9 + o.phase + i * 2) % 4],
      x: Math.round(o.x - game.distance) + dx,
      y: GROUND - belly - 32,
    }));
  }

  // True when at least one solid pixel of each drawing lands on the same spot.
  function touching(a, b) {
    const left = Math.max(a.x, b.x);
    const right = Math.min(a.x + a.art.width, b.x + b.art.width);
    const top = Math.max(a.y, b.y);
    const bottom = Math.min(a.y + a.art.height, b.y + b.art.height);
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        if (a.art.solid[(y - a.y) * a.art.width + x - a.x] && b.art.solid[(y - b.y) * b.art.width + x - b.x]) return true;
      }
    }
    return false;
  }

  function moveAtef(dt) {
    const g = game;
    g.jumpWanted = Math.max(0, g.jumpWanted - dt);
    if (g.jumpWanted > 0 && !airborne()) {
      g.jumpWanted = 0;
      g.velocity = JUMP_VELOCITY;
      g.diving = false;
      keys.duckUntil = 0;
      puff(g.distance + ATEF_X - 4, GROUND, 4, SAND_DUST, 25, 20);
    }
    if (airborne()) {
      const pull = g.diving ? FAST_FALL : GRAVITY;
      g.height += g.velocity * dt - (pull * dt * dt) / 2;
      g.velocity -= pull * dt;
      if (g.height <= 0 && g.velocity <= 0) {
        g.height = 0;
        g.velocity = 0;
        puff(g.distance + ATEF_X, GROUND, 6, SAND_DUST, 40, 25);
      }
    }
  }

  function moveDust(dt) {
    game.dust.forEach((d) => {
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vy += 60 * dt;
      d.life -= dt;
    });
    game.dust = game.dust.filter((d) => d.life > 0);
    game.popups.forEach((p) => { p.age += dt; });
    game.popups = game.popups.filter((p) => p.age < 0.7);
  }

  function moveCamel(dt) {
    if (camel.away > 0) {
      camel.away -= dt;
      if (camel.away <= 0) camel.x = W + 4;
      return;
    }
    // Strolls the same way as Atef, so it always slips out of reach.
    camel.x -= (game.speed * 0.12 - 5) * dt;
    if (camel.x < -26) camel.away = rand(10, 24);
  }

  function update(dt) {
    clock += dt;
    stateClock += dt;
    if (state === 'over') {
      // Let Atef drop back to the sand if he was hit in mid-air.
      if (game.height > 0) {
        game.velocity -= GRAVITY * dt;
        game.height = Math.max(0, game.height + game.velocity * dt);
      }
      moveDust(dt);
    }
    if (state !== 'running') return;

    const g = game;
    g.seconds += dt;
    g.speed = lerp(TOP_SPEED, START_SPEED, Math.exp(-g.seconds / SPEED_RAMP));
    g.distance += g.speed * dt;

    const strideBefore = Math.floor(g.stride);
    g.stride += dt * lerp(11, 19, (g.speed - START_SPEED) / (TOP_SPEED - START_SPEED));
    if (!airborne() && Math.floor(g.stride) !== strideBefore && strideBefore % 2) {
      puff(g.distance + ATEF_X - 9, GROUND, 1, SAND_DUST, 12, 16);
    }

    moveAtef(dt);
    trySpawn();
    g.obstacles.forEach((o) => {
      if (o.type.flies) o.x -= g.speed * (HAWK_PACE - 1) * dt;
    });
    g.obstacles = g.obstacles.filter((o) => o.x - g.distance > -60);
    moveDust(dt);
    moveCamel(dt);

    const me = atefAt();
    g.stars = g.stars.filter((s) => {
      const x = Math.round(s.x - g.distance);
      if (!touching(me, { art: STAR_REACH, x: x - 7, y: s.y - 7 })) return x > -12;
      g.bonus += STAR_POINTS;
      g.starCount += 1;
      // Stars caught close together share one label: +10, +20, +30.
      const recent = g.popups[g.popups.length - 1];
      if (recent && recent.age < 0.4) Object.assign(recent, { points: recent.points + STAR_POINTS, x: s.x, age: 0 });
      else g.popups.push({ x: s.x, y: me.y - 18, age: 0, points: STAR_POINTS });
      puff(s.x, s.y, 7, ['#ffd52e', '#fffbe0', '#f79a1c'], 60, 50);
      return false;
    });

    if (g.obstacles.some((o) => obstacleAt(o).some((part) => touching(me, part)))) endRun();
  }

  // ----------------------------------------------------------------- 8. Drawing

  const scene = newCanvas(W, H);
  const ctx = scene.ctx;

  function drawText(text, x, y, { color = '#fff4d6', scale = 1, align = 'left', outline = null } = {}) {
    const { canvas, pad } = textSprite(text, color, scale, outline);
    const width = textWidth(text, scale);
    const left = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;
    ctx.drawImage(canvas, Math.round(left) - pad, Math.round(y) - pad);
  }

  function drawStrip(strip, offset, y) {
    const start = -Math.floor(mod(offset, strip.width));
    for (let x = start; x < W; x += strip.width) ctx.drawImage(strip.canvas || strip, x, y);
  }

  function drawBackdrop() {
    const travelled = game.distance;
    ctx.drawImage(SKY, 0, 0);
    CLOUD_SPOTS.forEach(({ art, x, y, pace }) => {
      const drift = travelled * pace + clock * 1.5;
      ctx.drawImage(CLOUDS[art], Math.round(mod(x - drift, CLOUD_SPAN)) - 70, y);
    });

    const farOffset = Math.floor(travelled * 0.12);
    const farY = GROUND - FAR_DUNES.height;
    if (camel.away <= 0) {
      const x = Math.round(camel.x);
      const crest = FAR_DUNES.top[mod(x + 9 + farOffset, FAR_DUNES.width)];
      ctx.drawImage(CAMEL[Math.floor(clock * 2.5) % 2], x, farY + crest - 12);
    }
    drawStrip(FAR_DUNES, farOffset, farY);
    drawStrip(NEAR_DUNES, travelled * 0.32, GROUND - NEAR_DUNES.height);
    drawStrip(SAND, travelled, GROUND);
  }

  function atefSprite() {
    const g = game;
    if (state === 'over') return ATEF.over;
    if (state === 'start') {
      const beat = clock % 3.2;
      if (beat > 3.05) return ATEF.idle.blink;
      return Math.floor(clock * 1.6) % 2 ? ATEF.idle.sway : ATEF.idle.open;
    }
    if (airborne()) return g.velocity > 0 ? ATEF.rise : ATEF.fall;
    if (ducking()) return ATEF.duck[Math.floor(g.stride) % 2];
    return ATEF.run[Math.floor(g.stride) % 4];
  }

  // A label that follows Atef. It is not part of his drawing, so it can never
  // cause a hit. While he ducks it hangs over his back, below the hawks.
  const NAME = 'Atef';
  function drawNameTag(me) {
    const w = textWidth(NAME) + 6;
    let x = ATEF_X + 1 - Math.floor(w / 2);
    let y = me.y - 9;
    let tip = ATEF_X;
    if (me.art === ATEF.over) {
      y += 12; // he is sitting down
    } else if (ATEF.duck.includes(me.art)) {
      x = ATEF_X - 6 - w;
      y = GROUND - 29;
      tip = ATEF_X - 11;
    }
    ctx.fillStyle = '#2b1b2e';
    ctx.fillRect(x + 1, y, w - 2, 11);
    ctx.fillRect(x, y + 1, w, 9);
    ctx.fillRect(tip - 1, y + 11, 3, 1);
    ctx.fillRect(tip, y + 12, 1, 1);
    drawText(NAME, x + 3, y + 2, { color: '#ffcf3f' });
  }

  function drawActors() {
    const g = game;
    const camera = Math.floor(g.distance);

    g.stars.forEach((s) => {
      const bob = Math.round(Math.sin(clock * 4 + s.phase) * 1.2);
      ctx.drawImage(STAR[Math.floor(clock * 7 + s.phase) % 4], s.x - camera - 5, s.y - 5 + bob);
    });

    g.obstacles.filter((o) => !o.type.flies).forEach((o) => {
      obstacleAt(o).forEach(({ art, x, y }) => ctx.drawImage(art, x, y));
    });

    // A soft shadow shows how high Atef is.
    const shrink = Math.round(g.height / 9);
    ctx.fillStyle = 'rgba(122, 66, 38, 0.35)';
    ctx.fillRect(ATEF_X - 9 + shrink, GROUND + 1, 20 - shrink * 2, 2);

    const me = atefAt();
    if (state !== 'over') drawNameTag(me);
    ctx.drawImage(me.art, me.x, me.y);

    g.obstacles.filter((o) => o.type.flies).forEach((o) => {
      obstacleAt(o).forEach(({ art, x, y }) => {
        ctx.drawImage(art, x, y);
        ctx.fillRect(x + 6, GROUND + 1, 16, 1);
      });
    });

    if (state === 'over') drawNameTag(me); // on top, so the hawk that hit him can't hide it

    g.dust.forEach((d) => {
      const size = d.life > d.full / 2 ? 2 : 1;
      ctx.fillStyle = d.color;
      ctx.fillRect(Math.round(d.x - g.distance), Math.round(d.y) - size, size, size);
    });
    g.popups.forEach((p) => {
      drawText(`+${p.points}`, p.x - camera, p.y - p.age * 22, { color: '#ffe14d', outline: '#6b2a12', align: 'center' });
    });
  }

  const HUD = { color: '#10293a' };
  const pad5 = (n) => String(n).padStart(5, '0');

  function drawHud() {
    drawText(`SCORE ${pad5(score())}`, 8, 8, HUD);
    drawText(`HIGH ${pad5(Math.max(highScore, score()))}`, W - 8, 8, { ...HUD, align: 'right' });
    ctx.drawImage(STAR[0], W / 2 - 16, 6);
    drawText(String(game.starCount), W / 2 - 1, 8, HUD);
  }

  const blinkOn = () => clock % 1.1 < 0.75;
  const action = () => (usingTouch ? 'TAP' : 'PRESS SPACE');

  function drawStartScreen() {
    const title = { align: 'center', outline: '#5c2219' };
    drawText('SEARCHING FOR', W / 2, 13, { ...title, scale: 2, color: '#fff4d6' });
    drawText('THE CAMEL', W / 2, 32, { ...title, scale: 3, color: '#ffcf3f' });
    if (blinkOn()) drawText(`${action()} TO START`, W / 2, 63, { ...HUD, align: 'center' });
    drawText(usingTouch ? 'TAP TO JUMP   SWIPE DOWN TO DUCK' : 'SPACE OR ^ JUMP     _ DUCK', W / 2, 77, {
      align: 'center', color: '#3d5a5e',
    });
  }

  function drawPanel(x, y, w, h) {
    ctx.fillStyle = '#2b1b2e';
    ctx.fillRect(x + 1, y, w - 2, h);
    ctx.fillRect(x, y + 1, w, h - 2);
    ctx.fillStyle = '#ffcf3f';
    ctx.fillRect(x + 3, y + 2, w - 6, 1);
    ctx.fillRect(x + 3, y + h - 3, w - 6, 1);
    ctx.fillRect(x + 2, y + 3, 1, h - 6);
    ctx.fillRect(x + w - 3, y + 3, 1, h - 6);
  }

  function drawGameOver() {
    drawPanel(66, 18, 188, 97);
    const middle = { align: 'center' };
    drawText('GAME OVER', W / 2, 26, { ...middle, scale: 2, color: '#ff8f6b' });
    drawText(`SCORE ${score()}`, W / 2, 45, middle);
    drawText(game.newRecord ? `NEW HIGH SCORE ${highScore}!` : `HIGH SCORE ${highScore}`, W / 2, 56, { ...middle, color: '#ffcf3f' });
    ctx.drawImage(WHERE_IS_THE_JOY, Math.round((W - WHERE_IS_THE_JOY.width) / 2), 69);
    if (blinkOn()) drawText(`${action()} TO TRY AGAIN`, W / 2, 100, middle);
  }

  function drawPaused() {
    drawPanel(86, 48, 148, 42);
    drawText('PAUSED', W / 2, 56, { align: 'center', color: '#ffcf3f' });
    drawText(`${action()} TO CONTINUE`, W / 2, 72, { align: 'center' });
  }

  function draw() {
    drawBackdrop();
    drawActors();
    if (state === 'start') drawStartScreen();
    else if (state !== 'over') drawHud();
    if (state === 'over') { drawHud(); drawGameOver(); }
    if (state === 'paused') drawPaused();

    view.imageSmoothingEnabled = false;
    view.drawImage(scene.canvas, 0, 0, screen.width, screen.height);
  }

  // ----------------------------------------------- 9. Input, sizing, main loop

  const screen = document.getElementById('game');
  const view = screen.getContext('2d');
  const keys = { duck: false, duckUntil: 0 };
  let usingTouch = window.matchMedia('(pointer: coarse)').matches;

  // Used by Space and tap. The short wait after a crash stops a late jump
  // press from skipping the Game Over screen.
  function advance() {
    if (state === 'start') startRun();
    else if (state === 'paused') setState('running');
    else if (state === 'over' && stateClock > 0.45) startRun();
  }

  function wantJump() {
    if (state === 'running') game.jumpWanted = JUMP_BUFFER;
  }

  // Only a fresh press in the air drops Atef early. Jumping with Down still
  // held from the last hawk gives a full jump.
  function wantDuck() {
    keys.duck = true;
    if (state === 'running' && airborne()) game.diving = true;
  }

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space' || e.code === 'ArrowUp') {
      e.preventDefault();
      if (e.repeat) return;
      usingTouch = false;
      if (state === 'running') wantJump();
      else if (e.code === 'Space') advance();
    } else if (e.code === 'ArrowDown') {
      e.preventDefault();
      if (!e.repeat) wantDuck();
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'ArrowDown') keys.duck = false;
  });

  // Touch: a tap jumps and a downward swipe ducks. A finger that has not moved
  // down after TAP_WAIT counts as a tap, so jumps feel instant.
  const TAP_WAIT = 70;         // milliseconds
  const SWIPE = 14;            // pixels
  const SWIPE_DUCK = 0.85;     // shortest duck from a quick flick, in seconds
  let touch = null;

  function tapNow() {
    if (!touch || touch.used) return;
    touch.used = true;
    clearTimeout(touch.timer);
    wantJump();
  }

  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    usingTouch = e.pointerType !== 'mouse';
    if (state !== 'running') {
      advance();
      return;
    }
    if (!usingTouch) {
      wantJump();
      return;
    }
    if (touch) tapNow();
    touch = { id: e.pointerId, y: e.clientY, used: false, swiped: false, timer: setTimeout(tapNow, TAP_WAIT) };
  });
  window.addEventListener('pointermove', (e) => {
    if (!touch || e.pointerId !== touch.id || touch.swiped || e.clientY - touch.y < SWIPE) return;
    clearTimeout(touch.timer);
    touch.used = true;
    touch.swiped = true;
    game.jumpWanted = 0;
    wantDuck();
    keys.duckUntil = clock + SWIPE_DUCK;
  });
  function liftFinger(e) {
    if (!touch || e.pointerId !== touch.id) return;
    if (e.type === 'pointerup') tapNow();
    clearTimeout(touch.timer);
    if (touch.swiped) keys.duck = false;
    touch = null;
  }
  window.addEventListener('pointerup', liftFinger);
  window.addEventListener('pointercancel', liftFinger);
  window.addEventListener('contextmenu', (e) => { if (usingTouch) e.preventDefault(); });

  window.addEventListener('blur', () => { keys.duck = false; });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state === 'running') setState('paused');
  });

  // Grow the canvas by whole steps, so every art pixel stays a perfect square.
  function resize() {
    const density = window.devicePixelRatio || 1;
    const fit = Math.min((window.innerWidth * density) / W, (window.innerHeight * density) / H);
    let scale = Math.floor(fit);
    if (scale < 1 || scale / fit < 0.75) scale = fit; // tiny windows: filling the space matters more
    screen.width = Math.round(W * scale);
    screen.height = Math.round(H * scale);
    screen.style.width = `${screen.width / density}px`;
    screen.style.height = `${screen.height / density}px`;
  }
  window.addEventListener('resize', resize);

  let last = 0;
  let owed = 0;
  function frame(now) {
    owed += clamp((now - last) / 1000, 0, 0.1);
    last = now;
    while (owed >= STEP) {
      update(STEP);
      owed -= STEP;
    }
    draw();
    requestAnimationFrame(frame);
  }

  resetGame();
  resize();
  requestAnimationFrame((now) => {
    last = now;
    frame(now);
  });
})();
