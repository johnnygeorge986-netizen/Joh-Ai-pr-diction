import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  deleteDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  HistoricalMatchRecord,
  League,
  MatchPrediction,
  ModelWeights,
} from '../engine/types';

function sanitizeDocId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96) || 'item';
}

function clampStr(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

export async function syncUserProfile(
  uid: string,
  displayName: string,
  email: string | null,
  preferredTheme: 'light' | 'dark'
) {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const updatePayload: Record<string, unknown> = {
        displayName: clampStr(displayName || 'Analyste', 80),
        preferredTheme,
        updatedAt: serverTimestamp(),
      };
      if (email) updatePayload.email = clampStr(email, 160);
      await updateDoc(ref, updatePayload);
    } else {
      const payload: Record<string, unknown> = {
        ownerId: uid,
        displayName: clampStr(displayName || 'Analyste', 80),
        preferredTheme,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (email) payload.email = clampStr(email, 160);
      await setDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveCustomLeagueToCloud(uid: string, league: League) {
  const id = sanitizeDocId(league.id).slice(0, 64);
  const path = `users/${uid}/customLeagues/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'customLeagues', id), {
      ownerId: uid,
      leagueId: id,
      name: clampStr(league.name, 80),
      country: clampStr(league.country, 60),
      code: clampStr(league.code.toUpperCase(), 12),
      avgGoals: Math.max(1, Math.min(6, Number(league.avgGoals))),
      homeAdvantage: Math.max(0.8, Math.min(1.8, Number(league.homeAdvantage))),
      tier: league.tier,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function loadCustomLeaguesFromCloud(uid: string): Promise<League[]> {
  const path = `users/${uid}/customLeagues`;
  try {
    const q = query(
      collection(db, 'users', uid, 'customLeagues'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.leagueId),
        name: String(data.name),
        country: String(data.country),
        code: String(data.code),
        avgGoals: Number(data.avgGoals),
        homeAdvantage: Number(data.homeAdvantage),
        tier: data.tier as League['tier'],
        isCustom: true,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function savePredictionToCloud(
  uid: string,
  meta: {
    matchId: string;
    leagueId: string;
    homeTeam: string;
    awayTeam: string;
    matchDate: string;
  },
  prediction: MatchPrediction
) {
  const id = sanitizeDocId(`${meta.matchId}_${meta.matchDate}`);
  const path = `users/${uid}/predictions/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'predictions', id), {
      ownerId: uid,
      matchId: sanitizeDocId(meta.matchId),
      leagueId: sanitizeDocId(meta.leagueId).slice(0, 64),
      homeTeam: clampStr(meta.homeTeam, 80),
      awayTeam: clampStr(meta.awayTeam, 80),
      matchDate: clampStr(meta.matchDate, 32),
      primaryScore: clampStr(prediction.primaryScore.label, 12),
      lambdaHome: Number(prediction.lambdaHome.toFixed(3)),
      lambdaAway: Number(prediction.lambdaAway.toFixed(3)),
      probHome: Number(prediction.probHome.toFixed(4)),
      probDraw: Number(prediction.probDraw.toFixed(4)),
      probAway: Number(prediction.probAway.toFixed(4)),
      probOver25: Number(prediction.over25.toFixed(4)),
      probBtts: Number(prediction.bttsYes.toFixed(4)),
      confidence: Math.round(prediction.confidence),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveMatchResultToCloud(uid: string, record: HistoricalMatchRecord) {
  const id = sanitizeDocId(record.id);
  const path = `users/${uid}/matchResults/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'matchResults', id), {
      ownerId: uid,
      matchId: id,
      leagueId: sanitizeDocId(record.leagueId).slice(0, 64),
      homeTeam: clampStr(record.homeTeam, 80),
      awayTeam: clampStr(record.awayTeam, 80),
      matchDate: clampStr(record.date, 32),
      homeGoals: Math.max(0, Math.min(30, Math.round(record.homeGoals))),
      awayGoals: Math.max(0, Math.min(30, Math.round(record.awayGoals))),
      homeXg: Math.max(0, Math.min(15, Number(record.homeXg.toFixed(2)))),
      awayXg: Math.max(0, Math.min(15, Number(record.awayXg.toFixed(2)))),
      verified: Boolean(record.verified),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function loadMatchResultsFromCloud(uid: string): Promise<HistoricalMatchRecord[]> {
  const path = `users/${uid}/matchResults`;
  try {
    const q = query(
      collection(db, 'users', uid, 'matchResults'),
      where('ownerId', '==', uid),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.matchId),
        leagueId: String(data.leagueId),
        homeTeam: String(data.homeTeam),
        awayTeam: String(data.awayTeam),
        date: String(data.matchDate),
        homeGoals: Number(data.homeGoals),
        awayGoals: Number(data.awayGoals),
        homeXg: Number(data.homeXg),
        awayXg: Number(data.awayXg),
        verified: Boolean(data.verified),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteMatchResultFromCloud(uid: string, matchId: string) {
  const id = sanitizeDocId(matchId);
  const path = `users/${uid}/matchResults/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'matchResults', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveCalibrationToCloud(
  uid: string,
  weights: ModelWeights,
  metrics: { brierScore: number; logLoss: number; sampleSize: number }
) {
  const id = sanitizeDocId(`cal_${Date.now()}`);
  const path = `users/${uid}/calibrations/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'calibrations', id), {
      ownerId: uid,
      homeAdvantage: Number(weights.homeAdvantage.toFixed(3)),
      dixonColesRho: Number(weights.dixonColesRho.toFixed(3)),
      xgWeight: Number(weights.xgWeight.toFixed(3)),
      eloWeight: Number(weights.eloWeight.toFixed(3)),
      recencyDecay: Number(weights.recencyDecay.toFixed(3)),
      injurySensitivity: Number(weights.injurySensitivity.toFixed(3)),
      brierScore: Number(metrics.brierScore.toFixed(4)),
      logLoss: Number(metrics.logLoss.toFixed(4)),
      sampleSize: Math.round(metrics.sampleSize),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveVerifiedReportToCloud(
  uid: string,
  matchId: string,
  report: { summary: string; injuriesSummary: string; sourcesCount: number; verifiedAt: string }
) {
  const id = sanitizeDocId(`rep_${matchId}`);
  const path = `users/${uid}/verifiedReports/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'verifiedReports', id), {
      ownerId: uid,
      matchId: sanitizeDocId(matchId),
      summary: clampStr(report.summary, 4000),
      injuriesNote: clampStr(report.injuriesSummary, 2000),
      sourceCount: Math.max(0, Math.min(100, Math.round(report.sourcesCount))),
      verifiedAt: clampStr(report.verifiedAt, 40),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
