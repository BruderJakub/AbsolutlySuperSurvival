const { randomInt } = require('crypto');

// Errors from game rules include the HTTP status that the API should return.
class GameError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
  }
}

// Validate IDs and levels that must be greater than zero.
function requirePositiveInteger(value, fieldName) {
  const number = Number(value);

  if (!Number.isSafeInteger(number) || number < 1) {
    throw new GameError(`${fieldName} must be a positive integer`, 400);
  }

  return number;
}

// Validate money values that may be zero but never negative.
function requireNonNegativeInteger(value, fieldName) {
  const number = Number(value);

  if (!Number.isSafeInteger(number) || number < 0) {
    throw new GameError(`${fieldName} must be a non-negative integer`, 400);
  }

  return number;
}

// Calculate a random reward between 75% and 125% of the player's level reward.
function calculateChestReward(level) {
  const validLevel = requirePositiveInteger(level, 'Level');
  const baseReward = validLevel * 100;
  const minimum = Math.ceil(baseReward * 0.75);
  const maximum = Math.floor(baseReward * 1.25);

  return randomInt(minimum, maximum + 1);
}

// Read the profile and add the reward in one transaction so the chest cannot
// be paid out without updating the profile.
async function openChest(database, profileID) {
  return database.transaction(async () => {
    const profile = await database.get(
      'SELECT level FROM profile WHERE id = ?',
      [profileID]
    );

    if (!profile) {
      throw new GameError('Profile not found', 404);
    }

    const reward = calculateChestReward(profile.level);
    const update = await database.addMoney(profileID, reward);

    if (update.changes !== 1) {
      throw new GameError('Profile not found', 404);
    }

    return reward;
  });
}

module.exports = {
  GameError,
  calculateChestReward,
  openChest,
  requireNonNegativeInteger,
  requirePositiveInteger
};
