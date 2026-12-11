// Stage map page. Helpers like requestJSON, spriteImage and statList come from ../common.js.
const profileID = getProfileID();
const statusElement = document.getElementById('status');
const stageMapElement = document.getElementById('stage-map');
const drawerElement = document.getElementById('drawer');
const drawerToggle = document.getElementById('drawer-toggle');
const characterListElement = document.getElementById('character-list');
const stageDialog = document.getElementById('stage-dialog');
const stageDialogContent = document.getElementById('stage-dialog-content');

let profile;
let characters = [];
let stages = [];

function selectedCharacter() {
    return characters.find((character) => character.selected && character.unlocked);
}

/* ------------------------------------------------------------------ */
/* Loading                                                             */
/* ------------------------------------------------------------------ */

async function loadGameData() {
    const [profileData, characterData, stageData] = await Promise.all([
        requestJSON(`/profile/${profileID}`),
        loadCharacters(profileID),
        requestJSON(`/profile/${profileID}/stage`)
    ]);

    profile = profileData.profile[0];
    characters = characterData;
    stages = stageData;

    renderTopBar();
    renderStageMap();
    renderDrawer();
}

/* ------------------------------------------------------------------ */
/* Top bar                                                             */
/* ------------------------------------------------------------------ */

function renderTopBar() {
    document.getElementById('profileName').textContent = profile.name;
    document.getElementById('profileLevel').textContent = profile.level;
    document.getElementById('profileMoney').textContent = profile.money;
    document.getElementById('profileSlot').textContent = profile.slot;
}

/* ------------------------------------------------------------------ */
/* Stage map                                                           */
/* ------------------------------------------------------------------ */

const STAGE_SPACING = 150;
const STAGE_TOP = 70;
const STAGE_BOTTOM = 90;
// Horizontal positions (in % of the map width) that make the path wind.
const STAGE_COLUMNS = [50, 78, 50, 22];

function stagePosition(index) {
    return {
        x: STAGE_COLUMNS[index % STAGE_COLUMNS.length],
        y: STAGE_TOP + index * STAGE_SPACING
    };
}

// The stage the player should play next: first unlocked, not yet completed one.
function nextStage() {
    return stages.find((stage) => stage.unlocked && !stage.completed);
}

function renderStageMap() {
    stageMapElement.replaceChildren();
    const height = STAGE_TOP + (stages.length - 1) * STAGE_SPACING + STAGE_BOTTOM;
    stageMapElement.style.height = `${height}px`;

    // The path is an SVG behind the stage circles. x uses % of the width, y uses px.
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.classList.add('stage-path');
    svg.setAttribute('viewBox', `0 0 100 ${height}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');

    const borders = [];
    const fills = [];
    for (let index = 1; index < stages.length; index += 1) {
        const from = stagePosition(index - 1);
        const to = stagePosition(index);
        const middleY = (from.y + to.y) / 2;
        const d = `M ${from.x} ${from.y} C ${from.x} ${middleY}, ${to.x} ${middleY}, ${to.x} ${to.y}`;

        const border = document.createElementNS(svgNS, 'path');
        border.setAttribute('d', d);
        border.setAttribute('vector-effect', 'non-scaling-stroke');
        border.classList.add('road', 'road-border');
        borders.push(border);

        const fill = document.createElementNS(svgNS, 'path');
        fill.setAttribute('d', d);
        fill.setAttribute('vector-effect', 'non-scaling-stroke');
        fill.classList.add('road', 'road-fill');
        if (stages[index].completed) {
            fill.classList.add('done');
        } else if (stages[index].unlocked) {
            fill.classList.add('open');
        }
        fills.push(fill);
    }
    // Draw all borders first so the road fills overlap cleanly at the joins.
    svg.append(...borders, ...fills);
    stageMapElement.appendChild(svg);

    const heroStage = nextStage() || [...stages].reverse().find((stage) => stage.unlocked);

    stages.forEach((stage, index) => {
        const position = stagePosition(index);
        const node = document.createElement('div');
        node.className = 'stage-node';
        node.style.left = `${position.x}%`;
        node.style.top = `${position.y}px`;

        if (!stage.unlocked) {
            node.classList.add('locked');
        } else if (stage.completed) {
            node.classList.add('completed');
        } else {
            node.classList.add('current');
        }

        const circle = document.createElement('button');
        circle.type = 'button';
        circle.className = 'stage-circle';
        circle.disabled = !stage.unlocked;

        if (stage.unlocked) {
            circle.textContent = stage.stageNumber;
            circle.setAttribute(
                'aria-label',
                `Stage ${stage.stageNumber}: ${stage.name}${stage.completed ? ' (completed)' : ''}`
            );
            circle.addEventListener('click', () => openStageDialog(stage));
        } else {
            circle.appendChild(pixelArt('lock', 3));
            circle.setAttribute('aria-label', `Stage ${stage.stageNumber}: locked`);
        }

        const wrapper = document.createElement('div');
        wrapper.style.position = 'relative';
        wrapper.appendChild(circle);

        if (stage.completed) {
            const star = pixelArt('star', 3);
            star.classList.add('stage-star');
            wrapper.appendChild(star);
        }

        if (heroStage && stage.id === heroStage.id) {
            const hero = spriteImage(characterSprite(selectedCharacter()));
            hero.className = 'stage-hero';
            wrapper.appendChild(hero);
        }

        const label = document.createElement('span');
        label.className = 'stage-label';
        label.textContent = stage.unlocked ? stage.name : '???';

        node.append(wrapper, label);
        stageMapElement.appendChild(node);
    });
}

/* ------------------------------------------------------------------ */
/* Stage dialog                                                        */
/* ------------------------------------------------------------------ */

function enemyStat(icon, value) {
    const item = document.createElement('span');
    item.append(iconElement(icon, 2), String(value));
    return item;
}

function openStageDialog(stage) {
    stageDialogContent.replaceChildren();

    const heading = document.createElement('h2');
    heading.textContent = `Stage ${stage.stageNumber}: ${stage.name}`;

    const info = document.createElement('p');
    info.className = 'muted';
    info.textContent = stage.completed
        ? 'Completed - replaying gives no extra rewards.'
        : 'Defeat every enemy to clear the stage.';

    const enemyList = document.createElement('div');
    enemyList.className = 'enemy-list';
    stage.enemies.forEach((enemy) => {
        const row = document.createElement('div');
        row.className = 'enemy-row';

        const details = document.createElement('div');
        details.textContent = `${enemy.amount} × ${enemy.name}`;
        const stats = document.createElement('div');
        stats.className = 'enemy-row-stats';
        stats.append(
            enemyStat('heart', enemy.health),
            enemyStat('sword', enemy.damage),
            enemyStat('shield', enemy.defence),
            enemyStat('boot', enemy.speed)
        );
        details.appendChild(stats);

        row.append(spriteImage(enemySprite(enemy), enemy.name), details);
        enemyList.appendChild(row);
    });
    if (stage.enemies.length === 0) {
        enemyList.textContent = 'No enemies in this stage yet.';
    }

    stageDialogContent.append(heading, info, enemyList);

    const hero = selectedCharacter();
    if (!hero) {
        const warning = document.createElement('p');
        warning.className = 'muted';
        warning.textContent = 'Select a character in the HERO menu before playing.';
        stageDialogContent.appendChild(warning);
    }

    const actions = document.createElement('div');
    actions.className = 'dialog-actions';

    const closeButton = createButton('Close', 'secondary');
    closeButton.addEventListener('click', () => stageDialog.close());

    const playButton = createButton(stage.completed ? 'Replay' : 'Fight!');
    playButton.disabled = !hero || stage.enemies.length === 0;
    playButton.addEventListener('click', () => {
        window.location.href = `./fight.html?stage=${stage.id}`;
    });

    actions.append(closeButton, playButton);
    stageDialogContent.appendChild(actions);
    stageDialog.showModal();
}

/* ------------------------------------------------------------------ */
/* Character drawer                                                    */
/* ------------------------------------------------------------------ */

function setDrawerOpen(open) {
    drawerElement.classList.toggle('open', open);
    drawerToggle.setAttribute('aria-expanded', String(open));
    document.getElementById('drawer-tab-arrow').innerHTML = open ? '&#9654;' : '&#9664;';
}

drawerToggle.addEventListener('click', () => {
    setDrawerOpen(!drawerElement.classList.contains('open'));
});

function renderDrawer() {
    renderCurrentCharacter();
    renderCharacterList();
}

function renderCurrentCharacter() {
    const container = document.getElementById('current-character');
    container.replaceChildren();
    const hero = selectedCharacter();

    if (!hero) {
        const message = document.createElement('p');
        message.className = 'muted';
        message.textContent = 'No character selected. Pick one below.';
        container.appendChild(message);
        characterListElement.hidden = false;
        return;
    }

    const portrait = document.createElement('div');
    portrait.className = 'portrait';
    portrait.appendChild(spriteImage(characterSprite(hero), `${hero.name} portrait`));

    const name = document.createElement('p');
    name.className = 'character-name';
    name.textContent = hero.name;

    const level = document.createElement('p');
    level.className = 'character-level';
    level.textContent = `LV ${hero.level}`;

    // Green numbers show what the stats become after the next upgrade.
    const stats = statList(hero.stats, hero.nextStats);

    const actions = document.createElement('div');
    actions.className = 'drawer-actions';

    addActionButton(
        actions,
        `Upgrade (${hero.upgrade_cost})`,
        async () => {
            const result = await requestJSON(
                `/character/${hero.id}/level`,
                jsonRequest('PATCH', { profileID })
            );
            await loadGameData();
            showStatus(`${hero.name} upgraded to LV ${result.level}. Spent ${result.cost} money.`);
        },
        profile.money < hero.upgrade_cost,
        'full'
    );

    const changeButton = createButton(
        characterListElement.hidden ? 'Change character' : 'Hide characters',
        'secondary full'
    );
    changeButton.addEventListener('click', () => {
        characterListElement.hidden = !characterListElement.hidden;
        renderCurrentCharacter();
    });
    actions.appendChild(changeButton);

    container.append(portrait, name, level, stats, actions);
}

function renderCharacterList() {
    characterListElement.replaceChildren();

    const heading = document.createElement('h3');
    heading.textContent = 'All characters';
    characterListElement.appendChild(heading);

    characters.forEach((character) => {
        const row = document.createElement('div');
        row.className = 'character-row';
        if (character.selected) {
            row.classList.add('selected');
        }
        if (!character.unlocked) {
            row.classList.add('locked');
        }

        const info = document.createElement('div');
        info.className = 'character-row-info';
        info.textContent = character.name;
        const details = document.createElement('small');
        const { health, damage, defence, speed } = character.stats;
        details.textContent = character.unlocked
            ? `LV ${character.level} · HP ${health} · DMG ${damage}`
            : `HP ${health} · DMG ${damage} · DEF ${defence} · SPD ${speed}`;
        info.appendChild(details);

        row.append(spriteImage(characterSprite(character), ''), info);

        if (!character.unlocked) {
            addActionButton(
                row,
                `Unlock ${character.unlock_cost}`,
                async () => {
                    const result = await requestJSON(
                        `/character/${character.id}/unlock`,
                        jsonRequest('PATCH', { profileID })
                    );
                    await loadGameData();
                    showStatus(`${character.name} unlocked. Spent ${result.cost} money.`);
                },
                profile.money < character.unlock_cost,
                'small'
            );
        } else if (!character.selected) {
            addActionButton(
                row,
                'Select',
                async () => {
                    await requestJSON(
                        `/profile/${profileID}/character/${character.id}/select`,
                        { method: 'PATCH' }
                    );
                    characterListElement.hidden = true;
                    await loadGameData();
                    showStatus(`${character.name} selected.`);
                },
                false,
                'small'
            );
        }

        characterListElement.appendChild(row);
    });
}

/* ------------------------------------------------------------------ */
/* Start                                                               */
/* ------------------------------------------------------------------ */

async function startGamePage() {
    document.getElementById('coinIcon').appendChild(pixelArt('coin', 2));

    if (!profileID) {
        showStatus('Choose a profile before opening the game.', true);
        const link = document.createElement('a');
        link.href = './profile.html';
        link.textContent = 'Choose profile';
        statusElement.append(' ', link);
        return;
    }

    try {
        await loadGameData();
    } catch (error) {
        // Keep the message on screen; the page cannot work without the data.
        showStatus(error.message, true);
        console.error(error);
    }
}

startGamePage();
