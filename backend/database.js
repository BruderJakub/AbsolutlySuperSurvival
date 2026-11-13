const path = require('path');
const sqlite3 = require('sqlite3').verbose();

// Keep one database connection open so all API requests use the same SQLite database.
const databasePath = path.join(__dirname, '..', 'db', 'db.sqlite');
const db = new sqlite3.Database(databasePath, (error) => {
  if (error) {
    console.error('Error opening database:', error.message);
  }
});

db.run('PRAGMA foreign_keys = ON');

// Promise wrappers keep SQLite callbacks out of the route and game code.
function all(sql, parameters = []) {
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

function get(sql, parameters = []) {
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

function run(sql, parameters = []) {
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

// Run multiple database operations as one atomic operation.
async function transaction(callback) {
  await run('BEGIN IMMEDIATE TRANSACTION');

  try {
    const result = await callback();
    await run('COMMIT');
    return result;
  } catch (error) {
    try {
      await run('ROLLBACK');
    } catch (rollbackError) {
      console.error('Failed to roll back database transaction:', rollbackError.message);
    }
    throw error;
  }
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

// Character queries and updates.
function getCharacters(profileID) {
  return all(
    'SELECT character.id, character.picture, character.name, ' +
    'profile_character.level, profile_character.unlocked ' +
    'FROM character ' +
    'JOIN profile_character ON profile_character.character_id = character.id ' +
    'WHERE profile_character.profile_id = ? ' +
    'ORDER BY character.id',
    [profileID]
  );
}

function unlockCharacter(characterID, profileID) {
  return run(
    'UPDATE profile_character SET unlocked = 1 ' +
    'WHERE character_id = ? AND profile_id = ?',
    [characterID, profileID]
  );
}

// Profile updates.
function updateCharacterLevel(characterID, profileID, level) {
  return run(
    'UPDATE profile_character SET level = ? ' +
    'WHERE character_id = ? AND profile_id = ?',
    [level, characterID, profileID]
  );
}

function updateProfileLevel(profileID, level) {
  return run(
    'UPDATE profile SET level = ? WHERE id = ?',
    [level, profileID]
  );
}

function updateProfileMoney(profileID, money) {
  return run(
    'UPDATE profile SET money = ? WHERE id = ?',
    [money, profileID]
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

// Add a reward to a profile after a successful game action.
function addMoney(profileID, reward) {
  return run(
    'UPDATE profile SET money = money + ? WHERE id = ?',
    [reward, profileID]
  );
}

// Close the shared connection when the server shuts down.
function close() {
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
  addMoney,
  close,
  get,
  getCharacters,
  getProfile,
  getProfileField,
  getProfiles,
  getStages,
  run,
  transaction,
  updateCharacterLevel,
  updateProfileLevel,
  updateProfileMoney,
  unlockCharacter
};
