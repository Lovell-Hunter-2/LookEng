import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectAuthProvider,
  mapFirebaseAuthErrorMessage,
  validateEmailAddress,
  validatePasswordInput,
} from './authHelpers';

test('detectAuthProvider distinguishes google, password, anonymous, and fallback', () => {
  assert.equal(detectAuthProvider(true, []), 'anonymous');
  assert.equal(detectAuthProvider(false, ['google.com']), 'google');
  assert.equal(detectAuthProvider(false, ['password']), 'password');
  assert.equal(detectAuthProvider(false, []), 'other');
});

test('validateEmailAddress and validatePasswordInput reject invalid payloads and pass valid ones', () => {
  assert.ok(validateEmailAddress(''));
  assert.ok(validateEmailAddress('not-an-email'));
  assert.equal(validateEmailAddress('user@example.com'), null);

  assert.ok(validatePasswordInput('', false));
  assert.ok(validatePasswordInput('12345', true));
  assert.equal(validatePasswordInput('12345', false), null);
  assert.equal(validatePasswordInput('123456', true), null);
});

test('mapFirebaseAuthErrorMessage maps email, password, anonymous, and operation-not-allowed errors cleanly', () => {
  assert.match(mapFirebaseAuthErrorMessage({ code: 'auth/invalid-credential' }), /Email hoặc mật khẩu/);
  assert.match(mapFirebaseAuthErrorMessage({ code: 'auth/email-already-in-use' }), /đã được đăng ký/);
  assert.match(mapFirebaseAuthErrorMessage({ code: 'auth/operation-not-allowed' }), /Firebase Authentication Console/);
  assert.match(mapFirebaseAuthErrorMessage({ code: 'auth/credential-already-in-use' }), /đã tồn tại/);
});
