// Unit tests for security helpers. Run: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert';
import { stripSensitive, isAllowedOrigin, clampPage, clampPageSize, getJwtSecret } from './security';
import { phonesMatch } from './firebaseAuth';

test('stripSensitive removes nested password hashes', () => {
  const payload: any = {
    user: { id: 1, email: 'a@b.c', password: '$2a$hash' },
    doctors: [{ id: 2, user: { password: 'x', email: 'd@e.f' } }],
    token: 'keep-me',
  };
  stripSensitive(payload);
  assert.strictEqual(payload.user.password, undefined);
  assert.strictEqual(payload.doctors[0].user.password, undefined);
  assert.strictEqual(payload.user.email, 'a@b.c');
  assert.strictEqual(payload.token, 'keep-me');
});

test('isAllowedOrigin rejects look-alike origins', () => {
  assert.strictEqual(isAllowedOrigin(undefined), true);
  assert.strictEqual(isAllowedOrigin('https://healtara.com'), true);
  assert.strictEqual(isAllowedOrigin('https://birla.healtara.com'), true);
  assert.strictEqual(isAllowedOrigin('https://heal-tara-web-zeds-projects-58878cb7.vercel.app'), true);
  assert.strictEqual(isAllowedOrigin('https://evil-healtara.com'), false);
  assert.strictEqual(isAllowedOrigin('https://healtara.com.evil.com'), false);
  assert.strictEqual(isAllowedOrigin('https://random-project.vercel.app'), false);
  assert.strictEqual(isAllowedOrigin('http://localhost:3000'), true);
});

test('pagination clamps', () => {
  assert.strictEqual(clampPage('3'), 3);
  assert.strictEqual(clampPage('-5'), 1);
  assert.strictEqual(clampPage('abc'), 1);
  assert.strictEqual(clampPageSize('100000', 30, 100), 100);
  assert.strictEqual(clampPageSize('0', 30, 100), 30);
});

test('getJwtSecret fails closed in production', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevSecret = process.env.JWT_SECRET;
  process.env.NODE_ENV = 'production';
  delete process.env.JWT_SECRET;
  assert.throws(() => getJwtSecret());
  process.env.JWT_SECRET = 'a-very-long-random-secret-value';
  assert.strictEqual(getJwtSecret(), 'a-very-long-random-secret-value');
  process.env.NODE_ENV = prevEnv;
  if (prevSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = prevSecret;
});

test('phonesMatch compares last 10 digits', () => {
  assert.strictEqual(phonesMatch('+919876543210', '9876543210'), true);
  assert.strictEqual(phonesMatch('+919876543210', '+918765432109'), false);
  assert.strictEqual(phonesMatch(null, '9876543210'), false);
});
