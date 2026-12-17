import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGoogleOAuthRedirectUrl,
  extractOAuthUrlFeedback,
  resolveReturnHashAfterOAuth,
  stripOAuthParamsFromUrl,
} from './googleOAuth';

test('extractOAuthUrlFeedback parses PKCE query params combined with hash route', () => {
  const feedback = extractOAuthUrlFeedback('https://example.com/?code=abc-123&sb_flow_id=flow-1#/staff');
  assert.equal(feedback.code, 'abc-123');
  assert.equal(feedback.flowId, 'flow-1');
  assert.equal(feedback.readableError, null);
  assert.equal(feedback.hasCallbackPayload, true);
});

test('extractOAuthUrlFeedback parses OAuth errors appended after hash route', () => {
  const feedback = extractOAuthUrlFeedback(
    'https://example.com/#/staff?error=server_error&error_description=Unable+to+exchange+external+code+invalid_client',
  );
  assert.equal(feedback.errorCode, 'server_error');
  assert.match(feedback.readableError || '', /Client Secret Google/i);
  assert.equal(feedback.hasCallbackPayload, true);
});

test('extractOAuthUrlFeedback translates access_denied cleanly', () => {
  const feedback = extractOAuthUrlFeedback('https://example.com/?error=access_denied#/account');
  assert.equal(feedback.errorCode, 'access_denied');
  assert.match(feedback.readableError || '', /annulée/i);
});

test('stripOAuthParamsFromUrl cleans code and error params while preserving hash route', () => {
  const cleaned = stripOAuthParamsFromUrl(
    'https://example.com/?code=abc&sb_flow_id=f1&oauth_popup=1&invite=tok99#/staff?error=access_denied',
  );
  assert.equal(cleaned, 'https://example.com/?invite=tok99#/staff');
});

test('buildGoogleOAuthRedirectUrl falls back to active origin when VITE_AUTH_REDIRECT_URL differs', () => {
  const redirect = buildGoogleOAuthRedirectUrl({
    currentHref: 'https://ais-dev-preview.run.app/?code=old_code#/staff',
    configuredRedirectBase: 'https://forslog.github.io/POS/',
    targetHash: '#/staff',
    invitationToken: 'inv-123',
    isPopup: true,
  });
  assert.equal(redirect, 'https://ais-dev-preview.run.app/?invite=inv-123&oauth_popup=1#/staff');
});

test('buildGoogleOAuthRedirectUrl honors configured base URL on matching origin', () => {
  const redirect = buildGoogleOAuthRedirectUrl({
    currentHref: 'https://forslog.github.io/POS/#/account',
    configuredRedirectBase: 'https://forslog.github.io/POS/',
    targetHash: '#/account',
  });
  assert.equal(redirect, 'https://forslog.github.io/POS/#/account');
});

test('resolveReturnHashAfterOAuth restores saved staff or account route when hash was stripped', () => {
  assert.equal(
    resolveReturnHashAfterOAuth({
      currentHash: '',
      storedReturnHash: '#/staff',
      hadOAuthCallback: true,
    }),
    '#/staff',
  );
  assert.equal(
    resolveReturnHashAfterOAuth({
      currentHash: '#/shop/demo',
      storedReturnHash: '#/staff',
      hadOAuthCallback: true,
    }),
    null,
  );
  assert.equal(
    resolveReturnHashAfterOAuth({
      currentHash: '',
      storedReturnHash: 'https://evil.example/',
      hadOAuthCallback: true,
    }),
    null,
  );
});
