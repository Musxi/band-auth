import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createIdpClient } from '../dist/index.js';

// Transport-only UI contract. All data is fictional; no live authentication or
// challenge requests, no signing logic, and no assertion of authorization.
test('normal social sign-in forwards the host-provided opaque continuation unchanged', async () => {
  const requests = [];
  const client = createIdpClient({baseUrl:'https://auth.example.test', fetch: async (url, init) => {
    requests.push({path:new URL(url).pathname,body:JSON.parse(init.body)});
    return new Response(JSON.stringify({url:'https://provider.example.test/sign-in'}),{headers:{'content-type':'application/json'}});
  }});
  const opaque = 'fictional-provider-supplied-continuation';
  assert.equal(await client.getSocialSignInUrl({provider:'google',callbackURL:'https://app.example.test/return',oauthQuery:opaque}), 'https://provider.example.test/sign-in');
  assert.equal(requests.length,1);
  assert.equal(requests[0].path,'/sign-in/social');
  assert.equal(requests[0].body.oauth_query,opaque);
  assert.equal(requests[0].body.callbackURL,'https://app.example.test/return');
  assert.equal(requests[0].body.disableRedirect,true);
  await client.getSocialSignInUrl({provider:'google',callbackURL:'https://app.example.test/return'});
  assert.equal(Object.hasOwn(requests[1].body,'oauth_query'),false);
});
