const assert = require('node:assert/strict');
const { once } = require('node:events');
const { after, before, test } = require('node:test');
const { createDatabaseFixture } = require('../test-support/database-fixture');
const {
  characterStats,
  characterUnlockCost,
  characterUpgradeCost,
  stageClearReward
} = require('../game');

let fixture;
let database;
let app;
let server;
let baseURL;

before(async () => {
  fixture = await createDatabaseFixture();
  process.env.GAME_DATABASE_PATH = fixture.filename;
  database = require('../database');
  await database.getProfiles();

  app = require('../main');
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseURL = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }
  if (database) {
    await database.close();
  }
  if (fixture) {
    await fixture.cleanup();
  }
  delete process.env.GAME_DATABASE_PATH;
});

async function request(route, options) {
  const response = await fetch(`${baseURL}${route}`, options);
  return {
    status: response.status,
    body: await response.json()
  };
}

function jsonRequest(method, body) {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  };
}

test('calculates game economy costs and rewards', () => {
  assert.equal(characterUnlockCost(3), 300);
  assert.equal(characterUpgradeCost(2), 200);
  assert.equal(stageClearReward(3, 1), 125);
  assert.throws(() => characterUnlockCost(0), /positive integer/);
  assert.throws(() => stageClearReward(-1, 1), /non-negative integer/);
});

test('scales character stats with level', () => {
  const base = { health: 120, damage: 30, defence: 5, speed: 150 };
  assert.deepEqual(characterStats(base, 1), base);
  assert.deepEqual(characterStats(base, 3), { health: 144, damage: 36, defence: 6, speed: 150 });
  assert.throws(() => characterStats(base, 0), /positive integer/);
});

test('lists profile, characters, and stage details through the API', async () => {
  const profile = await request('/profile/1');
  assert.equal(profile.status, 200);
  assert.equal(profile.body.profile[0].name, 'Profile One');

  const characters = await request('/character/1');
  assert.equal(characters.status, 200);
  assert.equal(characters.body.character[0].selected, 1);
  assert.equal(characters.body.character[1].unlock_cost, 200);
  // The fixture has no stat columns, so the migration defaults are used.
  assert.deepEqual(characters.body.character[0].stats,
    { health: 120, damage: 30, defence: 5, speed: 150 });
  assert.equal(characters.body.character[0].nextStats.health, 132);

  const stages = await request('/profile/1/stage');
  assert.equal(stages.status, 200);
  assert.equal(stages.body[0].unlocked, true);
  assert.equal(stages.body[1].unlocked, false);

  const stage = await request('/stage/1');
  assert.equal(stage.status, 200);
  assert.equal(stage.body.enemies.reduce((count, enemy) => count + enemy.amount, 0), 3);
  // The migration gives known enemies (like Slime) their own speed.
  assert.equal(stage.body.enemies[0].speed, 65);
});

test('charges for unlocks and upgrades, and persists character selection', async () => {
  let result = await request(
    '/character/2/unlock',
    jsonRequest('PATCH', { profileID: 2 })
  );
  assert.equal(result.status, 409);
  assert.equal((await database.getProfile(2)).money, 1);

  await database.run('UPDATE profile SET money = 500 WHERE id = ?', [1]);
  result = await request(
    '/character/2/unlock',
    jsonRequest('PATCH', { profileID: 1 })
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.cost, 200);
  assert.equal(result.body.money, 300);

  result = await request('/profile/1/character/2/select', { method: 'PATCH' });
  assert.equal(result.status, 200);
  const characters = (await database.getCharacters(1));
  assert.equal(characters.find((character) => character.id === 1).selected, 0);
  assert.equal(characters.find((character) => character.id === 2).selected, 1);

  result = await request(
    '/character/2/level',
    jsonRequest('PATCH', { profileID: 1, level: 99 })
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.level, 2);
  assert.equal(result.body.cost, 100);
  assert.equal(result.body.money, 200);

  result = await request(
    '/character/3/unlock',
    jsonRequest('PATCH', { profileID: 1 })
  );
  assert.equal(result.status, 409);
  assert.equal((await database.getProfile(1)).money, 200);

  result = await request(
    '/character/3/level',
    jsonRequest('PATCH', { profileID: 1 })
  );
  assert.equal(result.status, 403);
});

test('stage clears reward once and unlock the next stage', async () => {
  let result = await request(
    '/profile/2/stage/1/complete',
    jsonRequest('POST', { kills: 2 })
  );
  assert.equal(result.status, 400);

  result = await request(
    '/profile/2/stage/2/complete',
    jsonRequest('POST', { kills: 2 })
  );
  assert.equal(result.status, 403);

  result = await request(
    '/profile/2/stage/1/complete',
    jsonRequest('POST', { kills: 3 })
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.reward, 125);
  assert.equal(result.body.profileLevel, 2);
  assert.equal(result.body.characterLevel, 2);
  assert.equal(result.body.nextStageID, 2);

  result = await request(
    '/profile/2/stage/1/complete',
    jsonRequest('POST', { kills: 3 })
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.alreadyCompleted, true);
  assert.equal(result.body.reward, 0);
  assert.equal((await database.getProfile(2)).money, 126);
});

test('clients cannot directly set profile money or level', async () => {
  const profileBefore = await database.getProfile(2);
  let result = await request(
    '/profile/2/money',
    jsonRequest('PATCH', { money: 999999 })
  );
  assert.equal(result.status, 405);

  result = await request(
    '/profile/2/level',
    jsonRequest('PATCH', { level: 999 })
  );
  assert.equal(result.status, 405);
  const profileAfter = await database.getProfile(2);
  assert.equal(profileAfter.money, profileBefore.money);
  assert.equal(profileAfter.level, profileBefore.level);
});
