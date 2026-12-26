// A short, fully known match recorded through the real recordDelivery, so
// fact and Ask tests can check exact figures.
//
// 1 over a side. Mumbai Mavericks 15/1 (Mehta 7*, Rao 0, Malhotra 6*; Selvam
// 1.0-14-1); Chennai Chargers 16/1 in 0.4 (Raman 11*, Subramanian 0, Varma 4*;
// Bhosale 0.4-16-1). Chennai Chargers won by 9 wickets.
import { createMatch, startMatch, recordDelivery } from '../../src/services/matchService.js';

const MUMBAI = { bowler: 'Bharath Selvam' };
const CHENNAI = { bowler: 'Karan Bhosale' };
const none = { extraType: 'none', extraRuns: 0 };

export const FIRST_INNINGS = [
  { ...MUMBAI, ...none, batter: 'Arjun Mehta', batterRuns: 4 },
  { ...MUMBAI, ...none, batter: 'Arjun Mehta', batterRuns: 1 },
  { ...MUMBAI, batter: 'Kabir Rao', batterRuns: 0, extraType: 'wide', extraRuns: 1 },
  { ...MUMBAI, ...none, batter: 'Kabir Rao', batterRuns: 0, wicket: { kind: 'bowled', playerOut: 'Kabir Rao' } },
  { ...MUMBAI, ...none, batter: 'Dev Malhotra', batterRuns: 6 },
  { ...MUMBAI, batter: 'Dev Malhotra', batterRuns: 0, extraType: 'legBye', extraRuns: 1 },
  { ...MUMBAI, ...none, batter: 'Arjun Mehta', batterRuns: 2 },
];

export const SECOND_INNINGS = [
  { ...CHENNAI, ...none, batter: 'Karthik Raman', batterRuns: 6 },
  { ...CHENNAI, batter: 'Karthik Raman', batterRuns: 4, extraType: 'noBall', extraRuns: 1 },
  { ...CHENNAI, ...none, batter: 'Karthik Raman', batterRuns: 1 },
  { ...CHENNAI, ...none, batter: 'Arvind Subramanian', batterRuns: 0, wicket: { kind: 'caught', playerOut: 'Arvind Subramanian' } },
  { ...CHENNAI, ...none, batter: 'Siddharth Varma', batterRuns: 4 },
];

export async function recordScriptedMatch(publicId, { secondInnings = SECOND_INNINGS } = {}) {
  await createMatch({ publicId, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', oversPerInnings: 1 });
  await startMatch(publicId);
  for (const delivery of [...FIRST_INNINGS, ...secondInnings]) {
    await recordDelivery(publicId, delivery);
  }
}
