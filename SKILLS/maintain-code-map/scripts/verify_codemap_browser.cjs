#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { pathToFileURL } = require("node:url");

const COMMAND_TIMEOUT_MS = 15_000;
const START_TIMEOUT_MS = 20_000;


function executableOnPath(name) {
  const extensions = process.platform === "win32"
    ? (process.env.PATHEXT || ".EXE;.CMD;.BAT").split(";")
    : [""];
  for (const directory of (process.env.PATH || "").split(path.delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const candidate = path.join(directory, `${name}${extension}`);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}


function resolveBrowserExecutable(override) {
  const configured = [
    override,
    process.env.CODEMAP_BROWSER_EXECUTABLE,
    process.env.CHROME_PATH,
    process.env.CHROME_BIN,
  ].filter(Boolean);
  for (const value of configured) {
    const resolved = fs.existsSync(value) ? path.resolve(value) : executableOnPath(value);
    if (resolved) return resolved;
    throw new Error(`browser executable does not exist: ${value}`);
  }

  const candidates = process.platform === "win32"
    ? [
        process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe"),
        process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Google/Chrome/Application/chrome.exe"),
        process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe"),
        process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Microsoft/Edge/Application/msedge.exe"),
        process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Microsoft/Edge/Application/msedge.exe"),
      ]
    : process.platform === "darwin"
      ? [
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
          "/Applications/Chromium.app/Contents/MacOS/Chromium",
        ]
      : [
          "/usr/bin/google-chrome",
          "/usr/bin/google-chrome-stable",
          "/usr/bin/chromium",
          "/usr/bin/chromium-browser",
          "/usr/bin/microsoft-edge",
          "/usr/bin/microsoft-edge-stable",
        ];
  const installed = candidates.filter(Boolean).find(candidate => fs.existsSync(candidate));
  if (installed) return installed;

  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"]) {
    const resolved = executableOnPath(name);
    if (resolved) return resolved;
  }
  throw new Error("Chrome, Edge, or Chromium was not found. Use --browser or CODEMAP_BROWSER_EXECUTABLE.");
}


class CdpPipe {
  constructor(browserExecutable) {
    this.browserExecutable = browserExecutable;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.buffer = "";
    this.stderr = "";
    this.profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "codemap-browser-"));
    this.process = null;
  }

  async start() {
    const args = [
      "--headless=new",
      "--remote-debugging-pipe",
      `--user-data-dir=${this.profileDir}`,
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-default-apps",
      "--disable-extensions",
      "--disable-sync",
      "--metrics-recording-only",
      "--mute-audio",
      "--no-default-browser-check",
      "--no-first-run",
      "about:blank",
    ];
    this.process = spawn(this.browserExecutable, args, {
      stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.input = this.process.stdio[3];
    this.output = this.process.stdio[4];
    this.output.setEncoding("utf8");
    this.output.on("data", chunk => this.onData(chunk));
    this.process.stderr.setEncoding("utf8");
    this.process.stderr.on("data", chunk => { this.stderr = `${this.stderr}${chunk}`.slice(-8_000); });
    this.process.on("error", (cause) => {
      const error = new Error(`browser failed to start: ${cause.message}`);
      for (const entry of this.pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(error);
      }
      this.pending.clear();
    });
    this.process.on("exit", (code, signal) => {
      const detail = this.stderr.trim();
      const error = new Error(`browser exited before CDP closed: code=${code} signal=${signal}${detail ? `\n${detail}` : ""}`);
      for (const entry of this.pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(error);
      }
      this.pending.clear();
    });
    await this.send("Browser.getVersion", {}, null, START_TIMEOUT_MS);
  }

  onData(chunk) {
    this.buffer += chunk;
    let boundary = this.buffer.indexOf("\0");
    while (boundary !== -1) {
      const raw = this.buffer.slice(0, boundary);
      this.buffer = this.buffer.slice(boundary + 1);
      if (raw) this.onMessage(JSON.parse(raw));
      boundary = this.buffer.indexOf("\0");
    }
  }

  onMessage(message) {
    if (message.id) {
      const entry = this.pending.get(message.id);
      if (!entry) return;
      this.pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message}`));
      else entry.resolve(message.result || {});
      return;
    }
    const key = `${message.sessionId || "browser"}:${message.method}`;
    for (const listener of this.listeners.get(key) || []) listener(message.params || {});
  }

  send(method, params = {}, sessionId = null, timeoutMs = COMMAND_TIMEOUT_MS) {
    if (!this.input?.writable) return Promise.reject(new Error("browser CDP pipe is not writable"));
    const id = this.nextId++;
    const message = { id, method, params };
    if (sessionId) message.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { method, resolve, reject, timer });
      this.input.write(`${JSON.stringify(message)}\0`);
    });
  }

  on(sessionId, method, listener) {
    const key = `${sessionId || "browser"}:${method}`;
    const entries = this.listeners.get(key) || [];
    entries.push(listener);
    this.listeners.set(key, entries);
    return () => this.listeners.set(key, entries.filter(entry => entry !== listener));
  }

  waitFor(sessionId, method, timeoutMs = COMMAND_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      let timer;
      const off = this.on(sessionId, method, (params) => {
        clearTimeout(timer);
        off();
        resolve(params);
      });
      timer = setTimeout(() => {
        off();
        reject(new Error(`${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    });
  }

  async newPage(viewport) {
    const { targetId } = await this.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true });
    const page = new CdpPage(this, targetId, sessionId);
    await page.initialize(viewport);
    return page;
  }

  async close() {
    if (!this.process) return;
    const waitForExit = (timeoutMs) => new Promise((resolve) => {
      if (!this.process.pid || this.process.exitCode !== null || this.process.signalCode !== null) return resolve(true);
      const timer = setTimeout(() => {
        this.process.removeListener("exit", onExit);
        resolve(false);
      }, timeoutMs);
      const onExit = () => {
        clearTimeout(timer);
        resolve(true);
      };
      this.process.once("exit", onExit);
    });
    if (this.process.pid && this.process.exitCode === null && this.process.signalCode === null) {
      try {
        await this.send("Browser.close", {}, null, 2_000);
      } catch {}
    }
    if (!(await waitForExit(2_000))) {
      this.process.kill();
      await waitForExit(2_000);
    }
    const profile = path.resolve(this.profileDir);
    if (path.dirname(profile) !== path.resolve(os.tmpdir()) || !path.basename(profile).startsWith("codemap-browser-")
        || (fs.existsSync(profile) && fs.lstatSync(profile).isSymbolicLink())) {
      throw new Error("refusing to remove an unexpected browser profile path");
    }
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}


class CdpPage {
  constructor(client, targetId, sessionId) {
    this.client = client;
    this.targetId = targetId;
    this.sessionId = sessionId;
    this.errors = [];
    this.network = [];
  }

  send(method, params = {}) {
    return this.client.send(method, params, this.sessionId);
  }

  async initialize(viewport) {
    this.client.on(this.sessionId, "Runtime.exceptionThrown", ({ exceptionDetails }) => {
      const message = exceptionDetails?.exception?.description || exceptionDetails?.text || "unknown exception";
      this.errors.push(`pageerror: ${message}`);
    });
    this.client.on(this.sessionId, "Runtime.consoleAPICalled", ({ type, args }) => {
      if (type !== "error") return;
      const message = (args || []).map(entry => entry.value ?? entry.description ?? entry.type).join(" ");
      this.errors.push(`console: ${message}`);
    });
    this.client.on(this.sessionId, "Network.requestWillBeSent", ({ request }) => {
      if (request?.url) this.network.push(request.url);
    });
    await Promise.all([
      this.send("Page.enable"),
      this.send("Runtime.enable"),
      this.send("Network.enable"),
    ]);
    await this.send("Network.emulateNetworkConditions", {
      offline: true,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
      connectionType: "none",
    });
    await this.send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  }

  async evaluateFunction(fn, ...args) {
    const expression = `(${fn.toString()})(...${JSON.stringify(args)})`;
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result?.value;
  }

  async goto(url) {
    const loaded = this.client.waitFor(this.sessionId, "Page.loadEventFired");
    const result = await this.send("Page.navigate", { url });
    if (result.errorText) throw new Error(`navigation failed: ${result.errorText}`);
    await loaded;
  }

  async waitForSelector(selector, timeoutMs = COMMAND_TIMEOUT_MS) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (await this.count(selector)) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error(`selector timed out after ${timeoutMs}ms: ${selector}`);
  }

  count(selector) {
    return this.evaluateFunction(value => document.querySelectorAll(value).length, selector);
  }

  click(selector, index = 0) {
    return this.evaluateFunction((value, position) => {
      const element = document.querySelectorAll(value)[position];
      if (!element) throw new Error(`element not found: ${value}`);
      if (typeof element.click === "function") element.click();
      else element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
    }, selector, index);
  }

  async close() {
    try {
      await this.client.send("Target.closeTarget", { targetId: this.targetId });
    } catch (error) {
      if (this.client.process?.exitCode === 0) return;
      throw error;
    }
  }
}


function parseArgs(argv) {
  const args = { browserExecutable: null, screenshotDir: null, files: [] };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--screenshot-dir") {
      if (!argv[index + 1]) throw new Error("--screenshot-dir requires a path");
      args.screenshotDir = path.resolve(argv[++index]);
    } else if (argv[index] === "--browser") {
      if (!argv[index + 1]) throw new Error("--browser requires an executable path or command");
      args.browserExecutable = argv[index + 1];
      index += 1;
    } else if (argv[index].startsWith("--")) {
      throw new Error(`unknown option: ${argv[index]}`);
    } else {
      args.files.push(path.resolve(argv[index]));
    }
  }
  if (!args.files.length) args.files.push(path.resolve("docs/codemap/codemap.html"));
  return args;
}


async function verifyFile(browser, file, screenshotDir, fileIndex) {
  const page = await browser.newPage({ width: 1280, height: 800 });
  const selector = ".node[data-node-id]";
  const settle = () => page.evaluateFunction(() => new Promise(resolve => setTimeout(resolve, 420)));
  const checks = {};
  const screenshots = [];
  const capture = async suffix => {
    if (!screenshotDir) return;
    fs.mkdirSync(screenshotDir, { recursive: true });
    const output = path.join(screenshotDir, `${fileIndex + 1}-${path.basename(path.dirname(file))}-${suffix}.png`);
    const screenshot = await page.send("Page.captureScreenshot", { format: "png", fromSurface: true });
    fs.writeFileSync(output, Buffer.from(screenshot.data, "base64"));
    screenshots.push(output);
  };
  try {
    await page.goto(pathToFileURL(file).href);
    await page.waitForSelector(selector);
    await settle();
    const initial = await page.evaluateFunction(() => ({
      nodes: document.querySelectorAll(".node[data-node-id]").length,
      total: JSON.parse(document.getElementById("codemap-data").textContent).nodes.length,
      resources: performance.getEntriesByType("resource").map(entry => entry.name).filter(name => !name.startsWith("file:")),
    }));
    checks.boundedView = initial.nodes > 0 && initial.nodes <= 20;
    await capture("overview");
    await page.click(selector);
    await settle();
    checks.clickSelects = await page.evaluateFunction(() => document.querySelectorAll('.node[aria-pressed="true"]').length === 1 && (document.getElementById("details").textContent.includes("Source evidence") || document.getElementById("details").textContent.includes("Open group")));
    checks.hoverPreservesGeometry = await page.evaluateFunction(() => {
      const node = document.querySelector(".node[data-node-id]"), parent = node.parentElement;
      const before = [...document.querySelectorAll(".node[data-node-id]")].map(n => n.getAttribute("transform"));
      node.dispatchEvent(new PointerEvent("pointerenter"));
      node.dispatchEvent(new PointerEvent("pointerleave"));
      return node.parentElement === parent && JSON.stringify(before) === JSON.stringify([...document.querySelectorAll(".node[data-node-id]")].map(n => n.getAttribute("transform")));
    });
    await capture("selected");
    if (await page.count(".edge-hit")) {
      await page.click(".edge-hit");
      checks.edgeEvidence = await page.evaluateFunction(() => document.getElementById("details").textContent.includes("Why this connection exists"));
    }
    await page.click("#groups-view");
    await settle();
    if (await page.count(".node[data-group]")) {
      await capture("groups");
      const group = await page.evaluateFunction(() => {
        const node = document.querySelector(".node[data-group]"), box = node.getBoundingClientRect();
        return { id: node.dataset.group, x: box.x + box.width / 2, y: box.y + box.height / 2, camera: document.getElementById("viewport").getAttribute("transform") };
      });
      for (const clickCount of [1, 2]) {
        await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: group.x, y: group.y, button: "left", clickCount });
        await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: group.x, y: group.y, button: "left", clickCount });
      }
      checks.sceneEntry = await page.evaluateFunction(() => {
        const outgoing = document.querySelector('[data-scene="outgoing"]');
        const incoming = document.getElementById("viewport").parentElement;
        const exit = outgoing?.getAnimations()[0], enter = incoming.getAnimations()[0];
        if (!exit || !enter) return false;
        for (const animation of [exit, enter]) { animation.pause(); animation.currentTime = 80; }
        return exit.effect.getKeyframes().at(-1).transform === "scale(1.16)" && enter.effect.getKeyframes()[0].transform === "scale(0.86)"
          && Number(getComputedStyle(outgoing).opacity) > 0 && Number(getComputedStyle(incoming).opacity) < 1;
      });
      await capture("level-transition");
      await page.evaluateFunction(() => document.getAnimations().filter(animation => animation.playState === "paused").forEach(animation => animation.play()));
      await settle();
      checks.nativeDoubleClickOpensGroup = await page.evaluateFunction(id => document.querySelector("#breadcrumbs button:last-child").textContent === id.split("/").at(-1), group.id);
      await page.click("#zoom-in");
      await settle();
      const destination = await page.evaluateFunction(() => ({ camera: document.getElementById("viewport").getAttribute("transform"), path: document.getElementById("breadcrumbs").textContent }));
      await page.click("#back-view");
      checks.sceneExit = await page.evaluateFunction(async () => {
        for (let attempt = 0; attempt < 20 && !document.querySelector('[data-scene="outgoing"]'); attempt++) await new Promise(requestAnimationFrame);
        const exit = document.querySelector('[data-scene="outgoing"]')?.getAnimations()[0];
        const enter = document.getElementById("viewport").parentElement.getAnimations()[0];
        return exit?.effect.getKeyframes().at(-1).transform === "scale(0.86)" && enter?.effect.getKeyframes()[0].transform === "scale(1.16)";
      });
      await settle();
      checks.backRestoresCamera = await page.evaluateFunction(before => document.getElementById("viewport").getAttribute("transform") === before && document.querySelectorAll(".node[data-group]").length > 0, group.camera);
      await page.click("#forward-view");
      await settle();
      checks.forwardRestoresCamera = await page.evaluateFunction(saved => document.getElementById("viewport").getAttribute("transform") === saved.camera && document.getElementById("breadcrumbs").textContent === saved.path, destination);
      await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowLeft", code: "ArrowLeft", modifiers: 1, windowsVirtualKeyCode: 37 });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowLeft", code: "ArrowLeft", modifiers: 1, windowsVirtualKeyCode: 37 });
      await settle();
      checks.historyShortcut = await page.evaluateFunction(() => !document.getElementById("forward-view").disabled);
      const browserHistory = await page.send("Page.getNavigationHistory");
      await page.send("Page.navigateToHistoryEntry", { entryId: browserHistory.entries[browserHistory.currentIndex + 1].id });
      await settle();
      checks.browserForwardRestoresView = await page.evaluateFunction(saved => document.getElementById("viewport").getAttribute("transform") === saved.camera && document.getElementById("breadcrumbs").textContent === saved.path, destination);
      await page.send("Page.navigateToHistoryEntry", { entryId: browserHistory.entries[browserHistory.currentIndex].id });
      await settle();
      checks.browserBackRestoresView = await page.evaluateFunction(before => document.getElementById("viewport").getAttribute("transform") === before && document.querySelectorAll(".node[data-group]").length > 0, group.camera);
      for (const button of ["forward", "back"]) {
        await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 640, y: 110, button, clickCount: 1 });
        await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 640, y: 110, button, clickCount: 1 });
        await settle();
        checks[`mouse${button}RestoresView`] = await page.evaluateFunction((saved, direction, before) => direction === "forward"
          ? document.getElementById("viewport").getAttribute("transform") === saved.camera && document.getElementById("breadcrumbs").textContent === saved.path
          : document.getElementById("viewport").getAttribute("transform") === before && document.querySelectorAll(".node[data-group]").length > 0, destination, button, group.camera);
      }
      await page.click("#all-modules");
      checks.newRouteClearsForward = await page.evaluateFunction(() => document.getElementById("forward-view").disabled);
    }
    await page.click("#coverage-view");
    checks.coverage = await page.evaluateFunction(() => document.getElementById("details").textContent.includes("Analysis coverage"));
    await page.click("#changes-view");
    checks.changes = await page.evaluateFunction(() => document.getElementById("details").textContent.includes("Architecture changes"));
    checks.changeEvidence = await page.evaluateFunction(() => {
      const model = JSON.parse(document.getElementById("codemap-data").textContent);
      const additions = model.changes?.added_nodes.slice(0, 30) || [];
      const location = additions.map(item => model.nodes.find(node => node.id === item.id)?.evidence?.locations?.[0]).find(Boolean);
      return !location || document.getElementById("details").textContent.includes(location.symbol);
    });
    await page.click("#all-modules");
    checks.allClearsChangeFilter = await page.evaluateFunction(() => document.getElementById("changes-view").getAttribute("aria-pressed") === "false");
    await settle();
    if (initial.total > 20) {
      await capture("paged");
      const before = await page.evaluateFunction(() => [...document.querySelectorAll(".node[data-node-id]")].map(n => n.dataset.nodeId));
      await page.click("#page-next");
      const after = await page.evaluateFunction(() => [...document.querySelectorAll(".node[data-node-id]")].map(n => n.dataset.nodeId));
      checks.pagination = before.length === 20 && after.length > 0 && after.length <= 20 && !after.some(id => before.includes(id));
      await page.click("#breadcrumbs button");
      const group = await page.count(".node[data-group]");
      if (group) {
        await page.evaluateFunction(() => { const node = document.querySelector(".node[data-group]"); node.focus(); });
        await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        checks.hierarchyKeyboard = await page.evaluateFunction(() => document.getElementById("breadcrumbs").querySelectorAll("button").length > 1 && document.activeElement.matches(".node[data-node-id]"));
      }
    }
    await page.evaluateFunction(() => { const search = document.getElementById("search"); search.value = "__no_such_module__"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle();
    checks.emptySearch = await page.evaluateFunction(() => document.querySelectorAll(".node[data-node-id]").length === 0 && !document.getElementById("empty-view").hidden);
    await page.click("#all-modules");
    if (await page.count(".flow-button")) {
      await page.click("#toggle-left");
      await page.click(".flow-button");
      checks.flowProjection = await page.evaluateFunction(() => {
        const flow = JSON.parse(document.getElementById("codemap-data").textContent).flows[0];
        const ids = [...document.querySelectorAll(".node[data-node-id]")].map(n => n.dataset.nodeId);
        return [...new Set(flow.steps)].every(id => ids.includes(id)) && ids.length === new Set(flow.steps).size;
      });
      await page.click(selector);
      checks.flowSelectionKeepsContext = await page.evaluateFunction(() => document.querySelectorAll(".flow-button.active").length === 1);
      await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      checks.escapeRestoresView = await page.evaluateFunction(() => document.querySelectorAll(".flow-button.active").length === 0 && !document.getElementById("breadcrumbs").textContent.includes("Call path"));
      await page.click("#toggle-left");
    }
    const wanted = await page.evaluateFunction(() => JSON.parse(document.getElementById("codemap-data").textContent).nodes.at(-1).id);
    await page.evaluateFunction(value => { const search = document.getElementById("search"); search.value = value; search.dispatchEvent(new Event("input", { bubbles: true })); }, wanted);
    await settle();
    checks.globalSearch = await page.evaluateFunction(value => [...document.querySelectorAll(".node[data-node-id]")].some(n => n.dataset.nodeId === value), wanted);
    const symbol = await page.evaluateFunction(() => {
      const model = JSON.parse(document.getElementById("codemap-data").textContent);
      return model.nodes.flatMap(node => (node.symbols || [])
        .filter(name => !`${node.id} ${node.label || ""}`.toLowerCase().includes(name.toLowerCase()))
        .map(query => ({ id: node.id, query })))[0];
    });
    if (symbol) {
      await page.evaluateFunction(value => { const search = document.getElementById("search"); search.value = value; search.dispatchEvent(new Event("input", { bubbles: true })); }, symbol.query);
      await settle();
      checks.symbolSearch = await page.evaluateFunction(id => [...document.querySelectorAll(".node[data-node-id]")]
        .some(node => node.dataset.nodeId === id && node.classList.contains("match") && !node.classList.contains("dim")), symbol.id);
      await capture("symbol-search");
    }
    await page.click("#all-modules");
    await settle();
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 1260, y: 450, button: "left", clickCount: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 1260, y: 450, button: "left", clickCount: 1 });
    const animation = await page.evaluateFunction(async () => {
      const viewport = document.getElementById("viewport");
      const initial = viewport.getAttribute("transform");
      document.getElementById("zoom-in").click(); document.getElementById("zoom-in").click(); document.getElementById("zoom-in").click();
      await new Promise(resolve => setTimeout(resolve, 90));
      const during = viewport.getAttribute("transform");
      await new Promise(resolve => setTimeout(resolve, 350));
      return { initial, during, final: viewport.getAttribute("transform") };
    });
    checks.retargetedZoom = animation.initial !== animation.during && animation.during !== animation.final && !animation.final.includes("NaN");
    const panPoint = await page.evaluateFunction(() => {
      for (let y = 140; y < 700; y += 40) for (let x = 40; x < 1200; x += 40) {
        if ([[0,0],[-20,0],[20,0],[0,-20],[0,20]].every(([dx,dy]) => document.elementFromPoint(x+dx,y+dy)?.matches("#map-svg, .map-bg"))) return {x,y};
      }
      throw new Error("no clear canvas area found for pan interaction");
    });
    await page.click("#zoom-out");
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...panPoint, button: "left", clickCount: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: panPoint.x + 30, y: panPoint.y + 20, button: "left", buttons: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: panPoint.x + 30, y: panPoint.y + 20, button: "left", clickCount: 1 });
    checks.panCancelsCamera = await page.evaluateFunction(async () => {
      const viewport = document.getElementById("viewport"), immediate = viewport.getAttribute("transform");
      await new Promise(resolve => setTimeout(resolve, 330));
      return immediate === viewport.getAttribute("transform");
    });
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    checks.keyboardCamera = await page.evaluateFunction(async () => {
      document.getElementById("zoom-out").click();
      const viewport = document.getElementById("viewport"), immediate = viewport.getAttribute("transform");
      await new Promise(resolve => setTimeout(resolve, 80));
      return immediate === viewport.getAttribute("transform") && document.getElementById("details").inert;
    });
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 1240, y: 440, button: "left", clickCount: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 1240, y: 440, button: "left", clickCount: 1 });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    const reduced = await page.evaluateFunction(async () => {
      document.getElementById("zoom-out").click();
      const viewport = document.getElementById("viewport"), immediate = viewport.getAttribute("transform");
      await new Promise(resolve => setTimeout(resolve, 80));
      return { immediate, final: viewport.getAttribute("transform"), media: matchMedia("(prefers-reduced-motion: reduce)").matches, running: document.getAnimations().filter(animation => animation.playState === "running").map(animation => ({ target: animation.effect?.target?.outerHTML?.slice(0, 180), frames: animation.effect?.getKeyframes() })) };
    });
    checks.reducedMotion = reduced.media && reduced.immediate === reduced.final && reduced.running.length === 0;
    await page.click("#groups-view");
    checks.reducedSceneMotion = await page.evaluateFunction(() => !document.querySelector('[data-scene="outgoing"]') && document.getElementById("viewport").parentElement.getAnimations().length === 0);
    await page.send("Emulation.setEmulatedMedia", { features: [] });
    await page.click("#all-modules");
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 1260, y: 450, button: "left", clickCount: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 1260, y: 450, button: "left", clickCount: 1 });
    checks.sceneInterrupted = await page.evaluateFunction(() => !document.querySelector('[data-scene="outgoing"]') && document.getElementById("viewport").parentElement.getAnimations().length === 0);
    await page.click("#fit");
    await settle();
    const externalNetwork = page.network.filter(url => !/^(file:|about:|data:)/.test(url));
    checks.selfContained = initial.resources.length === 0 && externalNetwork.length === 0;
    checks.errors = page.errors.length === 0;
    return { file, nodes: initial.nodes, totalNodes: initial.total, checks, animation, reduced, screenshots, errors: page.errors, network: externalNetwork, ok: Object.values(checks).every(Boolean) };
  } finally { await page.close(); }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const browserExecutable = resolveBrowserExecutable(args.browserExecutable);
  const browser = new CdpPipe(browserExecutable);
  try {
    await browser.start();
    const results = [];
    for (const [index, file] of args.files.entries()) results.push(await verifyFile(browser, file, args.screenshotDir, index));
    const output = { browser: browserExecutable, transport: "cdp-pipe", ok: results.every(result => result.ok), results };
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
    process.exitCode = output.ok ? 0 : 1;
  } finally {
    await browser.close();
  }
}


if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  resolveBrowserExecutable,
  CdpPipe,
};
