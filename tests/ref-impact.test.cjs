'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRefImpactService } = require('../ref-impact');

test('referee rates count game penalties and matchup exposure combines team, PK and ref rates', async () => {
  const gameId = '2025020601';
  const service = createRefImpactService({
    fetchText: async () => '<span>OFFICIALS</span><td align="left">#15 Referee A</td><td align="left">#21 Referee B</td>',
      teams: ['AAA', 'BBB'],
      getNhl: async endpoint => endpoint.startsWith('/club-schedule-season/')
        ? { games: [{ id: gameId, gameType: 2, gameState: 'FINAL' }] }
        : { plays: Array.from({ length: 7 }, (_, index) => ({ typeDescKey: index < 5 ? 'penalty' : 'goal' })) },
      getStats: async url => url.includes('/team/summary')
        ? { data: [
          { teamId: 1, teamFullName: 'Team A', gamesPlayed: 10, penaltyKillPct: .75 },
          { teamId: 2, teamFullName: 'Team B', gamesPlayed: 10, penaltyKillPct: .85 },
        ] }
        : { data: [
          { teamId: 1, penalties: 40 },
          { teamId: 2, penalties: 20 },
        ] },
  });
  const season = await service.seasonData('20252026');
  assert.equal(season.refs.length, 2);
  assert.equal(season.refs[0].perGame, 5);
  assert.equal(season.refs[0].games, 1);
  const matchup = await service.matchup('20252026', gameId, 1, 2);
  assert.equal(matchup.refPosted, true);
  assert.equal(matchup.officials.length, 2);
  assert.ok(Math.abs(matchup.teams[0].score - 25 / 9) < 1e-12);
  assert.ok(Math.abs(matchup.teams[1].score - 5 / 6) < 1e-12);
});

test('matchup uses the league average when referee assignments are unavailable', async () => {
  const service = createRefImpactService({
    fetchText: async () => { throw new Error('not available'); },
      teams: ['AAA', 'BBB'],
      getNhl: async endpoint => endpoint.startsWith('/club-schedule-season/')
        ? { games: [] }
        : { plays: [] },
      getStats: async url => url.includes('/team/summary')
        ? { data: [
          { teamId: 1, teamFullName: 'Team A', gamesPlayed: 10, penaltyKillPct: .8 },
          { teamId: 2, teamFullName: 'Team B', gamesPlayed: 10, penaltyKillPct: .8 },
        ] }
        : { data: [{ teamId: 1, penalties: 30 }, { teamId: 2, penalties: 30 }] },
  });
  const matchup = await service.matchup('20262027', '2026020601', 1, 2);
  assert.equal(matchup.refPosted, false);
  assert.equal(matchup.refRate, matchup.leagueRate);
  assert.equal(matchup.teams[0].score, 1);
});
