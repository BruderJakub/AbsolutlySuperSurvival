const express = require('express');
const path = require('path');
const database = require('./database');
const {
  GameError,
  openChest,
  requireNonNegativeInteger,
  requirePositiveInteger
} = require('./game');

const app = express();
const port = 3000;

// Serve the frontend and allow JSON request bodies for update endpoints.
app.use(express.static(path.join(__dirname, '..', 'frontend')));
app.use(express.json());

// Route helpers keep validation and repeated error responses consistent.
function getID(value, fieldName) {
  return requirePositiveInteger(value, fieldName);
}

function getProfileIDFromRequest(req) {
  return getID(
    req.query.profileID || req.body.profileID,
    'Profile ID'
  );
}

function sendDatabaseError(res, error, message) {
  console.error(`${message}:`, error.message);
  res.status(500).json({ error: message });
}

function formatStages(rows) {
  const stages = [];

  rows.forEach((row) => {
    let stage = stages.find((item) => item.id === row.stage_id);

    if (!stage) {
      stage = {
        id: row.stage_id,
        stageNumber: row.stage_number,
        name: row.stage_name,
        enemies: []
      };
      stages.push(stage);
    }

    if (row.enemy_type_id !== null) {
      stage.enemies.push({
        id: row.enemy_type_id,
        name: row.enemy_name,
        picture: row.picture,
        health: row.health,
        damage: row.damage,
        defence: row.defence,
        amount: row.amount
      });
    }
  });

  return stages;
}

// API endpoint to get all profiles.
app.get('/profile', async (req, res) => {
  try {
    const profiles = await database.getProfiles();
    res.json({ profile: profiles });
  } catch (error) {
    sendDatabaseError(res, error, 'Failed to load profiles');
  }
});

// API endpoint to get one profile by ID.
app.get('/profile/:profileID', async (req, res) => {
  try {
    const profileID = getID(req.params.profileID, 'Profile ID');
    const profile = await database.getProfile(profileID);

    if (!profile) {
      return res.status(404).json({ error: 'Profile not found' });
    }

    // Keep the existing array response so the current frontend continues to work.
    res.json({ profile: [profile] });
  } catch (error) {
    if (error instanceof GameError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    sendDatabaseError(res, error, 'Failed to load profile');
  }
});

// These focused profile endpoints remain available for callers that only need one value.
app.get('/profile/:profileID/:field', async (req, res) => {
  try {
    const profileID = getID(req.params.profileID, 'Profile ID');
    if (!['name', 'level', 'money'].includes(req.params.field)) {
      return res.status(404).json({ error: 'Profile field not found' });
    }

    const rows = await database.getProfileField(profileID, req.params.field);

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Profile not found' });
    }

    res.json({ profile: rows });
  } catch (error) {
    if (error instanceof GameError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    sendDatabaseError(res, error, 'Failed to load profile data');
  }
});

// Get all characters belonging to a profile.
app.get('/character/:profileID', async (req, res) => {
  try {
    const profileID = getID(req.params.profileID, 'Profile ID');
    const profile = await database.getProfile(profileID);

    if (!profile) {
      return res.status(404).json({ error: 'Profile not found' });
    }

    const characters = await database.getCharacters(profileID);
    res.json({ character: characters });
  } catch (error) {
    if (error instanceof GameError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    sendDatabaseError(res, error, 'Failed to load characters');
  }
});

// Unlock a character for a profile. Repeating this request is safe and idempotent.
app.patch('/character/:characterID/unlock', async (req, res) => {
  try {
    const characterID = getID(req.params.characterID, 'Character ID');
    const profileID = getProfileIDFromRequest(req);
    const result = await database.unlockCharacter(characterID, profileID);

    if (result.changes === 0) {
      return res.status(404).json({ error: 'Character not found for this profile' });
    }

    res.json({ message: 'Character unlocked successfully' });
  } catch (error) {
    if (error instanceof GameError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    sendDatabaseError(res, error, 'Failed to unlock character');
  }
});

// Update a character level for a profile.
app.patch('/character/:characterID/level', async (req, res) => {
  try {
    const characterID = getID(req.params.characterID, 'Character ID');
    const profileID = getProfileIDFromRequest(req);
    const level = requirePositiveInteger(req.body.level, 'Level');
    const result = await database.updateCharacterLevel(characterID, profileID, level);

    if (result.changes === 0) {
      return res.status(404).json({ error: 'Character not found for this profile' });
    }

    res.json({ message: 'Character level updated successfully' });
  } catch (error) {
    if (error instanceof GameError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    sendDatabaseError(res, error, 'Failed to update character level');
  }
});

// Update a profile level.
app.patch('/profile/:profileID/level', async (req, res) => {
  try {
    const profileID = getID(req.params.profileID, 'Profile ID');
    const level = requirePositiveInteger(req.body.level, 'Level');
    const result = await database.updateProfileLevel(profileID, level);

    if (result.changes === 0) {
      return res.status(404).json({ error: 'Profile not found' });
    }

    res.json({ message: 'Profile level updated successfully' });
  } catch (error) {
    if (error instanceof GameError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    sendDatabaseError(res, error, 'Failed to update profile level');
  }
});

// Update a profile money total.
app.patch('/profile/:profileID/money', async (req, res) => {
  try {
    const profileID = getID(req.params.profileID, 'Profile ID');
    const money = requireNonNegativeInteger(req.body.money, 'Money');
    const result = await database.updateProfileMoney(profileID, money);

    if (result.changes === 0) {
      return res.status(404).json({ error: 'Profile not found' });
    }

    res.json({ message: 'Profile money updated successfully' });
  } catch (error) {
    if (error instanceof GameError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    sendDatabaseError(res, error, 'Failed to update profile money');
  }
});

// Open a chest and add a level-based random reward to the profile.
app.post('/profile/:profileID/chest', async (req, res) => {
  try {
    const profileID = getID(req.params.profileID, 'Profile ID');
    const reward = await openChest(database, profileID);
    res.json({ reward, message: 'Chest opened successfully' });
  } catch (error) {
    if (error instanceof GameError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    sendDatabaseError(res, error, 'Failed to open chest');
  }
});

// Fetch all stages with their enemies.
app.get('/stage', async (req, res) => {
  try {
    const rows = await database.getStages();
    res.json(formatStages(rows));
  } catch (error) {
    sendDatabaseError(res, error, 'Failed to fetch stages');
  }
});

// Fetch one stage by ID, including its enemies.
app.get('/stage/:stageID', async (req, res) => {
  try {
    const stageID = getID(req.params.stageID, 'Stage ID');
    const rows = await database.getStages(stageID);

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Stage not found' });
    }

    res.json(formatStages(rows)[0]);
  } catch (error) {
    if (error instanceof GameError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    sendDatabaseError(res, error, 'Failed to fetch stage');
  }
});

app.use((error, req, res, next) => {
  console.error('Unexpected server error:', error);
  res.status(500).json({ error: 'Internal server error' });
});

if (require.main === module) {
  app.listen(port, () => {
    console.log(`Server is running on http://localhost:${port}`);
  });
}

module.exports = app;
