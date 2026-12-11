// Errors from game rules include the HTTP status that the API should return.
class GameError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
  }
}

function requirePositiveInteger(value, fieldName) {
  const number = Number(value);

  if (!Number.isSafeInteger(number) || number < 1) {
    throw new GameError(`${fieldName} must be a positive integer`, 400);
  }

  return number;
}

function requireNonNegativeInteger(value, fieldName) {
  const number = Number(value);

  if (!Number.isSafeInteger(number) || number < 0) {
    throw new GameError(`${fieldName} must be a non-negative integer`, 400);
  }

  return number;
}

function characterUnlockCost(characterID) {
  return requirePositiveInteger(characterID, 'Character ID') * 100;
}

function characterUpgradeCost(level) {
  return requirePositiveInteger(level, 'Level') * 100;
}

// Fighting stats grow with the character level: every level above 1 adds 10% of
// the base health and damage, and every second level adds 1 defence.
function characterStats(base, level) {
  const levelsGained = requirePositiveInteger(level, 'Level') - 1;
  return {
    health: base.health + levelsGained * Math.max(1, Math.floor(base.health / 10)),
    damage: base.damage + levelsGained * Math.max(1, Math.floor(base.damage / 10)),
    defence: base.defence + Math.floor(levelsGained / 2),
    speed: base.speed
  };
}

function stageClearReward(kills, stageNumber) {
  return (requireNonNegativeInteger(kills, 'Kills') * 25) +
    (requirePositiveInteger(stageNumber, 'Stage number') * 50);
}

async function unlockCharacter(database, characterID, profileID) {
  return database.transaction(async () => {
    const character = await database.get(
      'SELECT profile.money, profile_character.unlocked ' +
      'FROM profile_character ' +
      'JOIN profile ON profile.id = profile_character.profile_id ' +
      'WHERE profile_character.character_id = ? AND profile_character.profile_id = ?',
      [characterID, profileID]
    );

    if (!character) {
      throw new GameError('Character not found for this profile', 404);
    }

    if (character.unlocked) {
      throw new GameError('Character is already unlocked', 409);
    }

    const cost = characterUnlockCost(characterID);
    if (character.money < cost) {
      throw new GameError('Not enough money to unlock this character', 409);
    }

    await database.run(
      'UPDATE profile SET money = money - ? WHERE id = ? AND money >= ?',
      [cost, profileID, cost]
    );
    await database.run(
      'UPDATE profile_character SET unlocked = 1 ' +
      'WHERE character_id = ? AND profile_id = ? AND unlocked = 0',
      [characterID, profileID]
    );

    return { cost, money: character.money - cost };
  });
}

async function upgradeCharacter(database, characterID, profileID) {
  return database.transaction(async () => {
    const character = await database.get(
      'SELECT profile.money, profile_character.level, profile_character.unlocked ' +
      'FROM profile_character ' +
      'JOIN profile ON profile.id = profile_character.profile_id ' +
      'WHERE profile_character.character_id = ? AND profile_character.profile_id = ?',
      [characterID, profileID]
    );

    if (!character) {
      throw new GameError('Character not found for this profile', 404);
    }

    if (!character.unlocked) {
      throw new GameError('Unlock this character before upgrading it', 403);
    }

    const cost = characterUpgradeCost(character.level);
    if (character.money < cost) {
      throw new GameError('Not enough money to upgrade this character', 409);
    }

    const level = character.level + 1;
    await database.run(
      'UPDATE profile SET money = money - ? WHERE id = ? AND money >= ?',
      [cost, profileID, cost]
    );
    await database.run(
      'UPDATE profile_character SET level = ? ' +
      'WHERE character_id = ? AND profile_id = ?',
      [level, characterID, profileID]
    );

    return { cost, level, money: character.money - cost };
  });
}

async function selectCharacter(database, characterID, profileID) {
  return database.transaction(async () => {
    const character = await database.get(
      'SELECT unlocked FROM profile_character WHERE character_id = ? AND profile_id = ?',
      [characterID, profileID]
    );

    if (!character) {
      throw new GameError('Character not found for this profile', 404);
    }

    if (!character.unlocked) {
      throw new GameError('Unlock this character before selecting it', 403);
    }

    await database.run(
      'UPDATE profile_character SET selected = 0 WHERE profile_id = ?',
      [profileID]
    );
    await database.run(
      'UPDATE profile_character SET selected = 1 ' +
      'WHERE character_id = ? AND profile_id = ?',
      [characterID, profileID]
    );

    return characterID;
  });
}

async function completeStage(database, stageID, profileID, kills) {
  const reportedKills = requirePositiveInteger(kills, 'Kills');

  return database.transaction(async () => {
    const profile = await database.get(
      'SELECT level, money FROM profile WHERE id = ?',
      [profileID]
    );

    if (!profile) {
      throw new GameError('Profile not found', 404);
    }

    const stage = await database.get(
      'SELECT stage.id, stage.stage_number, profile_stage.unlocked, ' +
      'profile_stage.completed, COALESCE(SUM(stage_enemy.amount), 0) AS total_enemies ' +
      'FROM stage ' +
      'LEFT JOIN profile_stage ON profile_stage.stage_id = stage.id ' +
      'AND profile_stage.profile_id = ? ' +
      'LEFT JOIN stage_enemy ON stage_enemy.stage_id = stage.id ' +
      'WHERE stage.id = ? GROUP BY stage.id',
      [profileID, stageID]
    );

    if (!stage) {
      throw new GameError('Stage not found', 404);
    }

    if (!stage.unlocked) {
      throw new GameError('Stage is not unlocked for this profile', 403);
    }

    if (stage.total_enemies < 1) {
      throw new GameError('Stage has no enemies to defeat', 409);
    }

    if (reportedKills !== stage.total_enemies) {
      throw new GameError(`Defeat all ${stage.total_enemies} enemies to complete this stage`, 400);
    }

    const selectedCharacter = await database.get(
      'SELECT character_id, level FROM profile_character ' +
      'WHERE profile_id = ? AND selected = 1 AND unlocked = 1',
      [profileID]
    );

    if (!selectedCharacter) {
      throw new GameError('Select an unlocked character before completing a stage', 409);
    }

    if (stage.completed) {
      return {
        alreadyCompleted: true,
        characterLevel: selectedCharacter.level,
        kills: reportedKills,
        money: profile.money,
        profileLevel: profile.level,
        reward: 0,
        stageID,
        totalEnemies: stage.total_enemies
      };
    }

    const reward = stageClearReward(reportedKills, stage.stage_number);
    const profileLevel = profile.level + 1;
    const characterLevel = selectedCharacter.level + 1;
    await database.run(
      'UPDATE profile_stage SET completed = 1 WHERE profile_id = ? AND stage_id = ?',
      [profileID, stageID]
    );
    await database.run(
      'UPDATE profile SET level = ?, money = money + ? WHERE id = ?',
      [profileLevel, reward, profileID]
    );
    await database.run(
      'UPDATE profile_character SET level = ? ' +
      'WHERE profile_id = ? AND character_id = ?',
      [characterLevel, profileID, selectedCharacter.character_id]
    );

    const nextStage = await database.get(
      'SELECT id FROM stage WHERE stage_number > ? ORDER BY stage_number LIMIT 1',
      [stage.stage_number]
    );
    if (nextStage) {
      await database.run(
        'UPDATE profile_stage SET unlocked = 1 WHERE profile_id = ? AND stage_id = ?',
        [profileID, nextStage.id]
      );
    }

    return {
      alreadyCompleted: false,
      characterLevel,
      kills: reportedKills,
      money: profile.money + reward,
      nextStageID: nextStage ? nextStage.id : null,
      profileLevel,
      reward,
      stageID,
      totalEnemies: stage.total_enemies
    };
  });
}

module.exports = {
  GameError,
  characterStats,
  characterUnlockCost,
  characterUpgradeCost,
  completeStage,
  requireNonNegativeInteger,
  requirePositiveInteger,
  selectCharacter,
  stageClearReward,
  unlockCharacter,
  upgradeCharacter
};
