import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import https from "node:https";
import * as core from "../dist/dpdp-breach-core.js";
import { completedScopeReview } from "./assessment-fixtures.mjs";

// Each group represents staff sharing a case, with distinct mTLS identities.
// Timing excludes unrelated-ledger seeding and fixture creation.
const journeys = 4;
const warmP95BudgetMs = 5_000;
const base = "/api/v1/records/";
const approvedRound = "scope-review";

function fixture() {
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0,10);
  const review = completedScopeReview(core,today,[],approvedRound);
  const other = {...structuredClone(review),id:"separate-draft",title:"Fictional working draft",answers:[],records:[],evidenceItems:[]};
  const workspace = {format:"dpdp-privacy-workspace",version:1,inventory:[],assessments:[review,other]};
  assert.equal(core.validatePrivacyWorkspace(workspace),null);
  return workspace;
}
function verifyReview(review) {
  const scope = review.assessments.find(a => a.id === approvedRound);
  assert.ok(scope?.canReview);
  assert.deepEqual(scope.blockers,[]);
  return scope.scopeHash;
}

async function runTeam(team,path,request) {
  const {editor,reviewer,reader} = team;
  const reviewPath = path + "/assessment-review", discussionPath = path + "/discussion";
  let lastTitle, revision = 1;
  for (let i = 0; i < journeys; i++) {
    const [prior,review,discussion] = await Promise.all([
      request(editor,"checkout","GET",path),
      request(reviewer,"review","GET",reviewPath),
      request(reader,"discussion","GET",discussionPath),
    ]);
    assert.equal(prior.revision,revision);
    assert.equal(review.revision,revision);
    assert.equal(discussion.comments.length,i);
    const reviewedHash = verifyReview(review);
    lastTitle = "Fictional working draft " + (i + 1);
    prior.data.assessments[1].title = lastTitle;
    const decision = {assessmentId:approvedRound,decision:"approve",note:"Fictional independent review " + i};
    // Both changes start from the same revision. Exactly one must receive 409.
    const race = {
      save: () => request(editor,"save","PUT",path,prior.data,revision,true),
      approve: () => request(reviewer,"approve","POST",reviewPath,decision,revision,true),
    };
    const order = i % 2 === 0 ? ["save","approve"] : ["approve","save"];
    const attempts = await Promise.all(order.map(action => race[action]()));
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
    if (attempts[order.indexOf("save")].status === 409) {
      const latest = await request(editor,"checkout","GET",path);
      assert.equal(latest.revision,revision + 1);
      latest.data.assessments[1].title = lastTitle;
      await request(editor,"save","PUT",path,latest.data,latest.revision);
    } else {
      const latest = await request(reviewer,"review","GET",reviewPath);
      assert.equal(latest.revision,revision + 1);
      assert.equal(verifyReview(latest),reviewedHash);
      await request(reviewer,"approve","POST",reviewPath,decision,latest.revision);
    }
    const note = {assessmentId:approvedRound,questionId:"scope",text:"Fictional team handoff " + i};
    const [posted,visible] = await Promise.all([
      request(editor,"comment","POST",discussionPath,note,revision + 2),
      request(reader,"readApproval","GET",reviewPath),
    ]);
    revision += 3;
    assert.equal(posted.revision,revision);
    assert.equal(visible.receipts.length,i + 1);
    assert.equal(visible.receipts.filter(r=>r.current).length,1);
    assert.equal(visible.receipts.at(-1).scopeHash,reviewedHash);
    assert.equal(visible.receipts.at(-1).note,decision.note);
  }
  const [final,discussion] = await Promise.all([
    request(reader,"checkout","GET",path),request(reader,"discussion","GET",discussionPath),
  ]);
  assert.equal(final.revision,revision);
  assert.equal(final.data.assessments[1].title,lastTitle);
  assert.deepEqual(discussion.comments.map(c=>c.text),Array.from({length:journeys},(_,i)=>"Fictional team handoff " + i));
  assert.ok(discussion.comments.every(c=>c.actor === team.editorName));
}

export async function runAssessmentLoad(port,clients,exchange,summarize) {
  for (const users of [3,12,24]) {
    const agents = clients.slice(0,users).map(credentials=>new https.Agent({...credentials,keepAlive:true,maxSockets:1}));
    const samples = {};
    async function request(agent,name,method,path,body,revision,allowConflict = false) {
      const start = performance.now();
      const res = await exchange(port,agent,method,path,body,revision);
      const operation = res.status === 409 ? name + "Conflict" : name;
      (samples[operation] ??= []).push({elapsed:performance.now()-start,status:res.status,bytes:res.bytes});
      assert.ok(res.status === 200 || (allowConflict && res.status === 409),name + " returned " + res.status);
      return allowConflict ? res : res.value;
    }
    try {
      const teams = [];
      const data = fixture();
      for (let i = 0; i < users; i += 3) {
        const path = base + randomUUID();
        const team = {editor:agents[i],reviewer:agents[i+1],reader:agents[i+2],editorName:"virtual-user-" + (i+1)};
        const seeded = await exchange(port,team.editor,"PUT",path,data,0);
        assert.equal(seeded.status,200);
        // Attach each role to the service before measuring warm requests.
        const identities = await Promise.all([team.editor,team.reviewer,team.reader].map(agent=>exchange(port,agent,"GET","/api/v1/identity")));
        assert.deepEqual(identities.map(r=>r.value.role),["editor","reviewer","reader"]);
        teams.push({team,path});
      }
      const start = performance.now();
      await Promise.all(teams.map(({team,path})=>runTeam(team,path,request)));
      const wallMs = performance.now() - start, operations = summarize(samples);
      const points = Object.values(samples).flat();
      const conflicts = points.filter(p=>p.status === 409).length;
      assert.equal(conflicts,teams.length * journeys);
      for (const [name,result] of Object.entries(operations)) assert.ok(result.p95Ms < warmP95BudgetMs,
        name + " p95 " + result.p95Ms + " ms exceeded the " + warmP95BudgetMs + " ms loopback budget");
      console.log(JSON.stringify({workload:"mixed-assessments",users,teams:teams.length,journeysPerTeam:journeys,
        workspaceBytes:Buffer.byteLength(JSON.stringify(data)),requests:points.length,expectedConflicts:conflicts,
        requestsPerSecond:Number((points.length * 1_000 / wallMs).toFixed(2)),warmP95BudgetMs,operations}));
    } finally { for (const agent of agents) agent.destroy(); }
  }
}
