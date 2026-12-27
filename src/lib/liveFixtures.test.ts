import assert from 'node:assert/strict';
import test from 'node:test';
import { BASELINE_FIXTURES } from '../data/matches';
import type { MatchFixture } from '../engine/types';
import { mergeUpcomingFixtures, sameTeam, sortFixturesChronologically } from './liveFixtures';

function makeLiveFixture(
  id: string,
  leagueId: string,
  date: string,
  kickoff: string,
  homeName: string,
  awayName: string
): MatchFixture {
  const base = BASELINE_FIXTURES[0];
  return {
    ...base,
    id,
    leagueId,
    date,
    kickoff,
    dataOrigin: 'live_verified',
    lastVerifiedAt: 'Calendrier actualisé en direct',
    home: {
      ...base.home,
      name: homeName,
      shortName: homeName.slice(0, 3).toUpperCase(),
      coach: 'À confirmer en direct',
      departures: [],
      arrivals: [],
      absences: [],
      probableXI: [],
    },
    away: {
      ...base.away,
      name: awayName,
      shortName: awayName.slice(0, 3).toUpperCase(),
      coach: 'À confirmer en direct',
      departures: [],
      arrivals: [],
      absences: [],
      probableXI: [],
    },
  };
}

test('sameTeam distinguishes Inter Milan from AC Milan and Real from Atlético', () => {
  assert.equal(sameTeam('Inter Milan', 'Internazionale'), true);
  assert.equal(sameTeam('Inter Milan', 'AC Milan'), false);
  assert.equal(sameTeam('Real Madrid', 'Atlético Madrid'), false);
  assert.equal(sameTeam('Manchester City', 'Manchester United'), false);
  assert.equal(sameTeam('Chelsea', 'Chelsea FC'), true);
  assert.equal(sameTeam('Arsenal', 'Arsenal'), true);
});

test('mergeUpcomingFixtures replaces stale league fixtures, sorts chronologically, and preserves known metadata', () => {
  const stale = BASELINE_FIXTURES.slice(0, 2); // epl + laliga
  const incoming = [
    makeLiveFixture('live-epl-2', 'epl', '2026-12-29', '20:15', 'Everton', 'Manchester City'),
    makeLiveFixture('live-epl-1', 'epl', '2026-12-27', '14:00', 'Coventry City', 'Chelsea'),
  ];

  const merged = mergeUpcomingFixtures(stale, incoming, BASELINE_FIXTURES, ['epl', 'laliga']);

  // EPL had incoming matches -> replaced stale EPL match; LaLiga had none -> kept stale LaLiga
  assert.equal(merged.some((m) => m.id === 'epl-ars-che-01'), false);
  assert.equal(merged.some((m) => m.id === stale[1].id), true);
  assert.equal(merged[0].id, 'live-epl-1');
  assert.equal(merged[1].id, stale[1].id);
  assert.equal(merged[2].id, 'live-epl-2');

  // Known coach/departures from baseline Chelsea preserved on the live fixture
  assert.ok((merged[0].away.departures?.length ?? 0) > 0);
});

test('mergeUpcomingFixtures preserves user liveReport and custom matches', () => {
  const custom = makeLiveFixture('custom-epl-1', 'epl', '2027-01-04', '20:00', 'Fulham', 'Brentford');
  const verifiedBase: MatchFixture = {
    ...makeLiveFixture('live-epl-1', 'epl', '2026-12-27', '14:00', 'Coventry City', 'Chelsea'),
    liveReport: {
      summary: 'Rapport vérifié',
      injuriesSummary: 'RAS',
      tacticalSummary: 'RAS',
      weatherSummary: 'Clair',
      formSummary: 'Solide',
      verifiedAt: '2026-12-27T10:00:00.000Z',
      sources: [],
    },
  };
  const refreshedSame = makeLiveFixture('live-epl-1', 'epl', '2026-12-27', '14:00', 'Coventry City', 'Chelsea');

  const merged = mergeUpcomingFixtures([custom, verifiedBase], [refreshedSame], BASELINE_FIXTURES, ['epl']);
  assert.equal(merged.length, 2);
  assert.equal(merged.find((m) => m.id === 'live-epl-1')?.liveReport?.summary, 'Rapport vérifié');
  assert.equal(merged.some((m) => m.id === 'custom-epl-1'), true);
});

test('sortFixturesChronologically orders by date and kickoff', () => {
  const a = makeLiveFixture('a', 'epl', '2026-12-30', '19:30', 'Fulham', 'Arsenal');
  const b = makeLiveFixture('b', 'epl', '2026-12-27', '16:30', 'Man Utd', 'Forest');
  const c = makeLiveFixture('c', 'epl', '2026-12-27', '14:00', 'Coventry', 'Chelsea');
  const sorted = sortFixturesChronologically([a, b, c]);
  assert.deepEqual(sorted.map((m) => m.id), ['c', 'b', 'a']);
});
