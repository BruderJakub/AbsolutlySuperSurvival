const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { createDatabaseFixture } = require('../test-support/database-fixture');

let fixture;
let database;

before(async () => {
  fixture = await createDatabaseFixture();
  process.env.GAME_DATABASE_PATH = fixture.filename;
  database = require('../database');

  // The first query waits for the selected-character migration to finish.
  await database.getProfiles();
});

after(async () => {
  if (database) {
    await database.close();
  }
  if (fixture) {
    await fixture.cleanup();
  }
  delete process.env.GAME_DATABASE_PATH;
});

test('reads profiles and selected profile fields', async () => {
  const profiles = await database.getProfiles();
  assert.deepEqual(profiles.map((profile) => profile.slot), [1, 2]);
  assert.equal((await database.getProfile(1)).name, 'Profile One');
  assert.deepEqual(await database.getProfileField(2, 'money'), [{ money: 1 }]);
  assert.equal(await database.getProfile(999), undefined);
  assert.throws(() => database.getProfileField(1, 'password'), /Unsupported profile field/);
});

test('migrates character selection and returns character costs', async () => {
  const characters = await database.getCharacters(1);
  assert.deepEqual(
    characters.map(({ id, unlocked, selected, unlock_cost, upgrade_cost }) => ({
      id, unlocked, selected, unlock_cost, upgrade_cost
    })),
    [
      { id: 1, unlocked: 1, selected: 1, unlock_cost: 100, upgrade_cost: 100 },
      { id: 2, unlocked: 0, selected: 0, unlock_cost: 200, upgrade_cost: 100 },
      { id: 3, unlocked: 0, selected: 0, unlock_cost: 300, upgrade_cost: 100 }
    ]
  );
});

test('reads stages, enemies, and profile stage progress', async () => {
  const stages = await database.getStages();
  assert.equal(stages.length, 3);
  assert.equal(stages[0].stage_name, 'Forest');
  assert.equal(stages[0].amount, 2);

  const selectedStage = await database.getStages(2);
  assert.equal(selectedStage.length, 1);
  assert.equal(selectedStage[0].enemy_name, 'Bat');

  const progress = await database.getProfileStages(1);
  assert.equal(progress.find((row) => row.stage_id === 1).stage_unlocked, 1);
  assert.equal(progress.find((row) => row.stage_id === 2).stage_unlocked, 0);
});

test('commits successful transactions and rolls back failures', async () => {
  await database.transaction(async () => {
    await database.run('UPDATE profile SET money = 10 WHERE id = ?', [1]);
  });
  assert.equal((await database.getProfile(1)).money, 10);

  await assert.rejects(
    database.transaction(async () => {
      await database.run('UPDATE profile SET money = 999 WHERE id = ?', [1]);
      throw new Error('force rollback');
    }),
    /force rollback/
  );
  assert.equal((await database.getProfile(1)).money, 10);
});
