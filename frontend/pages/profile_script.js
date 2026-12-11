// Profile select page: one card per save slot with its selected character.

function statBadge(label, value) {
    const badge = document.createElement('span');
    badge.className = 'stat';
    const name = document.createElement('span');
    name.className = 'stat-label';
    name.textContent = label;
    badge.append(name, ` ${value}`);
    return badge;
}

async function profileCard(profile) {
    const { character } = await requestJSON(`/character/${profile.id}`);
    const hero = character.find((item) => item.selected && item.unlocked);
    const unlocked = character.filter((item) => item.unlocked).length;

    // localStorage remembers the chosen profile for the game pages.
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'profile-card';
    card.addEventListener('click', () => {
        localStorage.setItem('profile', String(profile.id));
        window.location.href = './game.html';
    });

    const slot = document.createElement('span');
    slot.className = 'slot';
    slot.textContent = `Slot ${profile.slot}`;

    const name = document.createElement('h2');
    name.textContent = profile.name;

    const portrait = document.createElement('div');
    portrait.className = 'portrait';
    portrait.appendChild(spriteImage(characterSprite(hero), hero ? hero.name : ''));

    const heroName = document.createElement('span');
    heroName.textContent = hero ? `${hero.name} · LV ${hero.level}` : 'No character selected';

    const stats = document.createElement('div');
    stats.className = 'stats';
    const money = statBadge('', profile.money);
    money.prepend(iconElement('coin', 2));
    stats.append(statBadge('LV', profile.level), money, statBadge('HEROES', `${unlocked}/${character.length}`));

    card.append(slot, name, portrait, heroName, stats);
    return card;
}

async function loadProfiles() {
    const container = document.getElementById('profiles');
    try {
        const { profile } = await requestJSON('/profile');
        const cards = await Promise.all(profile.map(profileCard));
        container.replaceChildren(...cards);
    } catch (error) {
        container.replaceChildren();
        showError(error);
    }
}

loadProfiles();
