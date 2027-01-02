import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeIndianPhone, normalizeEmail, phoneOnlyEmail, phoneVariants } from './patientIdentity';
test('phone normalization', () => {
  assert.equal(normalizeIndianPhone('98765 43210'), '+919876543210');
  assert.equal(normalizeIndianPhone('+91-9876543210'), '+919876543210');
  assert.equal(normalizeIndianPhone('09876543210'), '+919876543210');
  assert.equal(normalizeIndianPhone('12345'), null);
  assert.equal(normalizeIndianPhone(''), null);
});
test('email normalization rejects walkin placeholders', () => {
  assert.equal(normalizeEmail(' A@B.com '), 'a@b.com');
  assert.equal(normalizeEmail('walkin.1.2@local'), null);
  assert.equal(normalizeEmail('nope'), null);
});
test('phone-only placeholder is deterministic, variants cover stored forms', () => {
  assert.equal(phoneOnlyEmail('+919876543210'), 'patient919876543210@phone.healtara.local');
  assert.ok(phoneVariants('+919876543210').includes('9876543210'));
});
