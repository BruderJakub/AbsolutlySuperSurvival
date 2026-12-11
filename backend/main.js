const express = require('express');
const path = require('path');
const database = require('./database');
const {
  GameError,
  characterStats,
  completeStage,
  requirePositiveInteger,
  selectCharacter,
  unlockCharacter,
  upgradeCharacter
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
    req.query.profileID || (req.body || {}).profileID,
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
        speed: row.speed,
        amount: row.amount
      });
    }

    if (row.stage_unlocked !== undefined && row.stage_unlocked !== null) {
      stage.unlocked = Boolean(row.stage_unlocked);
      stage.completed = Boolean(row.stage_completed);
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

// Fetch stage completion and unlock status for one profile.
app.get('/profile/:profileID/stage', async (req, res) => {
  try {
    const profileID = getID(req.params.profileID, 'Profile ID');
    const profile = await database.getProfile(profileID);

    if (!profile) {
      return res.status(404).json({ error: 'Profile not found' });
    }

    const rows = await database.getProfileStages(profileID);
    res.json(formatStages(rows));
  } catch (error) {
    if (error instanceof GameError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    sendDatabaseError(res, error, 'Failed to fetch profile stages');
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
    // stats = values at the current level, nextStats = values after one upgrade.
    res.json({
      character: characters.map((character) => ({
        ...character,
        stats: characterStats(character, character.level),
        nextStats: characterStats(character, character.level + 1)
      }))
    });
  } catch (error) {
    if (error instanceof GameError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    sendDatabaseError(res, error, 'Failed to load characters');
  }
});

// Unlock a character by spending the profile's money.
app.patch('/character/:characterID/unlock', async (req, res) => {
  try {
    const characterID = getID(req.params.characterID, 'Character ID');
    const profileID = getProfileIDFromRequest(req);
    const result = await unlockCharacter(database, characterID, profileID);
    res.json({ message: 'Character unlocked successfully', ...result });
  } catch (error) {
    if (error instanceof GameError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    sendDatabaseError(res, error, 'Failed to unlock character');
  }
});

// Select an unlocked character for stage runs.
app.patch('/profile/:profileID/character/:characterID/select', async (req, res) => {
  try {
    const profileID = getID(req.params.profileID, 'Profile ID');
    const characterID = getID(req.params.characterID, 'Character ID');
    await selectCharacter(database, characterID, profileID);
    res.json({ message: 'Character selected successfully', characterID });
  } catch (error) {
    if (error instanceof GameError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    sendDatabaseError(res, error, 'Failed to select character');
  }
});

// Each level-up increases the character by one level and charges its upgrade cost.
app.patch('/character/:characterID/level', async (req, res) => {
  try {
    const characterID = getID(req.params.characterID, 'Character ID');
    const profileID = getProfileIDFromRequest(req);
    const result = await upgradeCharacter(database, characterID, profileID);
    res.json({ message: 'Character upgraded successfully', ...result });
  } catch (error) {
    if (error instanceof GameError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    sendDatabaseError(res, error, 'Failed to update character level');
  }
});

// Profile levels and money are awarded by the game and cannot be set by clients.
app.patch('/profile/:profileID/level', (req, res) => {
  res.status(405).json({ error: 'Profile levels are earned by completing stages' });
});

app.patch('/profile/:profileID/money', (req, res) => {
  res.status(405).json({ error: 'Money is earned by completing stages' });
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

// Award progress only after the client reports defeating the full stage enemy count.
app.post('/profile/:profileID/stage/:stageID/complete', async (req, res) => {
  try {
    const profileID = getID(req.params.profileID, 'Profile ID');
    const stageID = getID(req.params.stageID, 'Stage ID');
    const result = await completeStage(
      database,
      stageID,
      profileID,
      (req.body || {}).kills
    );
    res.json({ message: 'Stage completed successfully', ...result });
  } catch (error) {
    if (error instanceof GameError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    sendDatabaseError(res, error, 'Failed to complete stage');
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
