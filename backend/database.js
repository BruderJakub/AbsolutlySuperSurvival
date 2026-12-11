const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const sqlite3 = require('sqlite3').verbose();

// Keep one database connection open so all API requests use the same SQLite database.
const databasePath = process.env.GAME_DATABASE_PATH ||
  path.join(__dirname, '..', 'db', 'db.sqlite');
const db = new sqlite3.Database(databasePath, (error) => {
  if (error) {
    console.error('Error opening database:', error.message);
  }
});

db.run('PRAGMA foreign_keys = ON');
const transactionContext = new AsyncLocalStorage();
let transactionQueue = Promise.resolve();

// Promise wrappers keep SQLite callbacks out of the route and game code.
function rawAll(sql, parameters = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, parameters, (error, rows) => {
      if (error) {
        reject(error);
      } else {
        resolve(rows);
      }
    });
  });
}

function rawGet(sql, parameters = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, parameters, (error, row) => {
      if (error) {
        reject(error);
      } else {
        resolve(row);
      }
    });
  });
}

function rawRun(sql, parameters = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, parameters, function handleResult(error) {
      if (error) {
        reject(error);
      } else {
        resolve({
          changes: this.changes,
          lastID: this.lastID
        });
      }
    });
  });
}

// Adds a column to an existing table when an older database does not have it yet.
async function addColumnIfMissing(table, column, definition) {
  const columns = await rawAll(`PRAGMA table_info(${table})`);
  if (columns.some((existing) => existing.name === column)) {
    return false;
  }
  await rawRun(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  return true;
}

// Older databases still have the placeholder characters "example", "example2"...
// Turn them into the real heroes. Levels, unlocks and money are kept.
const HEROES = [
  // [id, picture, name, health, damage, defence, speed]
  [1, 'Johnrod', 'John Rod', 120, 30, 5, 150],
  [2, 'Kate', 'Kate Blade', 90, 38, 3, 185],
  [3, 'Bruno', 'Big Bruno', 200, 26, 12, 115],
  [4, 'Zip', 'Zip Zap', 80, 55, 2, 165]
];

async function upgradePlaceholderCharacters() {
  for (const [id, picture, name, health, damage, defence, speed] of HEROES) {
    await rawRun(
      'UPDATE character SET picture = ?, name = ?, health = ?, damage = ?, defence = ?, speed = ? ' +
      "WHERE id = ? AND picture LIKE 'example%'",
      [picture, name, health, damage, defence, speed, id]
    );
  }
}

// Existing databases are upgraded without recreating tables or losing progress.
const schemaReady = addColumnIfMissing(
  'profile_character',
  'selected',
  'INTEGER NOT NULL DEFAULT 0 CHECK (selected IN (0, 1))'
)
  // Base fighting stats. Older databases get balanced default values.
  .then(() => addColumnIfMissing('character', 'health', 'INTEGER NOT NULL DEFAULT 120'))
  .then(() => addColumnIfMissing('character', 'damage', 'INTEGER NOT NULL DEFAULT 30'))
  .then(() => addColumnIfMissing('character', 'defence', 'INTEGER NOT NULL DEFAULT 5'))
  .then(() => addColumnIfMissing('character', 'speed', 'INTEGER NOT NULL DEFAULT 150'))
  .then(() => addColumnIfMissing('enemy_type', 'speed', 'INTEGER NOT NULL DEFAULT 70'))
  .then((speedAdded) => speedAdded && rawRun(
    // The speed column is new, so give the known enemies their own speed once.
    "UPDATE enemy_type SET speed = CASE name WHEN 'Slime' THEN 65 " +
    "WHEN 'Skeleton' THEN 85 WHEN 'Forest Guardian' THEN 55 ELSE speed END"
  ))
  .then(upgradePlaceholderCharacters)
  .then(() => rawRun(
    'UPDATE profile_character SET selected = 1 ' +
    'WHERE unlocked = 1 ' +
    'AND character_id = (' +
    'SELECT MIN(candidate.character_id) FROM profile_character candidate ' +
    'WHERE candidate.profile_id = profile_character.profile_id AND candidate.unlocked = 1' +
    ') ' +
    'AND profile_id IN (' +
    'SELECT profile_id FROM profile_character GROUP BY profile_id HAVING SUM(selected) = 0' +
    ')'
  ));

function executeOutsideTransaction(operation) {
  return schemaReady.then(() => {
    if (transactionContext.getStore()) {
      return operation();
    }
    return transactionQueue.then(operation);
  });
}

function all(sql, parameters = []) {
  return executeOutsideTransaction(() => rawAll(sql, parameters));
}

function get(sql, parameters = []) {
  return executeOutsideTransaction(() => rawGet(sql, parameters));
}

function run(sql, parameters = []) {
  return executeOutsideTransaction(() => rawRun(sql, parameters));
}

// Run multiple database operations as one atomic operation.
async function transaction(callback) {
  const pending = transactionQueue.then(async () => {
    await schemaReady;
    return transactionContext.run(true, async () => {
      await rawRun('BEGIN IMMEDIATE TRANSACTION');

      try {
        const result = await callback();
        await rawRun('COMMIT');
        return result;
      } catch (error) {
        try {
          await rawRun('ROLLBACK');
        } catch (rollbackError) {
          console.error('Failed to roll back database transaction:', rollbackError.message);
        }
        throw error;
      }
    });
  });

  transactionQueue = pending.then(
    () => undefined,
    () => undefined
  );
  return pending;
}

// Profile queries.
function getProfiles() {
  return all('SELECT * FROM profile ORDER BY slot');
}

function getProfile(profileID) {
  return get('SELECT * FROM profile WHERE id = ?', [profileID]);
}

function getProfileField(profileID, field) {
  const allowedFields = {
    name: 'name',
    level: 'level',
    money: 'money'
  };

  if (!allowedFields[field]) {
    throw new Error(`Unsupported profile field: ${field}`);
  }

  return all(
    `SELECT ${allowedFields[field]} FROM profile WHERE id = ?`,
    [profileID]
  );
}

// Character queries.
function getCharacters(profileID) {
  return all(
    'SELECT character.id, character.picture, character.name, ' +
    'character.health, character.damage, character.defence, character.speed, ' +
    'profile_character.level, profile_character.unlocked, profile_character.selected, ' +
    'character.id * 100 AS unlock_cost, profile_character.level * 100 AS upgrade_cost ' +
    'FROM character ' +
    'JOIN profile_character ON profile_character.character_id = character.id ' +
    'WHERE profile_character.profile_id = ? ' +
    'ORDER BY character.id',
    [profileID]
  );
}

function getProfileStages(profileID) {
  return all(
    'SELECT stage.id AS stage_id, stage.stage_number, stage.name AS stage_name, ' +
    'profile_stage.unlocked AS stage_unlocked, profile_stage.completed AS stage_completed, ' +
    'enemy_type.id AS enemy_type_id, enemy_type.name AS enemy_name, ' +
    'enemy_type.picture, enemy_type.health, enemy_type.damage, enemy_type.defence, ' +
    'enemy_type.speed, ' +
    'stage_enemy.amount ' +
    'FROM stage ' +
    'LEFT JOIN profile_stage ON profile_stage.stage_id = stage.id ' +
    'AND profile_stage.profile_id = ? ' +
    'LEFT JOIN stage_enemy ON stage_enemy.stage_id = stage.id ' +
    'LEFT JOIN enemy_type ON enemy_type.id = stage_enemy.enemy_type_id ' +
    'ORDER BY stage.stage_number, enemy_type.id',
    [profileID]
  );
}

// Stage query used by both the stage list and stage detail endpoints.
function getStages(stageID) {
  const parameters = [];
  let whereClause = '';

  if (stageID !== undefined) {
    whereClause = 'WHERE stage.id = ? ';
    parameters.push(stageID);
  }

  return all(
    'SELECT stage.id AS stage_id, stage.stage_number, stage.name AS stage_name, ' +
    'enemy_type.id AS enemy_type_id, enemy_type.name AS enemy_name, ' +
    'enemy_type.picture, enemy_type.health, enemy_type.damage, enemy_type.defence, ' +
    'enemy_type.speed, ' +
    'stage_enemy.amount ' +
    'FROM stage ' +
    'LEFT JOIN stage_enemy ON stage_enemy.stage_id = stage.id ' +
    'LEFT JOIN enemy_type ON enemy_type.id = stage_enemy.enemy_type_id ' +
    whereClause +
    'ORDER BY stage.stage_number, enemy_type.id',
    parameters
  );
}

// Close the shared connection when the server shuts down.
async function close() {
  await schemaReady;
  await transactionQueue;
  return new Promise((resolve, reject) => {
    db.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

module.exports = {
  all,
  close,
  get,
  getCharacters,
  getProfile,
  getProfileField,
  getProfiles,
  getProfileStages,
  getStages,
  run,
  transaction
};
