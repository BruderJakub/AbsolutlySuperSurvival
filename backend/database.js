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

// Existing databases are upgraded without recreating tables or losing progress.
const schemaReady = rawAll('PRAGMA table_info(profile_character)')
  .then((columns) => {
    if (columns.some((column) => column.name === 'selected')) {
      return undefined;
    }

    return rawRun(
      'ALTER TABLE profile_character ADD COLUMN selected INTEGER NOT NULL ' +
      'DEFAULT 0 CHECK (selected IN (0, 1))'
    );
  })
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
