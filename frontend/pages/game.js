const profileID = localStorage.getItem('profile');
const statusElement = document.getElementById('status');
const battleElement = document.getElementById('battle');
let profile;
let characters = [];
let stages = [];
let currentRun;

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

function showStatus(message) {
    statusElement.textContent = message;
}

function showError(error) {
    showStatus(error.message);
    console.error(error);
}

async function loadGameData() {
    const [profileData, characterData, stageData] = await Promise.all([
        requestJSON(`/profile/${profileID}`),
        requestJSON(`/character/${profileID}`),
        requestJSON(`/profile/${profileID}/stage`)
    ]);

    profile = profileData.profile[0];
    characters = characterData.character;
    stages = stageData;

    document.getElementById('profileName').textContent = `Name: ${profile.name}`;
    document.getElementById('profileLevel').textContent = `Level: ${profile.level}`;
    document.getElementById('profileMoney').textContent = `Money: ${profile.money}`;
    document.getElementById('profileSlot').textContent = profile.slot;

    renderCharacters();
    renderStages();
}

function addActionButton(parent, label, action, disabled) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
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
}

function renderCharacters() {
    const characterList = document.getElementById('character-buttons');
    characterList.replaceChildren();

    characters.forEach((character) => {
        const characterItem = document.createElement('article');
        const heading = document.createElement('h3');
        heading.textContent = character.name;

        const details = document.createElement('p');
        details.textContent = character.unlocked
            ? `Level ${character.level}${character.selected ? ' - Selected' : ''}`
            : `Locked - Unlock cost: ${character.unlock_cost}`;

        characterItem.append(heading, details);

        if (character.unlocked) {
            if (!character.selected) {
                addActionButton(characterItem, 'Select', async () => {
                    await requestJSON(
                        `/profile/${profileID}/character/${character.id}/select`,
                        { method: 'PATCH' }
                    );
                    await loadGameData();
                    showStatus(`${character.name} selected.`);
                });
            }

            addActionButton(
                characterItem,
                `Upgrade (cost: ${character.upgrade_cost})`,
                async () => {
                    const result = await requestJSON(
                        `/character/${character.id}/level`,
                        jsonRequest('PATCH', { profileID })
                    );
                    await loadGameData();
                    showStatus(
                        `${character.name} upgraded to level ${result.level}. ` +
                        `Spent ${result.cost} money.`
                    );
                },
                profile.money < character.upgrade_cost
            );
        } else {
            addActionButton(
                characterItem,
                `Unlock (cost: ${character.unlock_cost})`,
                async () => {
                    const result = await requestJSON(
                        `/character/${character.id}/unlock`,
                        jsonRequest('PATCH', { profileID })
                    );
                    await loadGameData();
                    showStatus(
                        `${character.name} unlocked. Spent ${result.cost} money.`
                    );
                },
                profile.money < character.unlock_cost
            );
        }

        characterList.appendChild(characterItem);
    });
}

function renderStages() {
    const stageList = document.getElementById('stage-buttons');
    stageList.replaceChildren();

    stages.forEach((stage) => {
        const stageItem = document.createElement('article');
        const heading = document.createElement('h3');
        heading.textContent = `Stage ${stage.stageNumber}: ${stage.name}`;
        stageItem.appendChild(heading);

        const enemyList = document.createElement('ul');
        stage.enemies.forEach((enemy) => {
            const enemyItem = document.createElement('li');
            enemyItem.textContent =
                `${enemy.amount} × ${enemy.name} (HP ${enemy.health}, damage ${enemy.damage})`;
            enemyList.appendChild(enemyItem);
        });
        stageItem.appendChild(enemyList);

        const progress = document.createElement('p');
        progress.textContent = !stage.unlocked
            ? 'Locked'
            : stage.completed
                ? 'Completed - replay gives no extra rewards'
                : 'Unlocked';
        stageItem.appendChild(progress);

        addActionButton(
            stageItem,
            stage.completed ? 'Replay stage' : 'Play stage',
            () => startStage(stage),
            !stage.unlocked || stage.enemies.length === 0
        );
        stageList.appendChild(stageItem);
    });
}

function startStage(stage) {
    const enemyQueue = [];
    stage.enemies.forEach((enemy) => {
        for (let count = 0; count < enemy.amount; count += 1) {
            enemyQueue.push(enemy.name);
        }
    });

    currentRun = {
        kills: 0,
        stageID: stage.id,
        enemyQueue
    };
    renderBattle();
}

function renderBattle() {
    battleElement.replaceChildren();
    if (!currentRun) {
        const message = document.createElement('p');
        message.textContent = 'No stage in progress.';
        battleElement.appendChild(message);
        return;
    }

    const progress = document.createElement('p');
    progress.textContent =
        `Defeated ${currentRun.kills} of ${currentRun.enemyQueue.length} mobs.`;
    battleElement.appendChild(progress);

    if (currentRun.kills < currentRun.enemyQueue.length) {
        const enemyName = currentRun.enemyQueue[currentRun.kills];
        addActionButton(battleElement, `Defeat ${enemyName}`, () => {
            currentRun.kills += 1;
            renderBattle();
        });
        return;
    }

    addActionButton(battleElement, 'Complete stage', async () => {
        const result = await requestJSON(
            `/profile/${profileID}/stage/${currentRun.stageID}/complete`,
            jsonRequest('POST', { kills: currentRun.kills })
        );
        currentRun = undefined;
        renderBattle();
        await loadGameData();

        if (result.alreadyCompleted) {
            showStatus('Stage replayed. It was already completed, so no reward was given.');
        } else {
            showStatus(
                `Stage complete! Earned ${result.reward} money. ` +
                `Profile level ${result.profileLevel}, character level ${result.characterLevel}.`
            );
        }
    });
}

async function startGamePage() {
    if (!profileID || !/^[1-9]\d*$/.test(profileID)) {
        showStatus('Choose a profile before opening the game.');
        const link = document.createElement('a');
        link.href = './profile.html';
        link.textContent = 'Choose profile';
        statusElement.append(' ', link);
        return;
    }

    try {
        await loadGameData();
        renderBattle();
    } catch (error) {
        showError(error);
    }
}

startGamePage();
