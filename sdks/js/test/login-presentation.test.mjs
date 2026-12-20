import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveLoginPresentation, loginContext, loginLocale, requestedLoginLocale, loginCopy } from "../dist/login-presentation.js";

const fixture = new URL("../../../spec/login-presentation/v1/vectors.json", import.meta.url);
for (const {id,input,expected} of JSON.parse(readFileSync(fixture, "utf8")).vectors) {
  test("login " + id, () => assert.deepEqual(resolveLoginPresentation(input), expected));
}
test("a matching label cannot hide a different client", () => {
  const data = { client: {clientId:"a",displayName:"Example"}, branding: {brandName:"Example"} };
  const methods = {clientId:"b",siteName:"Example"};
  assert.equal(loginContext(data, methods).relation, "cross");
  assert.equal(loginContext(data, {...methods,clientId:"a"}).relation, "same");
  assert.equal(loginContext(data, {...methods,clientMatched:false}).relation, "none");
});
test("locale list precedes defaults and localized copy is per key", () => {
  const nested = new URLSearchParams({oauth_query: "client_id=a&ui_locales=fr+en-US"});
  assert.equal(loginLocale(requestedLoginLocale(nested), "zh-CN"), "en-US");
  assert.equal(loginLocale("de", "zh-CN", ["en-US"]), "zh-CN");
  assert.deepEqual(loginCopy({copy:{loginTitle:"A",loginSubtitle:"B"},localizedCopy:{"en-US":{loginTitle:"C"}}}, "en-US"),
    {loginTitle:"C",loginSubtitle:"B"});
});
