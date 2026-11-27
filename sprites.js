// === BAKED SPRITES ===
// Some rooms draw their furniture on the 2D board from pictures of the 3D models, baked ahead
// of time (render3d-gl.js bakeSprites, run by scripts/bake-sprites.js), instead of with the
// board's hand-written painters. Each picture is a three-quarter view, about 30 degrees off
// straight down, with the room's own light: the piece's footprint sits on its tiles and its
// height rises up the board. Walls stay painted. Being tried in rooms 3 and 8. The pictures live
// in sprites/room-N/, listed in its sprites.json.
//
// A room's sprites are used only once all of them have loaded and only while the room still
// has the layout and theme they were baked from; otherwise the painters draw it as before.

const SPRITE_ROOMS = { 2: 'sprites/room-3/', 7: 'sprites/room-8/' }; // level index: folder
const spriteSets = {}; // level index: { state: 'loading' | 'ready' | 'none', items: { obstacle index: sprite } }

// A short fingerprint of a room's layout and look, so sprites baked from an older version of the
// room are never drawn over a newer one
function spriteLayoutKey(level) {
    const lv = LEVELS[level];
    const text = `${s3Theme(level).name};` + lv.obstacles.map((o) => `${o.type}:${o.col},${o.row},${o.w},${o.h}`).join('|');
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
}

// The ready set of sprites for a level, or null
function spritesFor(level) {
    const set = spriteSets[level];
    return set && set.state === 'ready' && roomMode === 'house' ? set : null;
}

// Does this piece of the room have a sprite to draw?
function spriteFor(level, obstacleIndex) {
    const set = spritesFor(level);
    return set ? set.items[obstacleIndex] || null : null;
}

// Check a sprites.json against the room it claims to be for. Returns the problem, or ''.
function spriteManifestProblem(m, level) {
    if (!m || typeof m !== 'object' || !Array.isArray(m.items)) return 'not a sprite list';
    if (m.level !== level) return `baked for level ${m.level}`;
    if (m.layout !== spriteLayoutKey(level)) return 'the room has changed since it was baked';
    const obstacles = LEVELS[level].obstacles;
    for (const it of m.items) {
        const o = obstacles[it.i];
        if (!o || o.type !== it.type) return `no ${it.type} at ${it.i}`;
        if (!/^[a-z0-9-]+\.webp$/.test(String(it.file))) return `bad file name ${it.file}`;
        if (![it.x, it.y, it.w, it.h].every(Number.isFinite) || it.w <= 0 || it.h <= 0) return `bad rectangle for ${it.i}`;
    }
    return '';
}

// Start loading a room's sprites, once. When they are all in, the board is redrawn with them.
function requestSprites(level) {
    const folder = SPRITE_ROOMS[level];
    if (!folder || spriteSets[level] || typeof fetch !== 'function' || typeof Image === 'undefined') return;
    const set = { state: 'loading', items: {} };
    spriteSets[level] = set;
    fetch(`${folder}sprites.json`)
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then((m) => {
            const problem = spriteManifestProblem(m, level);
            if (problem) throw new Error(problem);
            return Promise.all(m.items.map((it) => new Promise((ok, fail) => {
                const img = new Image();
                img.onload = () => ok({ ...it, img });
                img.onerror = () => fail(new Error(`could not load ${it.file}`));
                img.src = folder + it.file;
            })));
        })
        .then((loaded) => {
            for (const it of loaded) set.items[it.i] = it;
            set.state = 'ready';
            if (currentLevel === level && typeof refreshFurnitureLayer === 'function') refreshFurnitureLayer();
        })
        .catch((e) => {
            set.state = 'none';
            console.info(`Room ${level + 1} is drawn with the board's own painters: ${e.message}`);
        });
}

// Draw a sprite into board space
function drawSprite(c, s) {
    c.drawImage(s.img, s.x * TILE, s.y * TILE, s.w * TILE, s.h * TILE);
}

// The vacuum is drawn after the furniture, so behind a piece (on a tile north of it, where the
// piece's picture rises) it would show in front. Redraw the pieces standing south of it that
// overlap it, over it.
function drawSpritesInFront(x, y, radius) {
    const set = spritesFor(currentLevel);
    if (!set) return;
    const row = y / TILE;
    const front = [];
    LEVELS[currentLevel].obstacles.forEach((o, i) => {
        const s = set.items[i];
        if (!s || o.row + 0.5 <= row) return; // not in front of the vacuum
        const sx = s.x * TILE, sy = s.y * TILE, sw = s.w * TILE, sh = s.h * TILE;
        if (x + radius < sx || x - radius > sx + sw || y + radius < sy || y - radius > sy + sh) return;
        front.push([o.row + o.h, i, s]);
    });
    front.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, , s] of front) drawSprite(ctx, s);
}

