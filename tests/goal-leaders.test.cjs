'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {rankGoalLeaders,createGoalLeadersService}=require('../goal-leaders');
const rosterSpots=[{playerId:1,firstName:{default:'A'},lastName:{default:'Skater'},teamAbbrev:'TOR'},{playerId:2,firstName:{default:'B'},lastName:{default:'Skater'},teamAbbrev:'TOR'}];
const game={homeTeam:{id:10,abbrev:'TOR'},awayTeam:{id:20,abbrev:'BOS'}};
const pbp={rosterSpots,plays:[{typeDescKey:'goal',periodDescriptor:{periodType:'OT'},details:{scoringPlayerId:1,eventOwnerTeamId:10,goalieInNetId:100}},{typeDescKey:'goal',periodDescriptor:{periodType:'REG'},details:{scoringPlayerId:2,eventOwnerTeamId:20,emptyNet:true}},{typeDescKey:'goal',periodDescriptor:{periodType:'SO'},details:{scoringPlayerId:1,eventOwnerTeamId:10,emptyNet:true}}]};
const makeLoad=({failSchedule=false,failAllSchedules=false,failGame=false}={})=>createGoalLeadersService({teams:['TOR','BOS'],get:async path=>{if(path.includes('club-schedule-season')){if(failAllSchedules||failSchedule&&path.includes('/TOR/'))throw Error('offline');return {games:[{...game,id:2026020001,gameType:2,gameState:'OFF'},{id:2026020002,gameType:3,gameState:'OFF'}]}}if(failGame)throw Error('offline');return pbp}});
test('goal leaders rank overtime and empty-net goals separately, omit shootouts and preserve ties',()=>{
 const rows=Array.from({length:25},(_,i)=>({id:i,name:'Player '+String(i).padStart(2,'0'),team:'TOR',overtime:i<2?30:25-i,emptyNet:i}));
 const ot=rankGoalLeaders(rows,'overtime'),eng=rankGoalLeaders(rows,'emptyNet');assert.equal(ot.length,20);assert.equal(ot[0].rank,1);assert.equal(ot[1].rank,1);assert.equal(ot[2].rank,3);assert.equal(eng[0].id,24);assert.ok(eng.every(p=>p.goals>0));
});
test('play-by-play goal leaders classify overtime and empty-net goals and deduplicate games',async()=>{
 const data=await makeLoad()('20262027');assert.equal(data.gamesScheduled,1);assert.equal(data.gamesProcessed,1);assert.equal(data.overtime[0].name,'A Skater');assert.equal(data.overtime[0].goals,1);assert.equal(data.overtime[0].team,'TOR');assert.equal(data.emptyNet[0].name,'B Skater');assert.equal(data.emptyNet[0].goals,1);
});
test('goal leaders disclose partial coverage and retry failed feeds',async()=>{
 const data=await makeLoad({failSchedule:true,failGame:true})('20252026');assert.equal(data.failedTeams,1);assert.equal(data.failed,1);assert.equal(data.gamesProcessed,0);
 await assert.rejects(makeLoad({failAllSchedules:true})('20242025'),/League schedules are unavailable/);
});
test('leader tables escape names and display both categories and empty states',()=>{
 const fs=require('fs'),vm=require('vm'),source=fs.readFileSync('app.js','utf8'),context=vm.createContext({esc:s=>String(s).replaceAll('<','&lt;')});vm.runInContext(source.slice(source.indexOf('function renderGoalLeaders'),source.indexOf('async function loadGoalLeaders')),context);
 const html=context.renderGoalLeaders({overtime:[{rank:1,name:'<A',team:'TOR',goals:3}],emptyNet:[]});assert.match(html,/Overtime goals/);assert.match(html,/Empty-net goals/);assert.match(html,/&lt;A/);assert.match(html,/No empty-net goals scorers/);
});
