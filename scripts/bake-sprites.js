// Bake the 2D board's furniture sprites from the 3D models. Dev only: never shipped.
//
// With the game open from the local server (npm start), in the browser console:
//
//   const bake = await import('/scripts/bake-sprites.js');
//   await bake.run([2, 7]);        // level indexes: rooms 3 and 8
//
// Each room's pictures go to sprites/room-N/ with a sprites.json that lists them; serve.py saves
// them. The board uses a room's sprites only while the room's layout still matches the one they
// were baked from (see sprites.js), so bake again after changing a room.

const PX_PER_TILE = 128;
const MARGIN = 0.3;
const TILT = 0.52;   // radians off straight down: about 30 degrees, a three-quarter view
const QUALITY = 0.9;
// Walls stay with the board's painters: at this angle a full-height wall would stand over the
// tiles behind it.
const TYPES = ['couch', 'table', 'chair', 'plant', 'petbed'];

const save = async (path, body, type) => {
    const res = await fetch(`/__bake/${path}`, { method: 'POST', headers: { 'Content-Type': type }, body });
    if (!res.ok) throw new Error(`Saving ${path}: HTTP ${res.status}`);
};

const blob = (canvas) => new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('toBlob failed'))), 'image/webp', QUALITY));

export async function run(levels) {
    const done = [];
    const before = { level: currentLevel, unlocked: progress.unlocked };
    for (const level of levels) {
        progress.unlocked = Math.max(progress.unlocked, level); // in memory only, so the room can be opened
        selectLevel(level);
        await new Promise((r) => setTimeout(r, 300));
        const shots = await window.gl3d.bakeSprites(level, { pxPerTile: PX_PER_TILE, margin: MARGIN, tilt: TILT, types: TYPES });
        const dir = `sprites/room-${level + 1}`;
        const items = [];
        for (const s of shots) {
            const file = `o${s.i}-${s.type}.webp`;
            await save(`${dir}/${file}`, await blob(s.canvas), 'image/webp');
            items.push({ i: s.i, type: s.type, file, x: s.x, y: s.y, w: s.w, h: s.h });
        }
        const manifest = {
            room: level + 1,
            level,
            theme: s3Theme(level).name,
            layout: spriteLayoutKey(level),
            pxPerTile: PX_PER_TILE,
            margin: MARGIN,
            tilt: TILT,
            items: items.sort((a, b) => a.i - b.i),
        };
        await save(`${dir}/sprites.json`, JSON.stringify(manifest, null, 2) + '\n', 'application/json');
        done.push(`${dir}: ${items.length} pieces`);
    }
    progress.unlocked = before.unlocked;
    selectLevel(Math.min(before.level, progress.unlocked));
    return done;
}
