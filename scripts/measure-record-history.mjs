import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { openStore } from "../shared/store.mjs";
import { readDiscussion } from "../shared/team-discussion.mjs";
import { readAssessmentReview } from "../shared/assessment-review.mjs";
import { completedScopeReview } from "./assessment-fixtures.mjs";
import * as core from "../dist/dpdp-breach-core.js";

const store = openStore(":memory:",randomBytes(32),30);
const principal = {tenant:"fictional",actor:"benchmark",role:"editor",fingerprint:"actor-A"};
const id = randomUUID();
const base = {format:"dpdp-privacy-workspace",version:1,inventory:[]};
try {
  store.write(principal,id,0,"save",{...base,assessments:[completedScopeReview(core,"2026-12-05")]});
  store.write(principal,id,1,"team_comment",{evidence:JSON.stringify({assessmentId:"round",questionId:"scope",text:"Fictional handoff"})});
  for (let i=0; i<1500; i++) store.write(principal,randomUUID(),0,"save",base);

  const operations = {
    discussion: () => readDiscussion(store,principal,id).comments.length,
    review: () => readAssessmentReview(store,principal,id,core).assessments.length,
  };
  for (const [name,read] of Object.entries(operations)) {
    const samples = [];
    for (let i=0; i<35; i++) {
      const start = performance.now();
      assert.equal(read(),1);
      if (i>=5) samples.push(performance.now()-start);
    }
    samples.sort((a,b)=>a-b);
    const percentile = p => Number(samples[Math.ceil(p*samples.length)-1].toFixed(2));
    console.log(JSON.stringify({operation:name,unrelatedEvents:1500,samples:samples.length,p50Ms:percentile(0.5),p95Ms:percentile(0.95)}));
  }
} finally { store.close(); }
