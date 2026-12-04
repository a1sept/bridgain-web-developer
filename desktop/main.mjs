import { app, BrowserWindow, ipcMain, dialog, shell, Menu } from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { DesktopRuntime } from "./runtime.mjs";
import { serverOrigin, providerName, authUrl } from "./security.mjs";
import { GithubAuth } from "./github-auth.mjs";
import electronUpdater from "electron-updater";
import { DesktopUpdates } from "./updates.mjs";
// Complete ESM evaluation before waiting for Electron to emit ready.
const FIXED_SERVER = "https://bridgain-dev-tool.nxithub.com";
async function main() {
  // Keep the original source-run profile when productName changes in the installer.
  if (app.isPackaged && !app.commandLine.hasSwitch("user-data-dir")) {
    app.setPath("userData", join(app.getPath("appData"), "@bridgain/desktop"));
  }
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    process.exit(0);
  }
  let window,
    runtime,
    origin = "";
  app.on("second-instance", () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
  });
  const root = join(app.getPath("userData"), "bridgain");
  const landing = join(import.meta.dirname, app.isPackaged ? "connection-error.html" : "welcome.html");
  async function api(path, body, method = "POST") {
    const requestOrigin = origin;
    if (!requestOrigin || !path.startsWith("/api/") || path.includes(".."))
      throw Error("서버 연결을 확인해주세요.");
    const headers = { "X-Bridgain-App": "developer" };
    if (body !== undefined) {
      const response = await window.webContents.session.fetch(
        requestOrigin + "/api/auth/csrf",
        { credentials: "include", redirect: "error" },
      );
      if (!response.ok) throw Error("다시 로그인해주세요.");
      const csrf = await response.json();
      headers["Content-Type"] = "application/json";
      headers["X-CSRF-Token"] = csrf.csrfToken;
      headers.Origin = requestOrigin;
    }
    const response = await window.webContents.session.fetch(requestOrigin + path, {
      method: body === undefined ? "GET" : method,
      credentials: "include",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    let value;
    try {
      value = await response.json();
    } catch {
      throw Error("서버 응답을 확인해주세요.");
    }
    if (!response.ok) throw Error(value.message || "서버 요청에 실패했습니다.");
    return value;
  }
  function validateSender(event, landingAllowed = false) {
    if (
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame
    )
      throw Error("허용되지 않은 화면입니다.");
    const url = event.senderFrame.url;
    if (landingAllowed && url === pathToFileURL(landing).href) return;
    if (!origin || new URL(url).origin !== origin)
      throw Error("서버 연결 화면에서 사용해주세요.");
  }
  function handle(name, fn, landingAllowed = false) {
    ipcMain.handle("bridgain:" + name, async (event, ...args) => {
      try {
        validateSender(event, landingAllowed);
        return { ok: true, value: await fn(...args) };
      } catch (e) {
        return { ok: false, error: e.message || "요청에 실패했습니다." };
      }
    });
  }
  async function connectServer(url) {
    const next = serverOrigin(app.isPackaged ? FIXED_SERVER : url);
    await githubAuth.cancel();
    runtime.release();
    origin = next;
    runtime.origin = next;
    await mkdir(root, { recursive: true, mode: 0o700 });
    await writeFile(join(root, "server.json"), JSON.stringify({ origin }), {
      mode: 0o600,
    });
    try {
      await window.loadURL(origin);
    } catch (error) {
      if (app.isPackaged) await window.loadFile(landing);
      throw error;
    }
  }
  await app.whenReady();
  window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 900,
    minHeight: 600,
    title: "Bridgain",
    webPreferences: {
      preload: join(import.meta.dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: "persist:bridgain",
    },
  });
  app.on("activate", () => {
    if (!window.isDestroyed()) {
      window.show();
      window.focus();
    }
  });
  const packageInfo = JSON.parse(await readFile(join(app.getAppPath(), "package.json"), "utf8"));
  const updates = new DesktopUpdates({
    manualInstall: packageInfo.desktopUpdateMode !== "automatic",
    openDownload: version => {
      const repo = packageInfo.desktopReleaseRepository;
      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo || "")) throw Error("업데이트 배포 주소가 없습니다.");
      return shell.openExternal(`https://github.com/${repo}/releases/tag/v${encodeURIComponent(version)}`);
    },
    updater: electronUpdater.autoUpdater,
    version: app.getVersion(), packaged: app.isPackaged,
    confirm: async (title, message, action) => {
      const { response } = await dialog.showMessageBox(window, {
        type: "question", title, message, buttons: ["나중에", action], defaultId: 0, cancelId: 0,
      });
      return response === 1;
    },
    reload: () => window.webContents.reloadIgnoringCache(),
    emit: state => { if (!window.isDestroyed()) window.webContents.send("bridgain:update", state); },
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "Bridgain",
        submenu: [
          {
            label: app.isPackaged ? "서버 다시 연결" : "서버 연결 변경",
            click: async () => {
              if (app.isPackaged) {
                await connectServer(FIXED_SERVER).catch(() => {});
                return;
              }
              await githubAuth.cancel();
              runtime.release();
              origin = "";
              void window.loadFile(landing);
            },
          },
          { label: "업데이트 확인 / 화면 새로고침", click: () => { void updates.run(); } },
          { role: "quit" },
        ],
      },
      { role: "editMenu" },
      { role: "viewMenu" },
    ]),
  );
  runtime = new DesktopRuntime({
    directory: root,
    api,
    chooseFolder: async () => {
      const result = await dialog.showOpenDialog(window, {
        title: "로컬 작업 디렉토리 선택",
        properties: ["openDirectory", "createDirectory"],
      });
      return result.canceled ? null : result.filePaths[0];
    },
    chooseSshKey: async () => {
      const result=await dialog.showOpenDialog(window,{title:'SSH 개인 키 선택',properties:['openFile']});
      return result.canceled?null:result.filePaths[0];
    },
    confirmSshHost: async ({host,port,fingerprint,previous}) => {
      const {response}=await dialog.showMessageBox(window,{
        type:previous?'warning':'question',title:'SSH 서버 확인',
        message:previous?'서버의 호스트 키가 변경되었습니다.':'처음 연결하는 SSH 서버입니다.',
        detail:`${host}:${port}\n새 키: ${fingerprint}${previous?'\n이전 키: '+previous:''}\n서버 관리자가 제공한 지문과 일치하는지 확인해주세요.`,
        buttons:['취소','이 서버 신뢰'],defaultId:0,cancelId:0,noLink:true,
      });return response===1;
    },
    trashItem: (path) => shell.trashItem(path),
    openPath: (path) => shell.openPath(path),
    openEditor: (path) => shell.openExternal(`vscode://file${pathToFileURL(path).pathname}`),
    openCodex: (url) => shell.openExternal(url),
    openAuth: (url, provider = "claude") =>
      shell.openExternal(authUrl(url, provider)),
    emit: (event) => {
      if (!window.isDestroyed()) window.webContents.send("bridgain:event", event);
    },
  });
  await runtime.load();
  const githubAuth = new GithubAuth({
    api,
    apiFactory: () => {
      const startedOrigin = origin;
      return async (path, body) => {
        if (origin !== startedOrigin) throw Error("서버가 변경되어 GitHub 연결을 취소했습니다.");
        return api(path, body);
      };
    },
    openBrowser: url => shell.openExternal(url),
    confirmAccount: async account => {
      if (!account || typeof account.login !== "string") throw Error("GitHub 계정을 확인하지 못했습니다.");
      const { response } = await dialog.showMessageBox(window, {
        type: "question", title: "GitHub 계정 연결", message: `${account.login} 계정을 연결할까요?`,
        detail: "현재 Bridgain 계정에서 이 GitHub 계정을 사용합니다.",
        buttons: ["이 계정으로 연결", "다른 계정으로 인증", "취소"], defaultId: 0, cancelId: 2,
      });
      return response === 1 ? "switch" : response === 0;
    },
  });
  handle("connect-server", connectServer, true);
  handle("update-state", () => updates.snapshot(), true);
  handle("update-app", () => updates.run(), true);
  handle("connect-github", async () => {
    const result = await githubAuth.connect();
    // Keep installation in the browser when needed; otherwise return the user
    // to the desktop that is about to refresh its repository list.
    if (result?.connected && !result.installUrl && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
  });
  handle("cancel-github", () => githubAuth.cancel());
  handle("task-workspace", (pid, id, action, options) => runtime.taskWorkspace(pid, id, action, options));
  handle("terminal", (pid, action, options) => runtime.terminal(pid, action, options));
  handle("remote-workspace", (pid, action, options) => runtime.remoteWorkspace(pid, action, options));
  handle("development-space", (pid, action, options) => runtime.developmentSpace(pid, action, options));
  handle("task-git", (pid, id, action, options) => runtime.taskGit(pid, id, action, options));
  handle("check-repository-access", (pid, url) => runtime.checkRepositoryAccess(pid, url));
  handle("clone-project", (pid, url) => runtime.cloneProject(pid, url));
  handle("repository-state", (pid) => runtime.repositoryState(pid));
  handle("state", () => runtime.state());
  handle("sync-projects", () => runtime.syncProjects());
  handle("open-codex", (id) => runtime.openCodex(id));
  handle("connect", (p) => runtime.connect(providerName(p)));
  handle("disconnect", (p) => runtime.disconnect(providerName(p)));
  handle("folder", (pid) => runtime.folder(pid));
  handle("clear-folder", (pid) => runtime.clearFolder(pid));
  handle("run", (pid, id, message) => runtime.run(pid, id, message));
  handle("stop", (id) => runtime.stop(id));
  handle("release", async () => { await githubAuth.cancel(); return runtime.release(); });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (origin && url === "about:blank") return { action: "allow", overrideBrowserWindowOptions: { width: 760, height: 820, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, partition: "persist:bridgain" } } };
    try {
      const parsed = new URL(url);
      if (
        ["https:", "http:"].includes(parsed.protocol) &&
        !parsed.username &&
        !parsed.password
      )
        void shell.openExternal(url);
    } catch {}
    return { action: "deny" };
  });
  window.webContents.on("did-create-window", child => {
    // OAuth stays in the authenticated Electron session; child IPC is rejected by validateSender.
    const allowed = url => {
      try { const u = new URL(url); return url === "about:blank" || (!u.username && !u.password && (u.origin === origin || u.origin === "https://github.com")); }
      catch { return false; }
    };
    child.webContents.on("will-navigate", (event, url) => { if (!allowed(url)) event.preventDefault(); });
    child.webContents.on("will-redirect", (event, url) => { if (!allowed(url)) event.preventDefault(); });
    child.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (origin && new URL(url).origin !== origin) event.preventDefault();
  });
  window.webContents.on("will-redirect", (event, url) => {
    if (origin && new URL(url).origin !== origin) event.preventDefault();
  });
  window.webContents.on("will-attach-webview", (event) => event.preventDefault());
  window.webContents.on(
    "did-start-navigation",
    (_, url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace && origin && new URL(url).origin !== origin)
        runtime.release();
    },
  );
  window.webContents.on("render-process-gone", () => runtime.release());
  app.on("before-quit", () => { void githubAuth.cancel(); runtime.release(); });
  app.on("window-all-closed", () => app.quit());
  const configured = app.isPackaged ? FIXED_SERVER : process.env.BRIDGAIN_DEVELOPER_URL;
  let saved;
  try {
    saved = JSON.parse(await readFile(join(root, "server.json"), "utf8")).origin;
  } catch {}
  if (configured || saved) {
    try {
      await connectServer(configured || saved);
    } catch {
      origin = "";
      await window.loadFile(landing);
    }
  } else await window.loadFile(landing);
  window.show();
  window.focus();
}
void main().catch((error) => {
  console.error("Bridgain desktop startup failed:", error);
  app.quit();
});
