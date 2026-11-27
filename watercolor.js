// The watercolor floor of a painted room (level six).
//
// This is Blooms' own watercolor engine, copied unchanged into vendor/blooms/,
// run on a hidden canvas the size of the room's floor. The game moves a brush
// under the vacuum (paint.js); the engine floods the sheet, carries the colour
// on moving water and lets it set into the paper when the vacuum rests. Both
// views then show this canvas as the floor.
//
// The engine needs WebGL2 with float layers. Where a device cannot give it
// those, `wcEngine.create` returns null and paint.js paints a plain wash.

import { createContext, createProgram, createTexture, runPass } from './vendor/blooms/gl.js';
import watercolor from './vendor/blooms/themes/watercolor/index.js';
import { palettes } from './vendor/blooms/themes/watercolor/pigments.js';
import { params } from './vendor/blooms/themes/watercolor/params.js';

// The engine's paint moves wherever the water takes it, so on its own it says nothing
// about which tiles the vacuum has crossed. The game shows it only there: each frame the
// engine draws as usual, that picture is copied, and this pass lays it over a blank sheet
// of the same paper, letting the paint through on painted tiles and a little beyond their
// edges, with a ragged, watercolor rim. The paper is the same in both, so there is no seam.
const MASK = `
in vec2 vUv;
uniform sampler2D uPainted;   // the engine's picture this frame
uniform sampler2D uBlank;     // the same sheet before any paint
uniform sampler2D uTiles;     // one texel a tile, bottom row first: how far it is revealed (0..1)
uniform vec2 uGrid;           // tiles across and down
uniform float uMargin;        // how far paint shows past a tile's edge, in tiles
uniform float uFeather;       // how soft that rim is, in tiles
uniform float uRag;           // how ragged it is, in tiles
out vec4 o;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

void main() {
  vec2 t = vUv * uGrid;                    // position in tiles, from the bottom left
  vec2 cell = floor(t);
  float rag = (noise(t * 3.1) * 0.65 + noise(t * 9.7) * 0.35 - 0.5) * 2.0 * uRag;
  float show = 0.0;
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      ivec2 c = ivec2(cell) + ivec2(dx, dy);
      if (c.x < 0 || c.y < 0 || c.x >= int(uGrid.x) || c.y >= int(uGrid.y)) continue;
      float r = texelFetch(uTiles, c, 0).r;
      if (r <= 0.0) continue;
      // distance from this point to that tile's square, 0 inside it
      vec2 d = max(abs(t - (vec2(c) + 0.5)) - 0.5, 0.0);
      float dist = length(d) + rag;
      float inside = 1.0 - smoothstep(uMargin - uFeather, uMargin + uFeather, dist);
      show = max(show, inside * r);        // a newly painted tile fades in
    }
  }
  vec3 painted = texture(uPainted, vUv).rgb;
  vec3 blank = texture(uBlank, vUv).rgb;
  o = vec4(mix(blank, painted, show), 1.0);
}`;

const MASK_LOOK = { margin: 0.16, feather: 0.08, rag: 0.07 };

const masks = new WeakMap(); // per context: the program and the copies it reads

function maskFor(ctx, width, height) {
  const { gl } = ctx;
  let m = masks.get(gl);
  if (!m) {
    m = { program: createProgram(gl, MASK, 'tile-mask'), painted: null, blank: null, tiles: null, w: 0, h: 0, cols: 0, rows: 0 };
    masks.set(gl, m);
  }
  if (m.w !== width || m.h !== height) {
    // The canvas has no alpha, so the copies take colour only.
    for (const t of [m.painted, m.blank]) if (t) gl.deleteTexture(t);
    m.painted = createTexture(gl, { internal: gl.RGB8 }, width, height);
    m.blank = createTexture(gl, { internal: gl.RGB8 }, width, height);
    m.w = width;
    m.h = height;
  }
  return m;
}

// Copy what is on the canvas now into a texture
function grab(gl, tex, width, height) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, width, height);
}

// What a frame of paint may cost while the game also draws the room.
const FRAME_BUDGET_MS = 6;

// Blooms is tuned for a hand; these retune it for a vacuum. A tile is 1/12 of
// the sheet's short edge, and the vacuum crosses one in about a tenth of a
// second, which a hand would call a brisk stroke.
Object.assign(params, {
  rSlow: 0.047,        // the ribbon stays about a tile wide,
  rFast: 0.036,        // whatever the pace
  speedSlow: 0.3,
  speedFast: 2.4,
  pigSlow: 0.56,
  pigFast: 0.46,
  loadFloor: 0.2,      // a tired brush still leaves a mark
  // A room is narrow corridors, and the colour has to stay on the path that laid it.
  // Blooms lets a stroke drag the wash several brush-widths along with it; down a long
  // corridor that carried the whole ribbon to wherever the vacuum stopped. So the vacuum
  // shoves the water far less and the motion dies quickly (the drift is the first
  // divided by the second), while new paint still pushes old paint aside and small
  // swirls still curl, which is where the soft, uneven edges come from.
  velGain: 0.15,
  velDrag: 1.2,
  sourceMove: 1.4,
  pushRadius: 1.25,
  curl: 14,
  // The vacuum hardly ever stops, so the tide is nearly always in. Paint has to set
  // while flooded, and stay set under a passing current, or nothing lasts the room.
  floodSettle: 0.6,
  looseLift: 0.5,
  stirLo: 50,
  stirHi: 320,
  stainFade: 1500,
  tideHold: 3.2,       // the tide goes out sooner, so the shine fades between trips
  restAfter: 26,
});

let shared = null;   // { canvas, ctx, lost } once a context exists
let broken = false;  // the device could not run the engine; do not keep trying
let row = -1;        // the quality row this device carries

function context(width, height) {
  if (shared && !shared.lost) {
    if (shared.canvas.width !== width || shared.canvas.height !== height) {
      shared.canvas.width = width;
      shared.canvas.height = height;
    }
    return shared;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  // The picture must still be on the canvas after the frame that drew it, because
  // the game copies it later; asking first fixes the context's settings.
  canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false,
    premultipliedAlpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance',
  });
  const ctx = createContext(canvas);
  if (!ctx) return null;
  const made = { canvas, ctx, lost: false };
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    made.lost = true; // a phone may take the context away; the next sheet starts a new one
  });
  shared = made;
  row = -1;
  return made;
}

// The richest simulation this device carries beside the game, timed on real frames.
function chooseRow(ctx, aspect, out, phone) {
  const rows = watercolor.quality;
  const { gl } = ctx;
  const px = new Uint8Array(4);
  const finish = () => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); // waits for the graphics card
  };
  let index = phone ? 3 : 1;
  for (; index < rows.length; index++) {
    const trial = watercolor.create(ctx, { aspect, seed: 1, sheetNumber: 0, reducedMotion: true, quality: rows[index] });
    trial.bench(2, out); // the first frames pay for compiling and allocating
    finish();
    const t0 = performance.now();
    trial.bench(5, out);
    finish();
    const ms = (performance.now() - t0) / 5;
    trial.dispose();
    if (ms <= FRAME_BUDGET_MS || index === rows.length - 1) break;
  }
  return index;
}

// One sheet of paper for one attempt at the room.
//   aspect   width over height of the floor
//   palette  which of Blooms' palettes (any whole number; it wraps)
//   seed     the paper's grain
//   phone    start from a lighter simulation
function create({ aspect, palette = 0, seed = 1, phone = false }) {
  if (broken) return null;
  try {
    const height = phone ? 768 : 1152;
    const width = Math.round(height * aspect);
    const host = context(width, height);
    if (!host) {
      broken = true;
      return null;
    }
    const out = { width, height };
    if (row < 0) row = chooseRow(host.ctx, aspect, out, phone);
    const sheet = watercolor.create(host.ctx, {
      aspect, seed, sheetNumber: palette, reducedMotion: true, quality: watercolor.quality[row],
    });
    const { gl } = host.ctx;
    const mask = maskFor(host.ctx, width, height);
    sheet.draw(null, out);
    grab(gl, mask.blank, width, height); // the paper as it is before any paint
    let tiles = null;                     // what setMask last gave, until it is drawn
    let cols = 0;
    let rows = 0;
    let gone = false;
    // Lay the engine's picture over the blank sheet, through the tiles that are painted
    function masked() {
      if (!tiles) return; // no mask given: show the engine's picture as it is
      if (!mask.tiles || mask.cols !== cols || mask.rows !== rows) {
        if (mask.tiles) gl.deleteTexture(mask.tiles);
        mask.tiles = createTexture(gl, { internal: gl.R8 }, cols, rows, gl.NEAREST);
        mask.cols = cols;
        mask.rows = rows;
      }
      gl.bindTexture(gl.TEXTURE_2D, mask.tiles);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RED, gl.UNSIGNED_BYTE, tiles);
      grab(gl, mask.painted, width, height);
      runPass(gl, mask.program, null, {
        uPainted: mask.painted, uBlank: mask.blank, uTiles: mask.tiles, uGrid: [cols, rows],
        uMargin: MASK_LOOK.margin, uFeather: MASK_LOOK.feather, uRag: MASK_LOOK.rag,
      });
    }
    return {
      canvas: host.canvas,
      palette: sheet.palette.name,
      info: { ...sheet.info, row },
      get lost() { return host.lost; },
      get tideIn() { return sheet.tideIn; },
      atRest: () => sheet.isAtRest(),
      // `pointers` are Blooms pointers: sheet units (short edge 1), y up.
      step(dt, pointers) {
        if (!host.lost && !gone) sheet.step(dt, pointers);
      },
      draw() {
        if (host.lost || gone) return;
        sheet.draw(null, out);
        masked();
      },
      // Which tiles may show paint: one byte a tile (255 fully shown), rows from the top
      // of the board, as the game holds them. Takes effect at the next draw.
      setMask(values, across, down) {
        cols = across;
        rows = down;
        tiles = new Uint8Array(across * down);
        for (let r = 0; r < down; r++) {
          tiles.set(values.subarray(r * across, (r + 1) * across), (down - 1 - r) * across);
        }
      },
      // How far the brush travels, in short edges, before it is mostly empty.
      setReach(shortEdges) {
        params.loadDistance = Math.max(0.5, shortEdges);
      },
      dispose() {
        if (gone) return;
        gone = true;
        if (!host.lost) sheet.dispose();
      },
    };
  } catch (e) {
    // A shader the device will not compile, or a layer it cannot draw into.
    console.error('watercolor', e);
    broken = true;
    return null;
  }
}

window.wcEngine = {
  create,
  palettes: palettes.map((p) => p.name),
  params, // live, for tuning from the console
  maskLook: MASK_LOOK, // live too: margin, feather and rag of the painted tiles, in tiles
  get available() { return !broken; },
};
