import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DesktopRuntime } from "../runtime.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
async function repository(cwd) {
  await exec("git", ["init", "-b", "main", cwd]);
  await exec("git", ["remote", "add", "origin", "https://github.com/example/project"], { cwd });
}
const pid = "abcdef01-1234-4321-abcd-123456789012",
  sid = "abcdef02-1234-4321-abcd-123456789012";
async function fixture(t) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "bridgain-ai-test-")));
  const cwd = join(directory, "project");
  await mkdir(cwd);
  await repository(cwd);
  let user = { id: "dev1", accountType: "team" };
  const calls = [],
    events = [];
  const runtime = new DesktopRuntime({
    directory,
    gitAccessRun: async () => ({ stdout: "" }),
    api: async (path, body) => {
      calls.push({ path, body });
      if (path === "/api/auth/me") return { user };
      if (path === "/api/workspace") return { projects: [pid, "abcdef03-1234-4321-abcd-123456789012"].map(id => ({ id, repositoryUrls: ["https://github.com/example/project"] })) };
      if (path.endsWith("/" + sid))
        return {
          session: { provider: "codex", localSessionId: null },
          requests: [],
        };
      return {};
    },
    chooseFolder: async () => cwd,
    emit: (e) => events.push(e),
    openAuth: async () => {},
  });
  runtime.provider = async () => ({status:async()=>({connected:false})});
  t.after(async()=>{runtime.release();await rm(directory,{recursive:true,force:true});});
  runtime.origin = "https://developer.example.test";
  await runtime.load();
  return { runtime, calls, events, cwd, setUser: (u) => (user = u) };
}
test("AI stays optional: an unconnected developer has no provider process", async (t) => {
  const { runtime } = await fixture(t);
  runtime.provider = () => {
    throw Error("Unexpected provider startup");
  };
  const state = await runtime.state();
  assert.equal(state.providers.codex.connected, false);
  assert.equal(state.providers.claude.connected, false);
});
test("local folders and provider enablement are separated by server and developer identity", async (t) => {
  const { runtime, cwd, setUser } = await fixture(t);
  await runtime.folder(pid);
  const first = await runtime.owner();
  first.settings.enabled.codex = true;
  setUser({ id: "dev2", accountType: "team" });
  const second = await runtime.owner();
  assert.notEqual(first.key, second.key);
  assert.equal(second.settings.folders[pid], undefined);
  assert.equal(first.settings.folders[pid], await realpath(cwd));
  runtime.origin = "https://other.example.test";
  const other = await runtime.owner();
  assert.notEqual(second.key, other.key);
});
test("each project keeps its own folder, including after reload and disconnect", async (t) => {
  const { runtime, cwd } = await fixture(t);
  const otherPid = "abcdef03-1234-4321-abcd-123456789012";
  const otherFolder = join(cwd, "other-project");
  await mkdir(otherFolder);
  await repository(otherFolder);
  await runtime.folder(pid);
  runtime.chooseFolder = async () => otherFolder;
  await runtime.folder(otherPid);
  await runtime.load();
  let state = await runtime.state();
  assert.equal(state.folders[pid], await realpath(cwd));
  assert.equal(state.folders[otherPid], await realpath(otherFolder));
  runtime.chooseFolder = async () => null;
  await runtime.folder(pid);
  assert.equal((await runtime.state()).folders[pid], await realpath(cwd));
  await runtime.clearFolder(pid);
  await runtime.load();
  state = await runtime.state();
  assert.equal(state.folders[pid], undefined);
  assert.equal(state.folders[otherPid], await realpath(otherFolder));
});
test("an AI tool remains bound to its original user, project and session", async (t) => {
  const { runtime, calls, setUser } = await fixture(t);
  const owner = await runtime.owner();
  const run = {
    id: sid,
    owner: owner.key,
    base: `/api/workspace/projects/${pid}/ai/sessions/${sid}`,
  };
  runtime.runs.set(sid, run);
  await runtime.callTool(run, "get_requests", {});
  assert.equal(calls.at(-1).path, run.base + "/tools");
  await assert.rejects(runtime.callTool(run, "delete_project", {}));
  setUser({ id: "another", accountType: "team" });
  await assert.rejects(
    runtime.callTool(run, "save_draft", { kind: "note" }),
    /계정이 변경/,
  );
});
test("investigation requires a connected subscription and an explicitly selected folder", async (t) => {
  const { runtime } = await fixture(t);
  await assert.rejects(runtime.run(pid, sid, "research"), /먼저 연결/);
  const owner = await runtime.owner();
  owner.settings.enabled.codex = true;
  await assert.rejects(runtime.run(pid, sid, "research"), /로컬 폴더/);
});
test("same-session double starts are blocked during async preflight", async (t) => {
  const { runtime } = await fixture(t);
  let release;
  runtime.prepareRun = () => new Promise((resolve) => (release = resolve));
  const first = runtime.run(pid, sid, "first");
  await assert.rejects(runtime.run(pid, sid, "second"), /이미 조사 중/);
  release({ started: true });
  await first;
  assert.equal(runtime.starting.size, 0);
});

test("a rename arriving during sync gets a fresh snapshot after the pending sync", async (t) => {
  const { runtime } = await fixture(t);
  const owner = await runtime.owner();
  owner.settings.enabled.codex = true;
  const api = runtime.api;
  let name = "before", snapshots = 0, release, started;
  const inCreate = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  runtime.api = async (path, ...args) => {
    if (path === "/api/workspace") {
      snapshots++;
      return { projects: [{ id: pid, name, canManage: true }] };
    }
    return api(path, ...args);
  };
  let stored;
  runtime.provider = async () => ({
    start: async () => {},
    rpc: async (method, params) => {
      if (method === "project/create") {
        started();
        await gate;
        stored = { id: "codex-project", ...params };
      } else if (method === "project/update") Object.assign(stored, params);
      return { project: stored };
    },
  });
  const first = runtime.syncProjects();
  await inCreate;
  name = "after";
  const second = runtime.syncProjects();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(snapshots, 1);
  release();
  const results = await Promise.all([first, second]);
  assert.equal(snapshots, 2);
  assert.equal(stored.name, "after");
  assert.equal(owner.settings.codexProjects[pid].name, "after");
  assert.ok(results.every(result => result.synced === 1 && !result.error));
  assert.equal(runtime.projectSyncs.size, 0);
});

test("opening Codex requires an owned Codex session and a valid local thread ID", async (t) => {
  const { runtime, setUser } = await fixture(t);
  const owner = await runtime.owner();
  const localId = "abcdef04-1234-4321-abcd-123456789012";
  owner.settings.localSessions[sid] = { pid, localId };
  const api = runtime.api;
  const opened = [];
  let session = { provider: "codex", localSessionId: localId };
  runtime.openCodexUrl = async url => opened.push(url);
  runtime.api = async (path, ...args) => path.endsWith(`/${sid}`) ? { session } : api(path, ...args);
  await runtime.openCodex(sid);
  assert.deepEqual(opened, [`codex://threads/${localId}`]);
  session = { provider: "claude", localSessionId: localId };
  await assert.rejects(runtime.openCodex(sid), /연결을 확인/);
  session = { provider: "codex", localSessionId: "different-thread" };
  await assert.rejects(runtime.openCodex(sid), /연결을 확인/);
  owner.settings.localSessions[sid].localId = "bad/path?prompt=injected";
  session.localSessionId = "bad/path?prompt=injected";
  await assert.rejects(runtime.openCodex(sid));
  setUser({ id: "other-developer", accountType: "team" });
  await assert.rejects(runtime.openCodex(sid), /이 컴퓨터에서 연결/);
  assert.equal(opened.length, 1);
});

test("failed sync cannot pass an unverified saved project ID into a run", async (t) => {
  const { runtime, cwd } = await fixture(t);
  const owner = await runtime.owner();
  owner.settings.enabled.codex = true;
  owner.settings.folders[pid] = cwd;
  owner.settings.codexProjects = { [pid]: { projectId: "foreign-project" } };
  runtime.syncProjects = async () => ({ synced: 0, error: "ownership mismatch" });
  runtime.provider = async () => ({ status: async () => ({ connected: true }) });
  let prepared;
  runtime.execute = async run => { prepared = run; };
  await runtime.prepareRun(pid, sid, "research");
  assert.equal(prepared.codexProjectId, undefined);
});
test("repository access IPC checks server project membership and registered URL before Git", async (t) => {
  const { runtime, calls } = await fixture(t);
  await assert.rejects(runtime.checkRepositoryAccess("abcdef99-1234-4321-abcd-123456789012", "https://github.com/example/project"), /프로젝트 접근/);
  await assert.rejects(runtime.checkRepositoryAccess(pid, "https://github.com/other/project"), /등록된/);
  assert.ok(calls.some(call => call.path === "/api/workspace"));
});

test("folder permission failure is structured and preserves existing binding; cancel performs no access check", async (t) => {
  const { runtime, cwd } = await fixture(t);
  await runtime.folder(pid);
  const owner = await runtime.owner();
  const saved = owner.settings.folders[pid];
  let checks = 0;
  runtime.gitAccessRun = async () => { checks++; throw { stderr: "requested URL returned error: 403 secret-token" }; };
  const result = await runtime.folder(pid);
  assert.equal(result.ok, false); assert.equal(result.code, "permission");
  assert.equal(result.repositoryUrl, "https://github.com/example/project");
  assert.doesNotMatch(JSON.stringify(result), /secret-token/);
  assert.equal(owner.settings.folders[pid], saved);
  runtime.chooseFolder = async () => null;
  assert.equal(await runtime.folder(pid), null); assert.equal(checks, 1);
  assert.equal(owner.settings.folders[pid], await realpath(cwd));
});

test("folder bindings survive a new runtime instance without leaking between accounts or servers", async (t) => {
  const { runtime, cwd, setUser } = await fixture(t);
  await runtime.folder(pid);
  const secondFolder = join(runtime.directory, "second-account");
  await mkdir(secondFolder);
  await repository(secondFolder);
  setUser({ id: "dev2", accountType: "team" });
  runtime.chooseFolder = async () => secondFolder;
  await runtime.folder(pid);
  const restarted = new DesktopRuntime({ directory: runtime.directory, api: runtime.api });
  restarted.origin = runtime.origin;
  await restarted.load();
  assert.equal((await restarted.state()).folders[pid], await realpath(secondFolder));
  setUser({ id: "dev1", accountType: "team" });
  assert.equal((await restarted.state()).folders[pid], await realpath(cwd));
  restarted.origin = "https://different-server.example.test";
  assert.deepEqual((await restarted.state()).folders, {});
  restarted.origin = runtime.origin;
  assert.equal((await restarted.state()).folders[pid], await realpath(cwd));
});

test("clone saves the selected directory; cancel and authentication failure preserve it", async (t) => {
  const { runtime, cwd } = await fixture(t);
  await runtime.folder(pid);
  const destination = join(runtime.directory, "clone");
  await mkdir(destination);
  runtime.chooseFolder = async () => destination;
  runtime.gitAccessRun = async (_command, args, options) => {
    if (args[0] === "clone") await repository(options.cwd);
    return { stdout: "" };
  };
  const result = await runtime.cloneProject(pid, "https://github.com/example/project");
  assert.equal(result.path, await realpath(destination));
  await runtime.load();
  assert.equal((await runtime.state()).folders[pid], await realpath(destination));
  runtime.chooseFolder = async () => null;
  assert.equal(await runtime.cloneProject(pid, "https://github.com/example/project"), null);
  const empty = join(runtime.directory, "failed-clone");
  await mkdir(empty);
  runtime.chooseFolder = async () => empty;
  runtime.gitAccessRun = async () => { throw { stderr: "Authentication failed" }; };
  assert.equal((await runtime.cloneProject(pid, "https://github.com/example/project")).code, "authentication");
  assert.equal((await runtime.state()).folders[pid], await realpath(destination));
});

test("project connection list includes saved folders and worktrees without leaking across owners", async (t) => {
  const {runtime,cwd,setUser}=await fixture(t);
  await runtime.folder(pid);
  const owner=await runtime.owner();
  owner.settings.developmentFolders={[pid]:[cwd,cwd+'/other']};
  owner.settings.taskWorkspaces={[`${pid}:${sid}`]:{path:cwd+'/worktree'}};
  assert.deepEqual((await runtime.state()).projectFolders[pid],[cwd,cwd+'/other',cwd+'/worktree']);
  setUser({id:'dev2',accountType:'team'});
  assert.deepEqual((await runtime.state()).projectFolders,{});
  runtime.origin='https://other.example.test';
  assert.deepEqual((await runtime.state()).projectFolders,{});
});
