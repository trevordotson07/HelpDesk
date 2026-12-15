import assert from "node:assert/strict";
import test from "node:test";
import { compareVersions, parseVersion } from "../src/updates/release-version.js";
import { eligibleRelease } from "../src/updates/updates.service.js";

test("release versions follow SemVer precedence",()=>{
  for(const [a,b] of [["1.0.0","1.0.0-beta.9"],["0.3.0-beta.10","0.3.0-beta.2"],["0.3.0-beta.1","0.2.9"],["1.0.0-beta","1.0.0-alpha"]])
    assert.equal(compareVersions(a!,b!),1);
  assert.equal(compareVersions("v1.2.3+build","1.2.3"),0);
  for(const v of ["latest","1.02.3","1.2.3-beta.01","1.2"])assert.equal(parseVersion(v),null);
});
test("stable channel excludes prereleases even if the flag is wrong",()=>{
  const release=(version:string,prerelease:boolean)=>({version,prerelease,url:"https://github.com",publishedAt:"2026-01-01",summary:""});
  const releases=[release("0.3.0-beta.2",false),release("0.2.0",false),release("0.4.0",true)];
  assert.equal(eligibleRelease(releases,"stable")?.version,"0.2.0");
  assert.equal(eligibleRelease(releases,"beta")?.version,"0.4.0");
});
