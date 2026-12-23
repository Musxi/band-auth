import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSocialOAuthQuery } from '../../apps/portal/src/lib/social-oauth-query.ts';

test('hosted UI keeps the provider-supplied context unchanged and excludes unrelated page decoration', () => {
  const original = new URLSearchParams([['client_id','fictional-client'],['prompt','login'],['ba_param','client_id'],['ba_param','prompt'],['sig','fictional-invalid-signature']]);
  const observed = new URLSearchParams(original); observed.set('theme','dark');
  assert.equal(readSocialOAuthQuery(observed), original.toString());
  assert.equal(new URLSearchParams(readSocialOAuthQuery(observed)).get('prompt'),'login');
});
test('nested context passes through without interpreting it; ordinary entry has no context', () => {
  assert.equal(readSocialOAuthQuery(new URLSearchParams({'oauth_query':'opaque-fictional-context'})),'opaque-fictional-context');
  assert.equal(readSocialOAuthQuery(new URLSearchParams('prompt=login')),undefined);
  assert.equal(readSocialOAuthQuery(null),undefined);
});
