'use strict';
function rankGoalLeaders(rows,metric){
 const sorted=rows.filter(p=>Number.isFinite(p[metric])&&p[metric]>0).sort((a,b)=>b[metric]-a[metric]||a.name.localeCompare(b.name)||a.id-b.id);
 let rank=0;
 return sorted.slice(0,20).map((p,i)=>{if(!i||p[metric]!==sorted[i-1][metric])rank=i+1;return {id:p.id,name:p.name,team:p.team,goals:p[metric],rank};});
}
function createGoalLeadersService({get,teams}){
 const cache=new Map(),gameCache=new Map();
 return async season=>{
  const cached=cache.get(season);if(cached?.promise)return cached.promise;if(cached?.expires>Date.now())return cached.value;
  const promise=(async()=>{
   const schedules=await Promise.allSettled(teams.map(team=>get('/club-schedule-season/'+team+'/'+season)));
   const games=new Map();let failedTeams=0;
   for(const result of schedules){if(result.status!=='fulfilled'||!Array.isArray(result.value.games)){failedTeams++;continue}for(const game of result.value.games)if(game.gameType===2&&['OFF','FINAL'].includes(game.gameState))games.set(String(game.id),game)}
   if(failedTeams===teams.length)throw Error('League schedules are unavailable.');
   const totals=new Map(),list=[...games.values()];let next=0,gamesProcessed=0,failed=0;
   const worker=async()=>{while(next<list.length){const game=list[next++],id=String(game.id);try{
    let data=gameCache.get(id);if(data===undefined){data=await get('/gamecenter/'+id+'/play-by-play');gameCache.set(id,data)}
    if(!Array.isArray(data.plays)||!Array.isArray(data.rosterSpots))throw Error('Scoring details unavailable');
    const players=new Map(data.rosterSpots.map(player=>[Number(player.playerId),{name:[player.firstName?.default,player.lastName?.default].filter(Boolean).join(' '),team:player.teamAbbrev||player.team?.abbrev||''}]));
    for(const play of data.plays){if(play.typeDescKey!=='goal'||play.periodDescriptor?.periodType==='SO')continue;const scorer=players.get(Number(play.details?.scoringPlayerId));if(!scorer?.name)continue;const row=totals.get(play.details.scoringPlayerId)||{id:Number(play.details.scoringPlayerId),name:scorer.name,teams:new Set(),overtime:0,emptyNet:0};const owner=Number(play.details?.eventOwnerTeamId);const team=Number(game.homeTeam?.id)===owner?game.homeTeam.abbrev:Number(game.awayTeam?.id)===owner?game.awayTeam.abbrev:scorer.team;if(team)row.teams.add(team);if(play.periodDescriptor?.periodType==='OT')row.overtime++;if(play.details?.emptyNet===true||play.details?.goalieInNetId==null)row.emptyNet++;totals.set(row.id,row)}
    gamesProcessed++;
   }catch{failed++}}};
   await Promise.all(Array.from({length:Math.min(6,list.length)},worker));
   const rows=[...totals.values()].map(row=>({...row,team:[...row.teams].sort().join(' / ')})),value={season,overtime:rankGoalLeaders(rows,'overtime'),emptyNet:rankGoalLeaders(rows,'emptyNet'),gamesProcessed,gamesScheduled:list.length,failed,failedTeams,updatedAt:new Date().toISOString()};
   cache.set(season,{value,expires:Date.now()+(failed||failedTeams?60000:300000)});return value;
  })();cache.set(season,{promise});try{return await promise}catch(error){cache.delete(season);throw error}
 };
}
module.exports={rankGoalLeaders,createGoalLeadersService};
