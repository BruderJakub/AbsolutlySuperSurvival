// Shared helpers for every page: API requests, 8-bit icons, sprites and stat lists.

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

async function requestJSON(url, options) {
    const response = await fetch(url, options);
    const data = await response.json();

    if (!response.ok) {
        throw new Error(data.error || `Request failed (${response.status})`);
    }

    return data;
}

function jsonRequest(method, body) {
    return {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    };
}

// Loads a profile's characters. An old server (started before the stats were
// added) sends no stats, so ask for a restart instead of crashing later.
async function loadCharacters(profileID) {
    const { character } = await requestJSON(`/character/${profileID}`);
    if (character.some((item) => !item.stats)) {
        throw new Error(
            'The server is running old code without character stats. ' +
            'Stop it (Ctrl+C) and start it again with: node backend/main.js'
        );
    }
    return character;
}

function getProfileID() {
    const profileID = localStorage.getItem('profile');
    return profileID && /^[1-9]\d*$/.test(profileID) ? profileID : null;
}

/* ------------------------------------------------------------------ */
/* Status toast (needs an element with id="status")                   */
/* ------------------------------------------------------------------ */

let statusTimer;

function showStatus(message, keepOpen) {
    const statusElement = document.getElementById('status');
    clearTimeout(statusTimer);
    statusElement.textContent = message;
    statusElement.classList.add('show');
    if (!keepOpen) {
        statusTimer = setTimeout(() => statusElement.classList.remove('show'), 4000);
    }
}

function showError(error) {
    showStatus(error.message);
    console.error(error);
}

/* ------------------------------------------------------------------ */
/* Buttons                                                             */
/* ------------------------------------------------------------------ */

function createButton(label, className) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `pixel-btn ${className || ''}`.trim();
    button.textContent = label;
    return button;
}

// A button that runs an async action, stays disabled while it runs and shows errors.
function addActionButton(parent, label, action, disabled, className) {
    const button = createButton(label, className);
    button.disabled = Boolean(disabled);
    button.addEventListener('click', async () => {
        button.disabled = true;
        try {
            await action();
        } catch (error) {
            showError(error);
        } finally {
            if (button.isConnected) {
                button.disabled = false;
            }
        }
    });
    parent.appendChild(button);
    return button;
}

/* ------------------------------------------------------------------ */
/* 8-bit icons                                                         */
/* ------------------------------------------------------------------ */

// Each string is one row of pixels. Every letter maps to a colour, '.' is empty.
const PIXEL_ART = {
    lock: {
        rows: [
            '...XXXXX...',
            '..XGGGGGX..',
            '.XGGXXXGGX.',
            '.XGX...XGX.',
            '.XGX...XGX.',
            'XXXXXXXXXXX',
            'XYWWYYYYYYX',
            'XYWYYYYYYYX',
            'XYYYYKKYYYX',
            'XYYYYKKYYYX',
            'XYYYYYKYYYX',
            'XDDDDDDDDDX',
            'XXXXXXXXXXX'
        ],
        colors: { X: '#000', G: '#c9c9d6', Y: '#d9a441', W: '#fff3b0', K: '#000', D: '#9a6b1e' }
    },
    coin: {
        rows: [
            '..XXXX..',
            '.XYYYYX.',
            'XYWYYYDX',
            'XYWYYYDX',
            'XYYYYYDX',
            'XYYYYYDX',
            '.XDDDDX.',
            '..XXXX..'
        ],
        colors: { X: '#000', Y: '#f7d038', W: '#fff3b0', D: '#b8901a' }
    },
    star: {
        rows: [
            '....X....',
            '...XYX...',
            'XXXXYXXXX',
            'XYYYWYYYX',
            '.XYYYYYX.',
            '..XYYYX..',
            '.XYYXYYX.',
            '.XYX.XYX.',
            '.XX...XX.'
        ],
        colors: { X: '#000', Y: '#f7d038', W: '#fff3b0' }
    },
    heart: {
        rows: [
            '.XX.XX.',
            'XRRXRRX',
            'XRWRRRX',
            'XRRRRRX',
            '.XRRRX.',
            '..XRX..',
            '...X...'
        ],
        colors: { X: '#000', R: '#e5484d', W: '#ffb3b5' }
    },
    sword: {
        rows: [
            '.....XXX',
            '....XWSX',
            '...XWSX.',
            'X.XWSX..',
            'XXWSX...',
            '.XXX....',
            '.XGXX...',
            'XGX.X...'
        ],
        colors: { X: '#000', W: '#ffffff', S: '#c9c9d6', G: '#b07a4a' }
    },
    shield: {
        rows: [
            'XXXXXXX',
            'XBBWBBX',
            'XBBWBBX',
            'XWWWWWX',
            '.XBWBX.',
            '..XWX..',
            '...X...'
        ],
        colors: { X: '#000', B: '#5b8def', W: '#c9dcff' }
    },
    boot: {
        rows: [
            '.XXXX..',
            '.XGGX..',
            '.XGGX..',
            '.XGGXX.',
            'XGGGGGX',
            'XWWWWWX',
            'XXXXXXX'
        ],
        colors: { X: '#000', G: '#b07a4a', W: '#e8c39e' }
    }
};

function pixelArt(name, scale) {
    const art = PIXEL_ART[name];
    const svgNS = 'http://www.w3.org/2000/svg';
    const width = art.rows[0].length;
    const height = art.rows.length;
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('width', width * scale);
    svg.setAttribute('height', height * scale);
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('pixel-art');

    art.rows.forEach((row, y) => {
        [...row].forEach((pixel, x) => {
            if (pixel === '.') {
                return;
            }
            const rect = document.createElementNS(svgNS, 'rect');
            rect.setAttribute('x', x);
            rect.setAttribute('y', y);
            rect.setAttribute('width', 1);
            rect.setAttribute('height', 1);
            rect.setAttribute('fill', art.colors[pixel]);
            svg.appendChild(rect);
        });
    });

    return svg;
}

function iconElement(name, scale) {
    const icon = document.createElement('span');
    icon.className = 'icon';
    icon.appendChild(pixelArt(name, scale));
    return icon;
}

/* ------------------------------------------------------------------ */
/* Sprites                                                             */
/* ------------------------------------------------------------------ */

// Sprite folders in /assets. Each holds Frame1.png (step), Frame2.png (stand), Frame3.png (step).
const CHARACTER_SPRITES = ['Johnrod', 'Kate', 'Bruno', 'Zip'];
const ENEMY_SPRITES = ['slime', 'skeleton', 'forest-guardian'];
// Walk cycle: step, stand, other step, stand.
const WALK_CYCLE = [1, 2, 3, 2];

function characterSprite(character) {
    const picture = character && character.picture;
    const folder = CHARACTER_SPRITES.includes(picture) ? picture : 'Johnrod';
    return `/assets/characters/${folder}`;
}

function enemySprite(enemy) {
    // Pictures are stored like "slime.png"; the folder is the name without ".png".
    const picture = String(enemy.picture || '').replace(/\.png$/i, '').toLowerCase();
    const folder = ENEMY_SPRITES.includes(picture) ? picture : 'slime';
    return `/assets/enemies/${folder}`;
}

let walkStep = 0;

// An <img> that plays the walk cycle together with every other sprite on the page.
function spriteImage(folder, altText) {
    const image = document.createElement('img');
    image.dataset.sprite = folder;
    image.src = `${folder}/Frame${WALK_CYCLE[walkStep]}.png`;
    image.alt = altText || '';
    return image;
}

setInterval(() => {
    walkStep = (walkStep + 1) % WALK_CYCLE.length;
    document.querySelectorAll('img[data-sprite]').forEach((image) => {
        image.src = `${image.dataset.sprite}/Frame${WALK_CYCLE[walkStep]}.png`;
    });
}, 220);

/* ------------------------------------------------------------------ */
/* Stat lists                                                          */
/* ------------------------------------------------------------------ */

const STATS = [
    { key: 'health', label: 'Health', icon: 'heart' },
    { key: 'damage', label: 'Damage', icon: 'sword' },
    { key: 'defence', label: 'Defence', icon: 'shield' },
    { key: 'speed', label: 'Speed', icon: 'boot' }
];

// Builds a <dl> with an icon per stat. With nextStats, shows "now → after upgrade".
function statList(stats, nextStats) {
    const list = document.createElement('dl');
    list.className = 'stat-list';

    STATS.forEach(({ key, label, icon }) => {
        const term = document.createElement('dt');
        term.append(iconElement(icon, 2), label);

        const detail = document.createElement('dd');
        detail.textContent = stats[key];
        if (nextStats && nextStats[key] !== stats[key]) {
            const next = document.createElement('span');
            next.className = 'stat-next';
            next.textContent = ` → ${nextStats[key]}`;
            detail.appendChild(next);
        }

        list.append(term, detail);
    });

    return list;
}
