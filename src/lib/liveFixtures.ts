import type { MatchFixture, TeamProfile } from '../engine/types';

function normalizeTeamName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(fc|afc|cf|sc|ac|as|ssc|rc|rcd|ud|cd|ca|se|cr|fk|sv|vfb|vfl|tsg|rb|bsc|us|ogc|osc|aj|saint-germain|de|la|le|les|hotspur|united|city|albion|wanderers|rovers|town|athletic|atletico|olympique|borussia|inter|internazionale)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function sameTeam(a: string, b: string): boolean {
  const rawA = a.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const rawB = b.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  if (!rawA || !rawB) return false;
  if (rawA === rawB) return true;
  const isInterA = rawA === 'inter' || rawA.includes('inter milan') || rawA.includes('internazionale');
  const isInterB = rawB === 'inter' || rawB.includes('inter milan') || rawB.includes('internazionale');
  if (isInterA || isInterB) return isInterA && isInterB;
  if (rawA.includes('milan') && rawB.includes('milan')) {
    return rawA.includes('ac ') === rawB.includes('ac ');
  }
  if (rawA.includes('manchester') && rawB.includes('manchester')) {
    return rawA.includes('city') === rawB.includes('city');
  }
  if (rawA.includes('madrid') && rawB.includes('madrid')) {
    return rawA.includes('real') === rawB.includes('real');
  }
  const na = normalizeTeamName(a);
  const nb = normalizeTeamName(b);
  if (na && nb && na === nb) return true;
  if (na && nb && na.length >= 4 && nb.length >= 4 && (na.includes(nb) || nb.includes(na))) {
    return true;
  }
  return false;
}

function enrichTeamFromKnownProfiles(team: TeamProfile, knownProfiles: TeamProfile[]): TeamProfile {
  const match = knownProfiles.find((p) => sameTeam(p.name, team.name));
  if (!match) return team;
  return {
    ...team,
    coach: team.coach === 'À confirmer en direct' || !team.coach ? match.coach : team.coach,
    coachChangedRecently: team.coachChangedRecently || match.coachChangedRecently,
    formation: team.formation || match.formation,
    tacticalStyle: team.tacticalStyle || match.tacticalStyle,
    departures: team.departures && team.departures.length > 0 ? team.departures : match.departures,
    arrivals: team.arrivals && team.arrivals.length > 0 ? team.arrivals : match.arrivals,
    probableXI: team.probableXI && team.probableXI.length > 0 ? team.probableXI : match.probableXI,
    absences: team.absences && team.absences.length > 0 ? team.absences : match.absences,
    recentResults:
      team.recentResults && team.recentResults.length > 0 ? team.recentResults : match.recentResults,
  };
}

function fixtureKey(m: MatchFixture): string {
  return `${m.leagueId}|${m.date}|${normalizeTeamName(m.home.name)}|${normalizeTeamName(m.away.name)}`;
}

export function sortFixturesChronologically(list: MatchFixture[]): MatchFixture[] {
  return [...list].sort((a, b) => {
    const ka = `${a.date}T${a.kickoff || '00:00'}`;
    const kb = `${b.date}T${b.kickoff || '00:00'}`;
    return ka.localeCompare(kb);
  });
}

/**
 * Merges real upcoming fixtures fetched from the server with existing fixtures.
 * - Preserves detailed liveReport / user-verified absences if the same match already exists.
 * - Enriches newly discovered teams with known 2025-2026 coach/transfers/XI metadata when matching.
 * - Preserves custom user-added matches.
 * - When `refreshedLeagueIds` is provided, replaces older stale fixtures ONLY for those leagues
 *   that returned at least one live match (so leagues in off-season / break remain gracefully populated).
 */
export function mergeUpcomingFixtures(
  current: MatchFixture[],
  incoming: MatchFixture[],
  knownBaseline: MatchFixture[] = [],
  refreshedLeagueIds?: string[]
): MatchFixture[] {
  if (incoming.length === 0) return current;

  const knownProfiles: TeamProfile[] = [];
  for (const m of [...current, ...knownBaseline]) {
    knownProfiles.push(m.home, m.away);
  }

  const existingById = new Map<string, MatchFixture>();
  const existingByKey = new Map<string, MatchFixture>();
  for (const m of current) {
    existingById.set(m.id, m);
    existingByKey.set(fixtureKey(m), m);
  }

  const incomingLeagues = new Set(incoming.map((m) => m.leagueId));
  const targetReplaceSet = new Set(
    (refreshedLeagueIds ?? []).filter((id) => incomingLeagues.has(id))
  );

  // Keep custom matches + fixtures from leagues that were NOT replaced
  const kept: MatchFixture[] = current.filter((m) => {
    if (m.id.startsWith('custom-')) return true;
    if (m.liveReport) return true;
    if (targetReplaceSet.has(m.leagueId)) return false;
    return true;
  });

  const resultByKey = new Map<string, MatchFixture>();
  const resultById = new Map<string, MatchFixture>();

  for (const m of kept) {
    const k = fixtureKey(m);
    resultById.set(m.id, m);
    resultByKey.set(k, m);
  }

  for (const raw of incoming) {
    const key = fixtureKey(raw);
    const prev = existingById.get(raw.id) ?? existingByKey.get(key);

    const enrichedHome = enrichTeamFromKnownProfiles(raw.home, knownProfiles);
    const enrichedAway = enrichTeamFromKnownProfiles(raw.away, knownProfiles);

    const merged: MatchFixture = prev?.liveReport
      ? {
          ...raw,
          home: {
            ...enrichedHome,
            absences: prev.home.absences,
            departures: prev.home.departures ?? enrichedHome.departures,
            arrivals: prev.home.arrivals ?? enrichedHome.arrivals,
            recentResults: prev.home.recentResults ?? enrichedHome.recentResults,
            coach: prev.home.coach || enrichedHome.coach,
          },
          away: {
            ...enrichedAway,
            absences: prev.away.absences,
            departures: prev.away.departures ?? enrichedAway.departures,
            arrivals: prev.away.arrivals ?? enrichedAway.arrivals,
            recentResults: prev.away.recentResults ?? enrichedAway.recentResults,
            coach: prev.away.coach || enrichedAway.coach,
          },
          liveReport: prev.liveReport,
        }
      : {
          ...raw,
          home: enrichedHome,
          away: enrichedAway,
        };

    // Deduplicate by id or normalized matchup+date key
    const existingEntry = resultById.get(merged.id) ?? resultByKey.get(key);
    if (existingEntry) {
      const oldKey = fixtureKey(existingEntry);
      resultById.delete(existingEntry.id);
      resultByKey.delete(oldKey);
    }
    resultById.set(merged.id, merged);
    resultByKey.set(key, merged);
  }

  return sortFixturesChronologically(Array.from(resultById.values()));
}
