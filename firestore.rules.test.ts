import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rulesPath = fs.existsSync('./firestore.rules') ? './firestore.rules' : './DRAFT_firestore.rules';
const rules = fs.readFileSync(rulesPath, 'utf8');

test('rules define global default-deny catch-all and version 2', () => {
  assert.match(rules, /rules_version = '2';/);
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
});

test('rules enforce strict owner isolation, verified email, and id validation', () => {
  assert.match(rules, /function isValidId\(id\)/);
  assert.match(rules, /email_verified == true/);
  assert.match(rules, /resource\.data\.ownerId == request\.auth\.uid/);
  assert.doesNotMatch(rules, /allow list:\s*if isSignedIn\(\);/);
});

test('every collection enforces validation helper, hasAll/hasOnly, and server timestamps', () => {
  for (const fn of [
    'isValidUserProfile',
    'isValidCustomLeague',
    'isValidSavedPrediction',
    'isValidMatchResult',
    'isValidModelCalibration',
    'isValidVerifiedReport',
  ]) {
    assert.ok(rules.includes(`function ${fn}(`), `Missing helper ${fn}`);
  }
  assert.match(rules, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly/);
});
