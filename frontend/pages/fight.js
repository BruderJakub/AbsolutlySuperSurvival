// Real-time fight: run around the arena, swing at enemies, survive every wave.
// Opened as fight.html?stage=<stage id>. Helpers come from ../common.js.

const profileID = getProfileID();
const stageID = Number(new URLSearchParams(window.location.search).get('stage'));

const canvas = document.getElementById('arena-canvas');
const ctx = canvas.getContext('2d');
const overlay = document.getElementById('overlay');
const overlayPanel = document.getElementById('overlay-panel');
const hud = document.getElementById('hud');

const WIDTH = canvas.width;
const HEIGHT = canvas.height;
const WALL = 24; // thickness of the arena border

/* ------------------------------------------------------------------ */
/* Tuning                                                              */
/* ------------------------------------------------------------------ */

const ATTACK_RANGE = 58;        // reach of a swing from the player's body
const ATTACK_ARC = Math.cos((65 * Math.PI) / 180); // hits within 65° of facing
const ATTACK_TIME = 0.18;       // how long the slash is visible
const ATTACK_COOLDOWN = 0.38;   // time between swings
const PLAYER_INVULNERABLE = 0.6; // after getting hit
const ENEMY_ATTACK_COOLDOWN = 1.0;
const KNOCKBACK = 230;
const MAX_WAVE_SIZE = 5;
const SPAWN_DELAY = 0.45;

// How each sprite is drawn. feet = sprite row the feet stand on.
const SPRITE_INFO = {
    character: { scale: 2, radius: 14, feet: 28 },
    slime: { scale: 2, radius: 16, feet: 27 },
    skeleton: { scale: 2, radius: 14, feet: 29 },
    'forest-guardian': { scale: 3.2, radius: 34, feet: 28 }
};

// Damage is reduced by defence: 100 defence halves it. Always at least 1.
function hitDamage(damage, defence) {
    return Math.max(1, Math.round((damage * 100) / (100 + defence)));
}

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

let stage;
let hero;
let player;
let enemies = [];
let waves = [];
let waveIndex = -1;
let spawnQueue = [];
let spawnTimer = 0;
let waveBanner = { text: '', time: 0 };
let nextWaveTimer = 0;
let floatingTexts = [];
let kills = 0;
let totalEnemies = 0;
let gameState = 'loading'; // loading | ready | playing | paused | won | lost
let nextEnemyID = 1;
let lastTime = 0;
let background;
const keys = new Set();
const sprites = {}; // folder -> { frames: [img x3], flashes: [canvas x3] }

/* ------------------------------------------------------------------ */
/* Sprites                                                             */
/* ------------------------------------------------------------------ */

function loadImage(src) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error(`Could not load ${src}`));
        image.src = src;
    });
}

// A white silhouette of a frame, drawn on top of a sprite when it gets hit.
function whiteVersion(image) {
    const copy = document.createElement('canvas');
    copy.width = image.width;
    copy.height = image.height;
    const copyContext = copy.getContext('2d');
    copyContext.drawImage(image, 0, 0);
    copyContext.globalCompositeOperation = 'source-in';
    copyContext.fillStyle = '#ffffff';
    copyContext.fillRect(0, 0, copy.width, copy.height);
    return copy;
}

async function loadSprite(folder) {
    if (sprites[folder]) {
        return;
    }
    const frames = await Promise.all([1, 2, 3].map((n) => loadImage(`${folder}/Frame${n}.png`)));
    sprites[folder] = { frames, flashes: frames.map(whiteVersion) };
}

function spriteKind(folder) {
    const name = folder.split('/').pop();
    return SPRITE_INFO[name] ? name : 'character';
}

/* ------------------------------------------------------------------ */
/* Background                                                          */
/* ------------------------------------------------------------------ */

// Drawn once into an off-screen canvas: grass tiles, tufts, flowers and a wall.
function buildBackground() {
    const layer = document.createElement('canvas');
    layer.width = WIDTH;
    layer.height = HEIGHT;
    const g = layer.getContext('2d');

    let seed = stageID * 9973 + 7;
    const random = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
    };

    for (let y = 0; y < HEIGHT; y += 32) {
        for (let x = 0; x < WIDTH; x += 32) {
            g.fillStyle = (x / 32 + y / 32) % 2 === 0 ? '#1b2a21' : '#1e2f25';
            g.fillRect(x, y, 32, 32);
        }
    }

    for (let i = 0; i < 140; i += 1) {
        const x = Math.floor(random() * WIDTH / 4) * 4;
        const y = Math.floor(random() * HEIGHT / 4) * 4;
        g.fillStyle = '#2f4a37';
        g.fillRect(x, y, 4, 8);
        g.fillRect(x + 6, y + 2, 4, 6);
        g.fillRect(x - 6, y + 4, 4, 4);
    }

    for (let i = 0; i < 18; i += 1) {
        const x = Math.floor(random() * WIDTH / 4) * 4;
        const y = Math.floor(random() * HEIGHT / 4) * 4;
        g.fillStyle = random() > 0.5 ? '#f7d038' : '#f59c9c';
        g.fillRect(x, y, 4, 4);
        g.fillRect(x - 4, y + 4, 4, 4);
        g.fillRect(x + 4, y + 4, 4, 4);
        g.fillRect(x, y + 8, 4, 4);
    }

    // Wall around the arena
    g.fillStyle = '#0d0d14';
    g.fillRect(0, 0, WIDTH, WALL);
    g.fillRect(0, HEIGHT - WALL, WIDTH, WALL);
    g.fillRect(0, 0, WALL, HEIGHT);
    g.fillRect(WIDTH - WALL, 0, WALL, HEIGHT);
    g.fillStyle = '#2a2a40';
    for (let x = 0; x < WIDTH; x += 32) {
        g.fillRect(x + 2, 4, 28, WALL - 8);
        g.fillRect(x + 2, HEIGHT - WALL + 4, 28, WALL - 8);
    }
    for (let y = WALL; y < HEIGHT - WALL; y += 32) {
        g.fillRect(4, y + 2, WALL - 8, 28);
        g.fillRect(WIDTH - WALL + 4, y + 2, WALL - 8, 28);
    }

    return layer;
}

/* ------------------------------------------------------------------ */
/* Setup                                                               */
/* ------------------------------------------------------------------ */

function createPlayer() {
    const folder = characterSprite(hero);
    const info = SPRITE_INFO.character;
    return {
        folder,
        info,
        x: WIDTH / 2,
        y: HEIGHT / 2 + 40,
        radius: info.radius,
        maxHealth: hero.stats.health,
        health: hero.stats.health,
        damage: hero.stats.damage,
        defence: hero.stats.defence,
        speed: hero.stats.speed,
        facing: { x: 1, y: 0 },
        flip: false,
        moving: false,
        animTime: 0,
        attackTime: 0,
        attackCooldown: 0,
        invulnerable: 0,
        flash: 0,
        push: { x: 0, y: 0 }
    };
}

// One wave per enemy type, split into waves of at most MAX_WAVE_SIZE.
function buildWaves() {
    const result = [];
    stage.enemies.forEach((enemy) => {
        let left = enemy.amount;
        while (left > 0) {
            const count = Math.min(MAX_WAVE_SIZE, left);
            result.push(Array(count).fill(enemy));
            left -= count;
        }
    });
    return result;
}

function createEnemy(type) {
    const folder = enemySprite(type);
    const info = SPRITE_INFO[spriteKind(folder)];

    // Spawn near the walls, away from the player.
    let x;
    let y;
    let tries = 0;
    do {
        const side = Math.floor(Math.random() * 4);
        const margin = WALL + info.radius + 10;
        x = side === 0 ? margin : side === 1 ? WIDTH - margin : margin + Math.random() * (WIDTH - margin * 2);
        y = side === 2 ? margin + 40 : side === 3 ? HEIGHT - margin : margin + 40 + Math.random() * (HEIGHT - margin * 2 - 40);
        tries += 1;
    } while (Math.hypot(x - player.x, y - player.y) < 220 && tries < 20);

    return {
        id: nextEnemyID++,
        name: type.name,
        folder,
        info,
        x,
        y,
        radius: info.radius,
        maxHealth: type.health,
        health: type.health,
        damage: type.damage,
        defence: type.defence,
        speed: type.speed || 70,
        flip: false,
        animTime: Math.random(),
        attackCooldown: 0.6,
        flash: 0,
        spawnTime: 0.4,
        push: { x: 0, y: 0 }
    };
}

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */

const MOVE_KEYS = {
    KeyW: [0, -1], ArrowUp: [0, -1],
    KeyS: [0, 1], ArrowDown: [0, 1],
    KeyA: [-1, 0], ArrowLeft: [-1, 0],
    KeyD: [1, 0], ArrowRight: [1, 0]
};

window.addEventListener('keydown', (event) => {
    if (MOVE_KEYS[event.code] || event.code === 'Space') {
        event.preventDefault();
    }
    keys.add(event.code);

    if (event.code === 'Escape') {
        togglePause();
    } else if ((event.code === 'Space' || event.code === 'KeyJ') && gameState === 'playing' && !event.repeat) {
        attack(player.facing);
    } else if (event.code === 'Enter' && gameState === 'ready') {
        startFight();
    }
});

window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', () => {
    keys.clear();
    if (gameState === 'playing') {
        togglePause();
    }
});

canvas.addEventListener('mousedown', (event) => {
    if (gameState !== 'playing') {
        return;
    }
    // Convert the click from screen pixels to canvas pixels and swing that way.
    const box = canvas.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * WIDTH;
    const y = ((event.clientY - box.top) / box.height) * HEIGHT;
    const dx = x - player.x;
    const dy = y - bodyY(player);
    const length = Math.hypot(dx, dy) || 1;
    attack({ x: dx / length, y: dy / length });
});

document.getElementById('pause-button').addEventListener('click', togglePause);

/* ------------------------------------------------------------------ */
/* Combat                                                              */
/* ------------------------------------------------------------------ */

// y of the middle of the body (entities stand on x/y = their feet).
function bodyY(entity) {
    return entity.y - 14 * entity.info.scale;
}

function addFloatingText(x, y, text, color) {
    floatingTexts.push({ x, y, text, color, time: 0.8 });
}

function attack(direction) {
    if (player.attackCooldown > 0) {
        return;
    }
    player.facing = { x: direction.x, y: direction.y };
    if (Math.abs(direction.x) > 0.2) {
        player.flip = direction.x < 0;
    }
    player.attackTime = ATTACK_TIME;
    player.attackCooldown = ATTACK_COOLDOWN;

    enemies.forEach((enemy) => {
        if (enemy.spawnTime > 0) {
            return;
        }
        const dx = enemy.x - player.x;
        const dy = bodyY(enemy) - bodyY(player);
        const distance = Math.hypot(dx, dy) || 1;
        const inReach = distance <= ATTACK_RANGE + enemy.radius;
        const inFront = (dx * direction.x + dy * direction.y) / distance >= ATTACK_ARC;
        const touching = distance <= enemy.radius + player.radius + 6;
        if (!inReach || !(inFront || touching)) {
            return;
        }

        const damage = hitDamage(player.damage, enemy.defence);
        enemy.health -= damage;
        enemy.flash = 0.12;
        // Big enemies are pushed back less.
        const weight = enemy.radius / 16;
        enemy.push.x = (dx / distance) * KNOCKBACK / weight;
        enemy.push.y = (dy / distance) * KNOCKBACK / weight;
        addFloatingText(enemy.x, bodyY(enemy) - 20, String(damage), '#ffffff');
    });
}

function hurtPlayer(enemy) {
    const damage = hitDamage(enemy.damage, player.defence);
    player.health = Math.max(0, player.health - damage);
    player.invulnerable = PLAYER_INVULNERABLE;
    player.flash = 0.15;
    const dx = player.x - enemy.x;
    const dy = player.y - enemy.y;
    const distance = Math.hypot(dx, dy) || 1;
    player.push.x = (dx / distance) * KNOCKBACK;
    player.push.y = (dy / distance) * KNOCKBACK;
    addFloatingText(player.x, bodyY(player) - 24, `-${damage}`, '#e5484d');
    updateHud();

    if (player.health <= 0) {
        lose();
    }
}

/* ------------------------------------------------------------------ */
/* Update                                                              */
/* ------------------------------------------------------------------ */

function keepInside(entity) {
    entity.x = Math.min(WIDTH - WALL - entity.radius, Math.max(WALL + entity.radius, entity.x));
    // Leave room for the head above the feet.
    const top = WALL + 26 * entity.info.scale;
    entity.y = Math.min(HEIGHT - WALL - 4, Math.max(top, entity.y));
}

function applyPush(entity, dt) {
    entity.x += entity.push.x * dt;
    entity.y += entity.push.y * dt;
    const fade = Math.exp(-12 * dt);
    entity.push.x *= fade;
    entity.push.y *= fade;
}

function updatePlayer(dt) {
    let mx = 0;
    let my = 0;
    Object.entries(MOVE_KEYS).forEach(([code, [x, y]]) => {
        if (keys.has(code)) {
            mx += x;
            my += y;
        }
    });

    player.moving = mx !== 0 || my !== 0;
    if (player.moving) {
        const length = Math.hypot(mx, my);
        mx /= length;
        my /= length;
        player.x += mx * player.speed * dt;
        player.y += my * player.speed * dt;
        player.animTime += dt;
        // Turn to face where you walk, but not in the middle of a swing.
        if (player.attackTime <= 0) {
            player.facing = { x: mx, y: my };
            if (mx !== 0) {
                player.flip = mx < 0;
            }
        }
    }

    applyPush(player, dt);
    keepInside(player);

    player.attackTime = Math.max(0, player.attackTime - dt);
    player.attackCooldown = Math.max(0, player.attackCooldown - dt);
    player.invulnerable = Math.max(0, player.invulnerable - dt);
    player.flash = Math.max(0, player.flash - dt);
}

function updateEnemies(dt) {
    enemies.forEach((enemy) => {
        enemy.flash = Math.max(0, enemy.flash - dt);
        enemy.attackCooldown = Math.max(0, enemy.attackCooldown - dt);
        enemy.animTime += dt;

        if (enemy.spawnTime > 0) {
            enemy.spawnTime -= dt;
            return;
        }

        // Walk towards the player.
        const dx = player.x - enemy.x;
        const dy = player.y - enemy.y;
        const distance = Math.hypot(dx, dy) || 1;
        const stunned = Math.hypot(enemy.push.x, enemy.push.y) > 110;
        if (!stunned && distance > enemy.radius + player.radius - 4) {
            enemy.x += (dx / distance) * enemy.speed * dt;
            enemy.y += (dy / distance) * enemy.speed * dt;
        }
        if (Math.abs(dx) > 2) {
            enemy.flip = dx < 0;
        }

        applyPush(enemy, dt);

        // Touching the player hurts them.
        if (
            distance < enemy.radius + player.radius + 6 &&
            enemy.attackCooldown <= 0 &&
            player.invulnerable <= 0 &&
            gameState === 'playing'
        ) {
            enemy.attackCooldown = ENEMY_ATTACK_COOLDOWN;
            hurtPlayer(enemy);
        }
    });

    // Push enemies apart so they do not stack on top of each other.
    for (let i = 0; i < enemies.length; i += 1) {
        for (let j = i + 1; j < enemies.length; j += 1) {
            const a = enemies[i];
            const b = enemies[j];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const distance = Math.hypot(dx, dy) || 1;
            const overlap = a.radius + b.radius - distance;
            if (overlap > 0) {
                a.x -= (dx / distance) * overlap / 2;
                a.y -= (dy / distance) * overlap / 2;
                b.x += (dx / distance) * overlap / 2;
                b.y += (dy / distance) * overlap / 2;
            }
        }
    }
    enemies.forEach(keepInside);

    // Remove defeated enemies.
    const alive = [];
    enemies.forEach((enemy) => {
        if (enemy.health > 0) {
            alive.push(enemy);
        } else {
            kills += 1;
            addFloatingText(enemy.x, bodyY(enemy) - 30, 'KO!', '#f7d038');
        }
    });
    if (alive.length !== enemies.length) {
        enemies = alive;
        updateHud();
    }
}

function updateWaves(dt) {
    if (waveBanner.time > 0) {
        waveBanner.time -= dt;
    }

    if (spawnQueue.length > 0) {
        spawnTimer -= dt;
        if (spawnTimer <= 0 && waveBanner.time <= 0.5) {
            enemies.push(createEnemy(spawnQueue.shift()));
            spawnTimer = SPAWN_DELAY;
        }
        return;
    }

    if (enemies.length > 0) {
        return;
    }

    if (waveIndex + 1 >= waves.length) {
        win();
        return;
    }

    nextWaveTimer -= dt;
    if (nextWaveTimer <= 0) {
        startWave(waveIndex + 1);
    }
}

function startWave(index) {
    waveIndex = index;
    spawnQueue = [...waves[index]];
    spawnTimer = 0;
    nextWaveTimer = 1.2;
    const isBoss = index === waves.length - 1 && waves[index][0].health >= 400;
    waveBanner = { text: isBoss ? 'BOSS WAVE!' : `WAVE ${index + 1}`, time: 1.6 };
    updateHud();
}

function updateFloatingTexts(dt) {
    floatingTexts.forEach((text) => {
        text.time -= dt;
        text.y -= 40 * dt;
    });
    floatingTexts = floatingTexts.filter((text) => text.time > 0);
}

/* ------------------------------------------------------------------ */
/* Drawing                                                             */
/* ------------------------------------------------------------------ */

function frameIndex(entity, moving) {
    if (!moving) {
        return 1; // Frame2 = standing
    }
    return WALK_CYCLE[Math.floor(entity.animTime * 8) % WALK_CYCLE.length] - 1;
}

function drawShadow(entity) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.ellipse(entity.x, entity.y, entity.radius * 1.1, entity.radius * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();
}

function drawSprite(entity, moving, alpha) {
    const sprite = sprites[entity.folder];
    const index = frameIndex(entity, moving);
    const scale = entity.info.scale;
    const size = 32 * scale;
    const left = -size / 2;
    const top = entity.y - entity.info.feet * scale;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(Math.round(entity.x), 0);
    if (entity.flip) {
        ctx.scale(-1, 1);
    }
    ctx.drawImage(sprite.frames[index], left, Math.round(top), size, size);
    if (entity.flash > 0) {
        ctx.drawImage(sprite.flashes[index], left, Math.round(top), size, size);
    }
    ctx.restore();
}

function drawHealthBar(entity, width) {
    const scale = entity.info.scale;
    const x = Math.round(entity.x - width / 2);
    const y = Math.round(entity.y - entity.info.feet * scale + 2 * scale - 12);
    const ratio = Math.max(0, entity.health / entity.maxHealth);

    ctx.fillStyle = '#000';
    ctx.fillRect(x - 2, y - 2, width + 4, 10);
    ctx.fillStyle = '#8f1f23';
    ctx.fillRect(x, y, width, 6);
    ctx.fillStyle = ratio > 0.35 ? '#4ade80' : '#f7d038';
    ctx.fillRect(x, y, Math.round(width * ratio), 6);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
    ctx.fillRect(x, y + 4, Math.round(width * ratio), 2);
}

function drawSlash() {
    if (player.attackTime <= 0) {
        return;
    }
    const progress = 1 - player.attackTime / ATTACK_TIME;
    const angle = Math.atan2(player.facing.y, player.facing.x);
    const start = angle - 1.1;
    const end = start + 2.2 * Math.min(1, progress * 1.6);
    const cx = player.x;
    const cy = bodyY(player);

    ctx.save();
    ctx.globalAlpha = 1 - progress * 0.6;
    ctx.lineCap = 'butt';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, ATTACK_RANGE - 8, start, end);
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(cx, cy, ATTACK_RANGE - 8, start, end);
    ctx.stroke();
    ctx.strokeStyle = '#f7d038';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, ATTACK_RANGE - 14, start, end);
    ctx.stroke();
    ctx.restore();
}

function drawOutlinedText(text, x, y, size, color) {
    ctx.font = `bold ${size}px "Courier New", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(3, size / 6);
    ctx.strokeStyle = '#000';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
}

function draw() {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(background, 0, 0);

    if (!player) {
        return;
    }

    // Draw everything from back to front so lower things overlap higher ones.
    const things = [...enemies, player].sort((a, b) => a.y - b.y);
    things.forEach(drawShadow);
    things.forEach((entity) => {
        if (entity === player) {
            // Blink while invulnerable after a hit.
            const blink = player.invulnerable > 0 && Math.floor(player.invulnerable * 12) % 2 === 0;
            drawSprite(player, player.moving, blink ? 0.35 : 1);
        } else {
            const alpha = entity.spawnTime > 0 ? 1 - entity.spawnTime / 0.4 : 1;
            drawSprite(entity, true, Math.max(0, alpha));
        }
    });

    drawSlash();

    enemies.forEach((enemy) => {
        if (enemy.spawnTime <= 0) {
            drawHealthBar(enemy, Math.max(36, enemy.radius * 2.4));
        }
    });
    drawHealthBar(player, 40);

    floatingTexts.forEach((text) => {
        ctx.globalAlpha = Math.min(1, text.time * 2);
        drawOutlinedText(text.text, text.x, text.y, 18, text.color);
        ctx.globalAlpha = 1;
    });

    if (waveBanner.time > 0) {
        const alpha = Math.min(1, waveBanner.time * 2);
        ctx.globalAlpha = alpha;
        drawOutlinedText(waveBanner.text, WIDTH / 2, HEIGHT / 2 - 60, 48, '#f7d038');
        ctx.globalAlpha = 1;
    }
}

/* ------------------------------------------------------------------ */
/* Loop                                                                */
/* ------------------------------------------------------------------ */

function loop(time) {
    const dt = Math.min(1 / 30, (time - lastTime) / 1000 || 0);
    lastTime = time;

    if (gameState === 'playing') {
        updatePlayer(dt);
        updateEnemies(dt);
        if (gameState === 'playing') {
            updateWaves(dt);
        }
    }
    if (gameState !== 'paused') {
        updateFloatingTexts(dt);
    }

    draw();
    requestAnimationFrame(loop);
}

/* ------------------------------------------------------------------ */
/* HUD and screens                                                     */
/* ------------------------------------------------------------------ */

function updateHud() {
    if (!player) {
        return;
    }
    const ratio = player.health / player.maxHealth;
    const bar = document.getElementById('hud-health');
    bar.querySelector('span').style.width = `${ratio * 100}%`;
    bar.classList.toggle('low', ratio <= 0.35);
    document.getElementById('hud-hp').textContent = `HP ${player.health} / ${player.maxHealth}`;
    document.getElementById('wave-text').textContent =
        `${Math.max(1, waveIndex + 1)}/${waves.length}`;
    document.getElementById('kill-text').textContent = `${kills}/${totalEnemies}`;
}

function showOverlay(className, children) {
    overlayPanel.className = `panel overlay-panel ${className || ''}`.trim();
    overlayPanel.replaceChildren(...children);
    overlay.hidden = false;
}

function heading(text) {
    const element = document.createElement('h2');
    element.textContent = text;
    return element;
}

function paragraph(text, className) {
    const element = document.createElement('p');
    element.textContent = text;
    if (className) {
        element.className = className;
    }
    return element;
}

function actions(...buttons) {
    const row = document.createElement('div');
    row.className = 'dialog-actions';
    row.append(...buttons);
    return row;
}

function linkButton(label, href, className) {
    const link = document.createElement('a');
    link.className = `pixel-btn ${className || ''}`.trim();
    link.href = href;
    link.textContent = label;
    return link;
}

function showReadyScreen() {
    gameState = 'ready';

    const lineup = document.createElement('div');
    lineup.className = 'overlay-sprites';
    lineup.appendChild(spriteImage(characterSprite(hero), hero.name));
    const versus = paragraph('VS');
    versus.style.alignSelf = 'center';
    lineup.appendChild(versus);
    stage.enemies.forEach((enemy) => lineup.appendChild(spriteImage(enemySprite(enemy), enemy.name)));

    const startButton = createButton('Start!');
    startButton.addEventListener('click', startFight);

    showOverlay('', [
        heading(stage.name),
        paragraph(`${hero.name} · LV ${hero.level}`, 'muted'),
        lineup,
        statList(hero.stats),
        paragraph(`${waves.length} waves · ${totalEnemies} enemies`, 'muted'),
        actions(linkButton('Back', './game.html', 'secondary'), startButton)
    ]);
    startButton.focus();
}

function startFight() {
    overlay.hidden = true;
    hud.hidden = false;
    gameState = 'playing';
    canvas.focus();
    startWave(0);
}

function togglePause() {
    if (gameState === 'playing') {
        gameState = 'paused';
        keys.clear();
        const resume = createButton('Resume');
        resume.addEventListener('click', togglePause);
        showOverlay('', [
            heading('Paused'),
            paragraph(`Wave ${waveIndex + 1}/${waves.length} · ${kills}/${totalEnemies} defeated`, 'muted'),
            actions(linkButton('Flee', './game.html', 'danger'), resume)
        ]);
        resume.focus();
    } else if (gameState === 'paused') {
        overlay.hidden = true;
        gameState = 'playing';
    }
}

function lose() {
    gameState = 'lost';
    const retry = createButton('Retry');
    retry.addEventListener('click', () => window.location.reload());
    showOverlay('defeat', [
        heading('You died!'),
        paragraph(`You defeated ${kills} of ${totalEnemies} enemies.`),
        paragraph('Upgrade your character or try a different one.', 'muted'),
        actions(linkButton('Back to map', './game.html', 'secondary'), retry)
    ]);
    retry.focus();
}

async function win() {
    gameState = 'won';
    showOverlay('victory', [heading('Victory!'), paragraph('Saving progress...', 'muted')]);

    try {
        const result = await requestJSON(
            `/profile/${profileID}/stage/${stage.id}/complete`,
            jsonRequest('POST', { kills })
        );

        const rewards = document.createElement('ul');
        rewards.className = 'reward-list';
        const addReward = (text) => {
            const item = document.createElement('li');
            item.textContent = text;
            rewards.appendChild(item);
        };
        if (result.alreadyCompleted) {
            addReward('Stage was already cleared - no new rewards.');
        } else {
            addReward(`+${result.reward} money (now ${result.money})`);
            addReward(`Profile LV ${result.profileLevel}`);
            addReward(`${hero.name} LV ${result.characterLevel}`);
            if (result.nextStageID) {
                addReward('New stage unlocked!');
            }
        }

        const buttons = [linkButton('Back to map', './game.html', result.nextStageID ? 'secondary' : '')];
        if (result.nextStageID) {
            buttons.push(linkButton('Next stage', `./fight.html?stage=${result.nextStageID}`));
        }
        showOverlay('victory', [
            heading('Victory!'),
            paragraph(`${stage.name} cleared with ${player.health}/${player.maxHealth} HP left.`),
            rewards,
            actions(...buttons)
        ]);
    } catch (error) {
        const retry = createButton('Try again');
        retry.addEventListener('click', win);
        showOverlay('victory', [
            heading('Victory!'),
            paragraph(`Could not save progress: ${error.message}`),
            actions(linkButton('Back to map', './game.html', 'secondary'), retry)
        ]);
    }
}

function showLoadError(message) {
    gameState = 'loading';
    showOverlay('defeat', [
        heading('Cannot fight'),
        paragraph(message),
        actions(linkButton('Back to map', './game.html'))
    ]);
}

/* ------------------------------------------------------------------ */
/* Start                                                               */
/* ------------------------------------------------------------------ */

async function startFightPage() {
    background = buildBackground();
    requestAnimationFrame(loop);

    if (!profileID) {
        showLoadError('Choose a profile first.');
        return;
    }

    try {
        const [characterData, stageData] = await Promise.all([
            loadCharacters(profileID),
            requestJSON(`/profile/${profileID}/stage`)
        ]);
        stage = stageData.find((item) => item.id === stageID);
        hero = characterData.find((character) => character.selected && character.unlocked);

        if (!stage) {
            showLoadError('This stage does not exist.');
            return;
        }
        if (!stage.unlocked) {
            showLoadError('This stage is still locked.');
            return;
        }
        if (stage.enemies.length === 0) {
            showLoadError('This stage has no enemies yet.');
            return;
        }
        if (!hero) {
            showLoadError('Select a character in the HERO menu first.');
            return;
        }

        document.getElementById('stage-title').textContent = `Stage ${stage.stageNumber}: ${stage.name}`;
        document.title = `${stage.name} - Absolutly Super Survival`;

        await loadSprite(characterSprite(hero));
        await Promise.all(stage.enemies.map((enemy) => loadSprite(enemySprite(enemy))));

        player = createPlayer();
        waves = buildWaves();
        totalEnemies = stage.enemies.reduce((sum, enemy) => sum + enemy.amount, 0);

        const portrait = document.getElementById('hud-portrait');
        portrait.dataset.sprite = characterSprite(hero);
        portrait.src = `${portrait.dataset.sprite}/Frame2.png`;
        document.getElementById('hud-name').textContent = `${hero.name} LV ${hero.level}`;
        updateHud();
        showReadyScreen();
    } catch (error) {
        showLoadError(error.message);
    }
}

startFightPage();
