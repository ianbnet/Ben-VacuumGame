// === FEEDBACK ===
// A box for players to write to the people who made the game. The words go to this site's
// own small database (the badweasley-vacuum Worker, D1 `vacuum`) with the time and a few
// facts about the game and the screen. Nothing that identifies the player is sent or kept.
// Read what has come in from ~/code/badweasley with `npm run feedback:vacuum`.

const FEEDBACK_MAX = 1000; // characters; the Worker enforces the same limit
let feedbackPanelOpen = false;
let feedbackClosing = 0;

// What is sent with a note: where in the game it was written, and the screen. All plain.
function feedbackContext() {
    const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const w = typeof screen !== 'undefined' ? screen.width | 0 : 0;
    const h = typeof screen !== 'undefined' ? screen.height | 0 : 0;
    return {
        level: roomMode === 'house' ? currentLevel + 1 : 0,
        mode: roomMode,
        view: viewMode === 'FP' ? '3d' : '2d',
        renderer: design.renderer === 'classic' ? 'classic' : 'gl',
        quality: design.quality,
        screen: `${w}x${h}`,
        touch,
    };
}

function feedbackEl(id) {
    return typeof document !== 'undefined' ? document.getElementById(id) : null;
}

function toggleFeedbackPanel(open) {
    feedbackPanelOpen = open === undefined ? !feedbackPanelOpen : !!open;
    clearTimeout(feedbackClosing);
    const panel = feedbackEl('feedbackPanel');
    if (panel) {
        panel.hidden = !feedbackPanelOpen;
        if (feedbackPanelOpen && typeof panel.scrollIntoView === 'function') panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    const btn = feedbackEl('btnFeedback');
    if (btn) btn.setAttribute('aria-expanded', feedbackPanelOpen ? 'true' : 'false');
    if (feedbackPanelOpen) {
        const status = feedbackEl('feedbackStatus');
        const send = feedbackEl('feedbackSend');
        const text = feedbackEl('feedbackText');
        if (status) status.textContent = '';
        if (send) send.disabled = false;
        if (text && text.focus) text.focus();
    }
}

// Send what is in the box. Resolves to the words shown under it.
async function sendFeedback() {
    const text = feedbackEl('feedbackText');
    const send = feedbackEl('feedbackSend');
    const status = feedbackEl('feedbackStatus');
    const say = (words) => { if (status) status.textContent = words; return words; };
    const message = text ? String(text.value).trim().slice(0, FEEDBACK_MAX) : '';
    if (!message) {
        if (text && text.focus) text.focus();
        return say('Write something first.');
    }
    if (send) send.disabled = true;
    say('Sending.');
    try {
        const res = await fetch('/api/feedback', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ message, context: feedbackContext() }),
        });
        if (!res.ok) throw new Error(String(res.status));
        if (text) text.value = '';
        const count = feedbackEl('feedbackCount');
        if (count) count.textContent = `0 / ${FEEDBACK_MAX}`;
        feedbackClosing = setTimeout(() => toggleFeedbackPanel(false), 2200);
        return say('Thank you. It has been sent.');
    } catch (err) {
        if (send) send.disabled = false;
        return say(err && err.message === '429'
            ? 'Too many notes just now. Try again in a minute.'
            : 'That did not send. Try again in a minute.');
    }
}

if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('DOMContentLoaded', () => {
        const open = feedbackEl('btnFeedback');
        if (open) open.addEventListener('click', () => { toggleFeedbackPanel(); if (!feedbackPanelOpen) open.blur(); });
        const close = feedbackEl('btnFeedbackClose');
        if (close) close.addEventListener('click', () => toggleFeedbackPanel(false));
        const send = feedbackEl('feedbackSend');
        if (send) send.addEventListener('click', () => { sendFeedback(); });
        const text = feedbackEl('feedbackText');
        if (text) text.addEventListener('input', () => {
            if (text.value.length > FEEDBACK_MAX) text.value = text.value.slice(0, FEEDBACK_MAX);
            const count = feedbackEl('feedbackCount');
            if (count) count.textContent = `${text.value.length} / ${FEEDBACK_MAX}`;
        });
    });
}
