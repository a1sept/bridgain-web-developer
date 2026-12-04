export type DevelopmentState = RepositoryState & { serverId?:string; serverName?:string; connectionId?:string; folders?:string[]; integration?: {kind:string;branch:string;conflicts:string[]}; files: GitState["files"]; head: string; upstream: string; ahead: number | null; behind: number | null; history: (GitState["history"][number] & {parents: string[]})[]; refs: {sha:string;name:string}[]; hasMore: boolean; fetchedAt: string | null; bindings: {taskId:string;branch:string}[] };
export type EditorFile = {path:string;content:string;revision:string};
export type DirectoryEntry = {name:string;path:string;directory:boolean;link:boolean};
export type RepositoryAccessFailureResult = { ok: false; code: "authentication" | "permission" | "not_found_or_no_access" | "network" | "git_missing" | "unknown"; message: string; repositoryUrl: string };
export type RepositoryAccessResult = { ok: true; code: "ok"; message: string; repositoryUrl: string } | RepositoryAccessFailureResult;
export type GitCommitDetail = { sha: string; files: { path: string; status: string; originalPath?: string; diff: string; limited?: boolean }[]; limited: boolean };
export type TaskWorkspace = { folder?: string; binding?: { path: string; branch: string; baseBranch: string; repositoryUrl: string } };
export type GitState = { files: { path: string; status: string; originalPath?: string }[]; head: string; remoteSha: string | null; ahead: number | null; behind: number | null; checkedAt: string; history: { sha: string; subject: string; author: string; date: string }[] };
export type RepositoryState = { path: string; repositoryUrl: string; branch: string; authorConfigured?: boolean };
export type AiProviderName = "codex" | "claude";
export type Connection = {
  connected: boolean;
  installed: boolean | null;
  account: string | null;
  plan?: string | null;
  error?: string;
};
export type CodexSync = { synced: number; error?: string };
export type DesktopState = {
  codexSync?: CodexSync;
  providers: Record<AiProviderName, Connection>;
  folders: Record<string, string>;
  projectFolders?: Record<string, string[]>;
  running: string[];
};
export type DesktopEvent = {
  type:
    | "started"
    | "messages"
    | "delta"
    | "completed"
    | "interrupted"
    | "error"
    | "tool"
    | "connections";
  sessionId?: string;
  text?: string;
  message?: string;
  name?: string;
};
export type DesktopUpdateState = {
  phase: "idle" | "checking" | "available" | "current" | "downloading" | "ready" | "error";
  version: string; availableVersion: string | null; percent: number; message: string;
};
export type DesktopBridge = {
  updateState?: () => Promise<DesktopUpdateState>;
  updateApp?: () => Promise<DesktopUpdateState>;
  onUpdate?: (listener: (state: DesktopUpdateState) => void) => () => void;
  terminal?: (pid: string, action: string, options: Record<string, unknown>) => Promise<any>;
  remoteWorkspace?: (pid: string, action: string, options?: Record<string, unknown>) => Promise<any>;
  developmentSpace?: (pid: string, action?: string, options?: Record<string, unknown>) => Promise<any>;
  connectGithub?: () => Promise<void>;
  cancelGithub?: () => Promise<void>;
  checkRepositoryAccess?: (pid: string, repositoryUrl: string) => Promise<RepositoryAccessResult>;
  cloneProject?: (pid: string, repositoryUrl: string) => Promise<RepositoryState | RepositoryAccessFailureResult | null>;
  repositoryState?: (pid: string) => Promise<RepositoryState | null>;
  taskGit?: (pid: string, id: string, action?: string, options?: Record<string, unknown>) => Promise<any>;
  taskWorkspace: (projectId: string, taskId: string, action?: "state" | "start" | "open",
    options?: { branch: string; baseBranch: string; existing: boolean; serverId?:string; connectionId?:string; expectedRoot?:string }) => Promise<TaskWorkspace>;
  connectServer: (url: string) => Promise<void>;
  state: () => Promise<DesktopState>;
  syncProjects?: () => Promise<CodexSync>;
  openCodex?: (sessionId: string) => Promise<void>;
  connect: (
    provider: AiProviderName,
  ) => Promise<{ verificationUrl?: string; userCode?: string }>;
  disconnect: (provider: AiProviderName) => Promise<void>;
  chooseFolder: (projectId: string) => Promise<string | RepositoryAccessFailureResult | null>;
  clearFolder: (projectId: string) => Promise<void>;
  run: (
    projectId: string,
    sessionId: string,
    message: string,
  ) => Promise<{ started: boolean }>;
  stop: (sessionId: string) => Promise<void>;
  release: () => Promise<void>;
  onEvent: (listener: (event: DesktopEvent) => void) => () => void;
};
declare global {
  interface Window {
    bridgainDesktop?: DesktopBridge;
  }
}
