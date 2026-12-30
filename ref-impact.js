'use strict';

const cache = new Map();

function createRefImpactService({ getNhl, getStats, teams, fetchText = async url => {
  const response = await fetch(url, { headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error('Game report unavailable');
  return response.text();
} }) {
  async function seasonData(season, refresh = false) {
    if (refresh) cache.delete(season);
    const cached = cache.get(season);
    if (cached?.expires > Date.now()) return cached.value;
    if (cached?.promise) return cached.promise;
    const promise = (async () => {
      const query = `?isAggregate=false&isGame=false&start=0&limit=100&sort=%5B%7B%22property%22%3A%22teamId%22%2C%22direction%22%3A%22ASC%22%7D%5D&cayenneExp=gameTypeId=2%20and%20seasonId%3C%3D${season}%20and%20seasonId%3E%3D${season}`;
      const [summary, penalties, schedules] = await Promise.all([
        getStats(`https://api.nhle.com/stats/rest/en/team/summary${query}`),
        getStats(`https://api.nhle.com/stats/rest/en/team/penalties${query}`),
        Promise.allSettled(teams.map(team => getNhl(`/club-schedule-season/${team}/${season}`))),
      ]);
      const teamRows = new Map((summary.data || []).map(row => [Number(row.teamId), row]));
      const penaltyRows = new Map((penalties.data || []).map(row => [Number(row.teamId), row]));
      const teamStats = [...teamRows.values()].map(row => {
        const penalty = penaltyRows.get(Number(row.teamId));
        const gp = Number(row.gamesPlayed) || 0;
        return { id: Number(row.teamId), name: row.teamFullName, gp, penalties: penalty && gp ? Number(penalty.penalties) / gp : null, pk: row.penaltyKillPct == null ? null : Number(row.penaltyKillPct) };
      });
      const games = new Map();
      let failedSchedules = 0;
      for (const result of schedules) {
        if (result.status !== 'fulfilled') { failedSchedules++; continue; }
        for (const game of result.value.games || []) if (game.gameType === 2 && ['OFF', 'FINAL'].includes(game.gameState)) games.set(String(game.id), game);
      }
      const refs = new Map(), gameList = [...games.values()]; let next = 0, processed = 0, failed = 0;
      const work = async () => {
        while (next < gameList.length) {
          const game = gameList[next++];
          try {
            const [pbp, report] = await Promise.all([
              getNhl(`/gamecenter/${game.id}/play-by-play`),
              fetchText(`https://www.nhl.com/scores/htmlreports/${season}/GS${String(game.id).slice(4)}.HTM`),
            ]);
            const count = (pbp.plays || []).filter(play => play.typeDescKey === 'penalty').length;
            const officialsBlock = report.match(/OFFICIALS[\s\S]{0,1800}/i)?.[0] || '';
            const names = [...officialsBlock.matchAll(/<td\s+align="left"[^>]*>\s*#\d+\s+([^<]+)<\/td>/gi)].map(match => match[1].trim()).slice(0, 2);
            for (const name of names) {
              const key = name.toLocaleLowerCase();
              const ref = refs.get(key) || { name, games: 0, penalties: 0 };
              ref.games++; ref.penalties += count; refs.set(key, ref);
            }
            processed++;
          } catch { failed++; }
        }
      };
      await Promise.all(Array.from({ length: Math.min(10, games.size) }, work));
      const refRows = [...refs.values()].map(ref => ({ ...ref, perGame: ref.penalties / ref.games })).sort((a, b) => b.perGame - a.perGame || b.games - a.games || a.name.localeCompare(b.name)).map((ref, index) => ({ rank: index + 1, ...ref }));
      const leaguePenalties = teamStats.filter(team => Number.isFinite(team.penalties)).reduce((sum, team) => sum + team.penalties, 0) / Math.max(1, teamStats.filter(team => Number.isFinite(team.penalties)).length);
      const pkRows = teamStats.filter(team => Number.isFinite(team.pk));
      const leaguePk = pkRows.reduce((sum, team) => sum + team.pk, 0) / Math.max(1, pkRows.length);
      const value = { season, teams: teamStats, refs: refRows, leaguePenalties, leaguePk, gamesScheduled: games.size, gamesProcessed: processed, failed, failedSchedules, updatedAt: new Date().toISOString() };
      cache.set(season, { value, expires: Date.now() + (failed || failedSchedules ? 5 : 30) * 60 * 1000 });
      return value;
    })();
    cache.set(season, { promise });
    try { return await promise; } catch (error) { cache.delete(season); throw error; }
  }

  async function matchup(season, gameId, awayId, homeId) {
    const data = await seasonData(season);
    const game = String(gameId);
    let names = [];
    try {
      const report = await fetchText(`https://www.nhl.com/scores/htmlreports/${season}/GS${game.slice(4)}.HTM`);
      const block = report.match(/OFFICIALS[\s\S]{0,1800}/i)?.[0] || '';
      names = [...block.matchAll(/<td\s+align="left"[^>]*>\s*#\d+\s+([^<]+)<\/td>/gi)].map(match => match[1].trim()).slice(0, 2);
    } catch {}
    const officials = names.map(name => data.refs.find(ref => ref.name.toLocaleLowerCase() === name.toLocaleLowerCase()) || { name, games: 0, perGame: null });
    const refRate = officials.length === 2 && officials.every(ref => Number.isFinite(ref.perGame)) ? officials.reduce((sum, ref) => sum + ref.perGame, 0) / officials.length : data.leaguePenalties;
    const byId = new Map(data.teams.map(team => [team.id, team]));
    const risk = id => {
      const team = byId.get(Number(id));
      if (!team || !Number.isFinite(team.penalties) || !Number.isFinite(team.pk) || !data.leaguePenalties || data.leaguePk >= 1) return null;
      const teamFactor = team.penalties / data.leaguePenalties;
      const pkFactor = (1 - team.pk) / (1 - data.leaguePk);
      const refFactor = refRate / data.leaguePenalties;
      return { team: team.name, penaltiesPerGame: team.penalties, pk: team.pk, score: teamFactor * pkFactor * refFactor };
    };
    return { season, officials, refRate, leagueRate: data.leaguePenalties, teams: [risk(awayId), risk(homeId)], refPosted: officials.length === 2, updatedAt: data.updatedAt };
  }

  return { seasonData, matchup };
}

module.exports = { createRefImpactService };
