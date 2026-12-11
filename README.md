# AbsolutlySuperSurvival
game or not to game

## Backend

Start the API and frontend from the repository root with:

```sh
node backend/main.js
```

The backend uses `db/db.sqlite`. For a fresh database, run `node db/db.js` once
before starting the server. That setup script recreates the development tables,
so running it again resets saved progress.

### Game API

- `GET /profile` and `GET /profile/:profileID` read profile data.
- `GET /character/:profileID` lists characters, their levels, unlock/upgrade
  prices, and which one is selected.
- `PATCH /profile/:profileID/character/:characterID/select` selects an unlocked
  character.
- `PATCH /character/:characterID/unlock` with `{"profileID": 1}` spends money
  to unlock a character.
- `PATCH /character/:characterID/level` with `{"profileID": 1}` upgrades that
  character by one level.
- `GET /stage` lists stages and their enemies.
- `GET /profile/:profileID/stage` includes that profile's unlock/completion
  progress.
- `POST /profile/:profileID/stage/:stageID/complete` with
  `{"kills": 7}` completes a stage once all of its enemies are defeated.

Unlocking costs `100 × character ID`; an upgrade costs `100 × the current
character level`. A first-time stage clear awards `25` money per enemy plus
`50 × stage number`, increases the profile and selected character by one level,
and unlocks the next stage. Replaying a completed stage does not award progress
again. Profile money and level can no longer be set directly by API requests.

The stage completion endpoint checks that the reported kill count matches the
stage's configured enemy count. The frontend still needs to call it after its
combat loop finishes; a production multiplayer game would need server-owned
battle sessions to verify individual kills.

### Tests

Run the backend database and game API tests from the repository root with:

```sh
npm test
```

The tests create and delete their own temporary SQLite databases, so your game
save in `db/db.sqlite` is not changed.
