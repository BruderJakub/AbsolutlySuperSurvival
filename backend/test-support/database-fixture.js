const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const sqlite3 = require('sqlite3').verbose();

function run(database, sql, parameters = []) {
  return new Promise((resolve, reject) => {
    database.run(sql, parameters, (error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

function close(database) {
  return new Promise((resolve, reject) => {
    database.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

async function createDatabaseFixture() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'survival-tests-'));
  const filename = path.join(directory, 'test.sqlite');
  const database = new sqlite3.Database(filename);

  try {
    const schema = [
      'CREATE TABLE profile (' +
        'id INTEGER PRIMARY KEY, slot INTEGER NOT NULL UNIQUE, name TEXT NOT NULL, ' +
        'level INTEGER NOT NULL, money INTEGER NOT NULL)',
      'CREATE TABLE character (' +
        'id INTEGER PRIMARY KEY, picture TEXT NOT NULL, name TEXT NOT NULL)',
      'CREATE TABLE profile_character (' +
        'character_id INTEGER NOT NULL, profile_id INTEGER NOT NULL, ' +
        'unlocked INTEGER NOT NULL, level INTEGER NOT NULL, ' +
        'PRIMARY KEY (character_id, profile_id), ' +
        'FOREIGN KEY (character_id) REFERENCES character(id), ' +
        'FOREIGN KEY (profile_id) REFERENCES profile(id) ON DELETE CASCADE)',
      'CREATE TABLE stage (' +
        'id INTEGER PRIMARY KEY, stage_number INTEGER NOT NULL UNIQUE, name TEXT NOT NULL)',
      'CREATE TABLE enemy_type (' +
        'id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, picture TEXT NOT NULL, ' +
        'health INTEGER NOT NULL, damage INTEGER NOT NULL, defence INTEGER NOT NULL)',
      'CREATE TABLE stage_enemy (' +
        'stage_id INTEGER NOT NULL, enemy_type_id INTEGER NOT NULL, amount INTEGER NOT NULL, ' +
        'PRIMARY KEY (stage_id, enemy_type_id), ' +
        'FOREIGN KEY (stage_id) REFERENCES stage(id) ON DELETE CASCADE, ' +
        'FOREIGN KEY (enemy_type_id) REFERENCES enemy_type(id) ON DELETE CASCADE)',
      'CREATE TABLE profile_stage (' +
        'profile_id INTEGER NOT NULL, stage_id INTEGER NOT NULL, ' +
        'unlocked INTEGER NOT NULL DEFAULT 0, completed INTEGER NOT NULL DEFAULT 0, ' +
        'PRIMARY KEY (profile_id, stage_id), ' +
        'FOREIGN KEY (profile_id) REFERENCES profile(id) ON DELETE CASCADE, ' +
        'FOREIGN KEY (stage_id) REFERENCES stage(id) ON DELETE CASCADE)'
    ];

    for (const statement of schema) {
      await run(database, statement);
    }

    const seedStatements = [
      ['INSERT INTO profile VALUES (?, ?, ?, ?, ?)', [
        [1, 1, 'Profile One', 1, 1],
        [2, 2, 'Profile Two', 1, 1]
      ]],
      ['INSERT INTO character VALUES (?, ?, ?)', [
        [1, 'one.png', 'Ranger'],
        [2, 'two.png', 'Mage'],
        [3, 'three.png', 'Knight']
      ]],
      ['INSERT INTO profile_character VALUES (?, ?, ?, ?)', [
        [1, 1, 1, 1],
        [2, 1, 0, 1],
        [3, 1, 0, 1],
        [1, 2, 1, 1],
        [2, 2, 0, 1],
        [3, 2, 0, 1]
      ]],
      ['INSERT INTO stage VALUES (?, ?, ?)', [
        [1, 1, 'Forest'],
        [2, 2, 'Cave']
      ]],
      ['INSERT INTO enemy_type VALUES (?, ?, ?, ?, ?, ?)', [
        [1, 'Slime', 'slime.png', 10, 2, 0],
        [2, 'Bat', 'bat.png', 15, 3, 1]
      ]],
      ['INSERT INTO stage_enemy VALUES (?, ?, ?)', [
        [1, 1, 2],
        [1, 2, 1],
        [2, 2, 2]
      ]],
      ['INSERT INTO profile_stage VALUES (?, ?, ?, ?)', [
        [1, 1, 1, 0],
        [1, 2, 0, 0],
        [2, 1, 1, 0],
        [2, 2, 0, 0]
      ]]
    ];

    for (const [statement, rows] of seedStatements) {
      for (const values of rows) {
        await run(database, statement, values);
      }
    }
  } catch (error) {
    await close(database);
    await fs.rm(directory, { recursive: true, force: true });
    throw error;
  }

  await close(database);
  return {
    filename,
    cleanup: () => fs.rm(directory, { recursive: true, force: true })
  };
}

module.exports = { createDatabaseFixture };
