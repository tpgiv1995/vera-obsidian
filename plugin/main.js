"use strict";

const obsidian = require("obsidian");

// ============================================
// Constants
// ============================================

const VIEW_TYPE = "vera-mobile-chat";
const LIVE_CHUNK_MS = 30 * 1000;
const MODELS = ["opus", "sonnet", "haiku"];

const MODES = [
  { value: "none", label: "None", icon: "circle-off", prompt: "" },
  {
    value: "lookup", label: "Quick Lookup", icon: "search",
    prompt: "MODE: QUICK LOOKUP. The user needs a specific fact or answer from the vault. Read the minimum files necessary to answer. Give a direct, concise answer - one or two sentences unless more is truly needed. Do not explore tangentially. Do not summarize entire pages. Find the fact, cite where you found it, done.",
    effortOverride: "low",
  },
  {
    value: "orient", label: "Orient", icon: "compass",
    prompt: "MODE: ORIENT. The user wants a deep briefing on a topic, project, or workstream. Read ALL related vault files - project pages, meeting notes, people pages, decisions, backlogs. Synthesize into: current state, recent activity, open items, key people, next steps, and any risks or blockers. Be thorough - this is a re-entry briefing.",
  },
  {
    value: "summarize", label: "Summarize", icon: "file-text",
    prompt: "MODE: SUMMARIZE. The user wants a structured executive summary. Organize your response into clear sections: Background, Current State, Key Decisions, Action Items (with owners and dates), Open Questions, and Risks. Pull from all relevant vault files. Output should be dense and scannable - use tables and bullets, not paragraphs.",
  },
  {
    value: "doctor", label: "Doctor", icon: "stethoscope",
    prompt: "MODE: DOCTOR (Data Integrity). Act as a data integrity agent for this vault. For the topic or scope the user specifies, scan for: contradictions between pages, stale information superseded by newer sources, missing cross-references, unlinked mentions of entities that have wiki pages, tasks with past due dates still open, orphaned pages, people mentioned but lacking person pages, missing frontmatter fields. Report findings as a prioritized list with specific file paths and line references. Suggest fixes but do NOT auto-apply them - wait for approval.",
  },
  {
    value: "reclassify", label: "Reclassify", icon: "arrow-right-left",
    placeholder: "people: jordan -> jordan zobel",
    prompt: "MODE: WIKI RECLASSIFICATION. Parse the user's input using the format: `category: old_value -> new_value`. Supported categories: people (merge person pages, update aliases in wiki/people/_aliases.md, update all wikilinks), projects (rename/merge in wiki/projects/, update backlog pages, update all wikilinks), concepts (rename/merge in wiki/concepts/, update all wikilinks), decisions (rename/merge in wiki/decisions/, update all wikilinks), meetings (reclassify in wiki/meetings/). After changes, report: what was renamed/merged, how many links were updated, and any references you could not automatically resolve.",
  },
  {
    value: "ingest", label: "Ingest", icon: "download",
    prompt: "MODE: INGEST. Process raw source files into wiki pages following the CLAUDE.md schema. The user will point you at a file or folder in raw/. For each file: read it, extract entities (people, projects, concepts, decisions), create or update the appropriate wiki pages, extract tasks in Obsidian Tasks format, add cross-references via wikilinks, update wiki/index.md, and log the operation in wiki/log.md. Resolve all person names through wiki/people/_aliases.md before writing. Flag uncertain items in wiki/inbox.md.",
  },
  {
    value: "live-meeting", label: "Live Meeting", icon: "radio",
    prompt: "MODE: LIVE MEETING. The user is currently in a meeting. The active note contains the live transcript or meeting notes being built in real-time. Every message the user sends is in the context of this meeting. Ground all responses in the active note content. When asked questions, reference what was discussed. Track action items, decisions, and open questions as they emerge. Be fast and concise - the user is multitasking. If asked to summarize, do so from the active note content, not general knowledge.",
  },
];
const EFFORTS = ["low", "med", "high"];

function getGreeting(name) {
  const hour = new Date().getHours();
  const n = name ? name.trim() : "";
  const greetings = hour >= 5 && hour < 12
    ? [n ? `\u2600\uFE0F Good morning, ${n}.` : "\u2600\uFE0F Good morning.", "Coffee and context."]
    : hour >= 12 && hour < 18
    ? [n ? `Good afternoon, ${n}.` : "Good afternoon.", "Where were we?"]
    : hour >= 18 && hour < 22
    ? [n ? `\uD83C\uDF19 Good evening, ${n}.` : "\uD83C\uDF19 Good evening.", n ? `Evening, ${n}.` : "Evening."]
    : ["\uD83C\uDF0C Late night session.", n ? `Still here, ${n}?` : "Still here?"];
  const quotes = [
    "\u201CHistory is a set of lies agreed upon.\u201D - Napoleon Bonaparte",
    "\u201COrder is the key to all problems.\u201D - Napoleon Bonaparte",
    "\u201CNever interrupt your enemy when he is making a mistake.\u201D - Napoleon Bonaparte",
    "\u201CA leader is a dealer in hope.\u201D - Napoleon Bonaparte",
    "\u201CVictory belongs to the most persevering.\u201D - Napoleon Bonaparte",
    "\u201CNothing is lost as long as courage remains.\u201D - Napoleon Bonaparte",
  ];
  const all = [
    ...greetings,
    "The vault remembers.",
    "Veritas - truth from context.",
    ...quotes,
  ];
  return all[Math.floor(Math.random() * all.length)];
}

const PLACEHOLDERS = [
  "Ask about a project, person, or decision...",
  "Where did I leave off on...",
  "What's the latest on...",
  "Catch me up on...",
  "What's open right now?",
];

const PRESETS = [
  { label: "Where did I leave off?", prompt: "What was I last working on? Current state and next steps." },
  { label: "What's open?", prompt: "What open questions, unresolved items, or pending decisions are tracked in the vault right now?" },
  { label: "Orient me", prompt: "Read the relevant vault files for what I have open and give me a re-entry briefing." },
  { label: "Summarize this note", prompt: "Summarize the active note - key points, decisions, and open items." },
];
const DEFAULT_SETTINGS = {
  relayUrl: "",
  relayApiKey: "",
  systemPrompt: "",
  whisperApiKey: "",
  userName: "Pat",
  includeActiveNote: true,
  defaultModel: "opus",
  defaultEffort: "med",
  defaultPermissionMode: "bypassPermissions",
};

// ============================================
// Audio Helpers
// ============================================

function isElectron() {
  try { return !!require("electron"); } catch(e) { return false; }
}

async function detectClaudeCode() {
  if (!isElectron()) return null;
  try {
    const { execSync } = require("child_process");
    const version = execSync("claude --version", { encoding: "utf-8", timeout: 5000 }).trim();
    return version;
  } catch (e) {
    return null;
  }
}

async function getSystemAudioStream() {
  if (!isElectron()) return null;
  try {
    const { desktopCapturer } = require("electron");
    const sources = await desktopCapturer.getSources({ types: ["screen"] });
    if (!sources.length) return null;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: "desktop", chromeMediaSourceId: sources[0].id } },
      video: { mandatory: { chromeMediaSource: "desktop", chromeMediaSourceId: sources[0].id } },
    });
    stream.getVideoTracks().forEach((t) => { t.stop(); stream.removeTrack(t); });
    return stream;
  } catch(e) { return null; }
}

async function getStreamForMode(mode) {
  let micStream;
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch(e) {
    new obsidian.Notice("Microphone access denied");
    return null;
  }

  if (mode === "voice") {
    return { stream: micStream, cleanup: () => micStream.getTracks().forEach((t) => t.stop()) };
  }

  // Meeting modes: try to mix mic + system audio
  const sysStream = await getSystemAudioStream();
  if (!sysStream) {
    return { stream: micStream, cleanup: () => micStream.getTracks().forEach((t) => t.stop()), micOnly: true };
  }

  const ctx = new AudioContext();
  const dest = ctx.createMediaStreamDestination();
  ctx.createMediaStreamSource(micStream).connect(dest);
  ctx.createMediaStreamSource(sysStream).connect(dest);

  return {
    stream: dest.stream,
    micOnly: false,
    cleanup: () => {
      micStream.getTracks().forEach((t) => t.stop());
      sysStream.getTracks().forEach((t) => t.stop());
      ctx.close();
    },
  };
}

function formatElapsed(ms) {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, "0")}`;
}

function formatDate(date) {
  const y = date.getFullYear();
  const m = (date.getMonth() + 1).toString().padStart(2, "0");
  const d = date.getDate().toString().padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// ============================================
// Plugin
// ============================================

class VeraMobilePlugin extends obsidian.Plugin {
  async onload() {
    await this.loadSettings();
    this.registerView(VIEW_TYPE, (leaf) => new VeraChatView(leaf, this));
    obsidian.addIcon("vera-lighthouse", `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="1" y1="7" x2="8.5" y2="7.5"/><line x1="23" y1="7" x2="15.5" y2="7.5"/><path d="M9.5,4 L12,1 L14.5,4"/><rect x="9.5" y="4" width="5" height="3.5" rx="0.5"/><path d="M9.5,7.5 L8.5,22 L15.5,22 L14.5,7.5"/><line x1="7" y1="22" x2="17" y2="22"/></svg>`);
    this.addRibbonIcon("vera-lighthouse", "Vera", () => this.activateView());
    const statusBarItem = this.addStatusBarItem();
    statusBarItem.addClass("vera-statusbar-btn");
    statusBarItem.setAttribute("aria-label", "Open Vera");
    statusBarItem.setAttribute("title", "Open Vera");
    statusBarItem.addEventListener("click", () => this.activateView());
    obsidian.setIcon(statusBarItem, "vera-lighthouse");
    this.addCommand({
      id: "open-vera-mobile",
      name: "Open Vera",
      callback: () => this.activateView(),
    });
    this.addCommand({
      id: "open-vera-tab",
      name: "Open Vera as full tab",
      callback: () => this.activateViewAsTab(),
    });
    this.addSettingTab(new VeraSettingTab(this.app, this));

    // Auto-create in right sidebar on startup
    this.app.workspace.onLayoutReady(() => {
      if (!this.app.workspace.getLeavesOfType(VIEW_TYPE).length) {
        this.activateView();
      }
    });
  }

  async activateView() {
    const { workspace } = this.app;
    if (obsidian.Platform.isMobile) {
      let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
      if (!leaf) {
        leaf = workspace.getLeaf(true);
        await leaf.setViewState({ type: VIEW_TYPE, active: true });
      }
      workspace.revealLeaf(leaf);
      return;
    }
    // Desktop — right sidebar
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      const rightLeaf = workspace.getRightLeaf(false);
      if (rightLeaf) {
        leaf = rightLeaf;
        await leaf.setViewState({ type: VIEW_TYPE, active: true });
      }
    }
    if (leaf) workspace.revealLeaf(leaf);
  }

  async loadSettings() {
    const data = await this.loadData() || {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
    this.chatHistory = data.chatHistory || [];
  }

  async saveSettings() {
    await this.saveData({ ...this.settings, chatHistory: this.chatHistory });
  }

  async saveChatHistory() {
    await this.saveData({ ...this.settings, chatHistory: this.chatHistory });
  }

  saveChat(id, title, messages) {
    const existing = this.chatHistory.findIndex((c) => c.id === id);
    const entry = { id, title, messages, updatedAt: Date.now() };
    if (existing >= 0) {
      this.chatHistory[existing] = entry;
    } else {
      this.chatHistory.unshift(entry);
    }
    // Keep last 50 chats
    if (this.chatHistory.length > 50) this.chatHistory.length = 50;
    this.saveChatHistory();
  }

  deleteChat(id) {
    this.chatHistory = this.chatHistory.filter((c) => c.id !== id);
    this.saveChatHistory();
  }
}

// ============================================
// File Picker Modal
// ============================================

class FileSuggestModal extends obsidian.FuzzySuggestModal {
  constructor(app, onChoose) {
    super(app);
    this.onChoose = onChoose;
    this.setPlaceholder("Search for a file to attach...");
  }

  getItems() {
    return this.app.vault.getMarkdownFiles();
  }

  getItemText(file) {
    return file.path;
  }

  onChooseItem(file) {
    this.onChoose(file);
  }
}

// ============================================
// Chat View
// ============================================

class VeraChatView extends obsidian.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.messages = [];
    this.isStreaming = false;
    this.abortController = null;
    this.currentModel = plugin.settings.defaultModel || "opus";
    this.currentEffort = plugin.settings.defaultEffort || "med";
    this.attachedFiles = []; // array of { path, name }
    this.currentChatId = null;
    this.showingHistory = false;
    this.useClaudeCode = false;
    this.claudeCodeProcess = null;
    this.claudeCodeSessionId = null;
    this.claudeCodeTokens = null;
    this.claudeCodeCost = 0;
    this.currentPermissionMode = plugin.settings.defaultPermissionMode || "bypassPermissions";
    this.currentMode = null;
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Vera"; }
  getIcon() { return "vera-lighthouse"; }

  async onOpen() {
    const container = this.containerEl.children[1];
    container.empty();
    container.addClass("vera-container");

    // Header
    const header = container.createDiv({ cls: "vera-header" });
    const titleGroup = header.createDiv({ cls: "vera-header-title-group" });
    const iconEl = titleGroup.createSpan({ cls: "vera-header-icon" });
    iconEl.innerHTML = `<img src="data:image/png;base64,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" width="18" height="18" style="object-fit:contain;display:block"/>`;
    titleGroup.createSpan({ cls: "vera-header-title", text: "Vera" });
    const headerActions = header.createDiv({ cls: "vera-header-actions" });

    const historyBtn = headerActions.createEl("button", { cls: "vera-icon-btn", attr: { "aria-label": "Chat history" } });
    obsidian.setIcon(historyBtn, "clock");
    historyBtn.addEventListener("click", () => this.toggleHistory());

    const newChatBtn = headerActions.createEl("button", { cls: "vera-icon-btn", attr: { "aria-label": "New chat" } });
    obsidian.setIcon(newChatBtn, "plus");
    newChatBtn.addEventListener("click", () => this.clearChat());

    // Messages area
    this.messagesEl = container.createDiv({ cls: "vera-messages" });
    this.renderWelcome();

    // Input area
    const inputArea = container.createDiv({ cls: "vera-input-area" });

    // Init whisper state (UI created in toolbar below)
    if (this.plugin.settings.whisperApiKey) {
      this.recordingMode = null;
      this.mediaRecorder = null;
      this.audioChunks = [];
      this.streamCleanup = null;
      this.timerInterval = null;
      this.recordingStartTime = null;
      this.liveInterval = null;
      this.liveLastPrompt = "";
      this.activeTranscriptPath = null;
    }

    // File chips area
    this.fileChipsEl = inputArea.createDiv({ cls: "vera-file-chips" });

    // Input wrapper (textarea + send button)
    const inputWrapper = inputArea.createDiv({ cls: "vera-input-wrapper" });

    this.inputEl = inputWrapper.createEl("textarea", {
      cls: "vera-input",
      attr: { placeholder: PLACEHOLDERS[Math.floor(Math.random() * PLACEHOLDERS.length)], rows: "1" },
    });
    this.inputEl.addEventListener("input", () => this.autoResize());
    this.inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        this.sendMessage();
      }
    });


    const sendBtn = inputWrapper.createEl("button", { cls: "vera-send-btn", attr: { "aria-label": "Send" } });
    obsidian.setIcon(sendBtn, "send");
    sendBtn.addEventListener("click", () => this.sendMessage());
    this.sendBtn = sendBtn;

    // Toolbar (model, effort, attach, context)
    const toolbar = inputArea.createDiv({ cls: "vera-toolbar" });

    // Model selector (hover dropdown)
    const modelSelector = toolbar.createDiv({ cls: "vera-selector" });
    this.modelLabelEl = modelSelector.createDiv({ cls: "vera-selector-current" });
    this.modelLabelEl.setText(this.capitalizeFirst(this.currentModel));
    this.modelLabelEl.setAttribute("data-level", this.currentModel);
    const modelDropdown = modelSelector.createDiv({ cls: "vera-selector-dropdown" });
    for (const model of MODELS) {
      const opt = modelDropdown.createDiv({ cls: "vera-selector-option" });
      opt.setText(this.capitalizeFirst(model));
      opt.setAttribute("data-level", model);
      if (model === this.currentModel) opt.addClass("selected");
      opt.addEventListener("click", (e) => {
        e.stopPropagation();
        this.currentModel = model;
        this.modelLabelEl.setText(this.capitalizeFirst(model));
        this.modelLabelEl.setAttribute("data-level", model);
        modelDropdown.querySelectorAll(".vera-selector-option").forEach((el) => el.removeClass("selected"));
        opt.addClass("selected");
      });
    }

    // Effort selector (hover dropdown)
    const effortSelector = toolbar.createDiv({ cls: "vera-selector" });
    this.effortLabelEl = effortSelector.createDiv({ cls: "vera-selector-current" });
    this.effortLabelEl.setText("Effort: " + this.capitalizeFirst(this.currentEffort));
    this.effortLabelEl.setAttribute("data-level", this.currentEffort);
    const effortDropdown = effortSelector.createDiv({ cls: "vera-selector-dropdown" });
    for (const effort of EFFORTS) {
      const opt = effortDropdown.createDiv({ cls: "vera-selector-option" });
      opt.setText(this.capitalizeFirst(effort));
      opt.setAttribute("data-level", effort);
      if (effort === this.currentEffort) opt.addClass("selected");
      opt.addEventListener("click", (e) => {
        e.stopPropagation();
        this.currentEffort = effort;
        this.effortLabelEl.setText("Effort: " + this.capitalizeFirst(effort));
        this.effortLabelEl.setAttribute("data-level", effort);
        effortDropdown.querySelectorAll(".vera-selector-option").forEach((el) => el.removeClass("selected"));
        opt.addClass("selected");
      });
    }

    // Spacer
    toolbar.createDiv({ cls: "vera-toolbar-spacer" });

    // Whisper button (in toolbar)
    if (this.plugin.settings.whisperApiKey) {
      const whisperGroup = toolbar.createDiv({ cls: "vera-whisper-group" });

      this.whisperBtn = whisperGroup.createSpan({ cls: "vera-toolbar-icon vera-whisper-btn", attr: { "aria-label": "Voice input" } });
      obsidian.setIcon(this.whisperBtn, "mic");

      this.whisperTimerEl = whisperGroup.createDiv({ cls: "vera-whisper-timer" });
      this.whisperTimerEl.style.display = "none";

      this.whisperBadgeEl = whisperGroup.createDiv({ cls: "vera-whisper-badge" });
      this.whisperBadgeEl.style.display = "none";

      this.whisperDropdown = whisperGroup.createDiv({ cls: "vera-whisper-dropdown" });
      this.whisperDropdown.style.display = "none";
      this.buildWhisperDropdown();

      this.whisperBtn.addEventListener("click", () => this.handleWhisperClick());

      this.outsideClickHandler = (e) => {
        if (this.whisperDropdown.style.display !== "none" &&
            !this.whisperDropdown.contains(e.target) &&
            !this.whisperBtn.contains(e.target)) {
          this.whisperDropdown.style.display = "none";
        }
      };
      document.addEventListener("click", this.outsideClickHandler);
    }

    // Attach file button
    const attachBtn = toolbar.createSpan({ cls: "vera-toolbar-icon", attr: { "aria-label": "Attach file" } });
    obsidian.setIcon(attachBtn, "paperclip");
    attachBtn.addEventListener("click", () => this.openFilePicker());

    // Auto-attach active note toggle
    this.contextBtn = toolbar.createSpan({ cls: "vera-toolbar-icon", attr: { "aria-label": "Include active note" } });
    obsidian.setIcon(this.contextBtn, "file-text");
    this.updateContextBtn();
    this.contextBtn.addEventListener("click", () => {
      this.plugin.settings.includeActiveNote = !this.plugin.settings.includeActiveNote;
      this.plugin.saveSettings();
      this.updateContextBtn();
    });

    // Workflow dropdown (desktop only, requires Claude Code)
    if (isElectron()) {
      const workflowBtn = toolbar.createSpan({ cls: "vera-toolbar-icon", attr: { "aria-label": "Workflows" } });
      obsidian.setIcon(workflowBtn, "zap");
      workflowBtn.addEventListener("click", (event) => this.showWorkflowMenu(event));
    }

    // Mode selector
    const modeBtn = toolbar.createSpan({ cls: "vera-toolbar-icon", attr: { "aria-label": "Mode" } });
    obsidian.setIcon(modeBtn, "sliders-horizontal");
    modeBtn.addEventListener("click", (event) => this.showModeMenu(event));

    // Permission mode selector (desktop only)
    if (isElectron()) {
      const PERM_MODES = [
        { value: "bypassPermissions", label: "Full Access" },
        { value: "acceptEdits", label: "Accept Edits" },
        { value: "auto", label: "Auto" },
        { value: "default", label: "Ask (may hang)" },
      ];
      const permSelector = toolbar.createDiv({ cls: "vera-selector" });
      this.permLabelEl = permSelector.createDiv({ cls: "vera-selector-current vera-perm-label" });
      const currentPerm = PERM_MODES.find((m) => m.value === this.currentPermissionMode) || PERM_MODES[0];
      this.permLabelEl.setText(currentPerm.label);
      const permDropdown = permSelector.createDiv({ cls: "vera-selector-dropdown" });
      for (const mode of PERM_MODES) {
        const opt = permDropdown.createDiv({ cls: "vera-selector-option" });
        opt.setText(mode.label);
        if (mode.value === this.currentPermissionMode) opt.addClass("selected");
        opt.addEventListener("click", (e) => {
          e.stopPropagation();
          this.currentPermissionMode = mode.value;
          this.permLabelEl.setText(mode.label);
          permDropdown.querySelectorAll(".vera-selector-option").forEach((el) => el.removeClass("selected"));
          opt.addClass("selected");
        });
      }
    }

    // Status indicator and token display (between toolbar and messages)
    const statusBar = container.createDiv({ cls: "vera-status-bar" });
    this.statusEl = statusBar.createSpan({ cls: "vera-status" });
    this.statusEl.style.display = "none";
    this.tokenEl = statusBar.createSpan({ cls: "vera-token-count" });
    this.tokenEl.style.display = "none";

    // Detect Claude Code availability (desktop only)
    if (isElectron()) {
      detectClaudeCode().then((version) => {
        if (version) {
          this.useClaudeCode = true;
          console.log("Vera: Using Claude Code backend (v" + version + ")");
        } else {
          console.log("Vera: Claude Code not available, using relay server");
        }
      });
    }
  }

  async loadWorkflows() {
    try {
      const content = await this.app.vault.adapter.read("vera/workflows.json");
      return JSON.parse(content);
    } catch (e) {
      return [];
    }
  }

  async showWorkflowMenu(event) {
    const workflows = await this.loadWorkflows();
    if (workflows.length === 0) {
      new obsidian.Notice("No workflows found. Create vera/workflows.json to add workflows.");
      return;
    }

    const menu = new obsidian.Menu();
    for (const wf of workflows) {
      menu.addItem((item) => {
        item.setTitle(wf.label);
        if (wf.icon) item.setIcon(wf.icon);
        item.onClick(() => {
          this.inputEl.value = wf.prompt;
          this.sendMessage();
        });
      });
    }
    menu.showAtMouseEvent(event);
  }

  showModeMenu(event) {
    const menu = new obsidian.Menu();
    for (const mode of MODES) {
      menu.addItem((item) => {
        item.setTitle(mode.label);
        if (mode.icon) item.setIcon(mode.icon);
        if (this.currentMode && this.currentMode.value === mode.value) {
          item.setTitle(mode.label + " (active)");
        }
        item.onClick(() => {
          if (mode.value === "none") {
            this.clearMode();
          } else {
            this.setMode(mode);
          }
        });
      });
    }
    menu.showAtMouseEvent(event);
  }

  setMode(mode) {
    this.currentMode = mode;
    if (mode.placeholder) {
      this.inputEl.placeholder = mode.placeholder;
    }

    // Show mode banner
    if (this.modeBannerEl) this.modeBannerEl.remove();
    this.modeBannerEl = this.messagesEl.parentElement.querySelector(".vera-mode-banner");
    if (this.modeBannerEl) this.modeBannerEl.remove();

    const inputArea = this.inputEl.closest(".vera-input-area");
    this.modeBannerEl = document.createElement("div");
    this.modeBannerEl.className = "vera-mode-banner";
    inputArea.insertBefore(this.modeBannerEl, inputArea.firstChild);

    const iconSpan = this.modeBannerEl.createSpan({ cls: "vera-mode-banner-icon" });
    obsidian.setIcon(iconSpan, mode.icon);
    const label = this.modeBannerEl.createSpan({ cls: "vera-mode-banner-label" });
    label.setText(mode.label);

    const dismiss = this.modeBannerEl.createSpan({ cls: "vera-mode-banner-dismiss" });
    obsidian.setIcon(dismiss, "x");
    dismiss.addEventListener("click", () => this.clearMode());

    this.inputEl.focus();
  }

  clearMode() {
    this.currentMode = null;
    this.inputEl.placeholder = PLACEHOLDERS[Math.floor(Math.random() * PLACEHOLDERS.length)];
    if (this.modeBannerEl) {
      this.modeBannerEl.remove();
      this.modeBannerEl = null;
    }
  }

  renderWelcome() {
    this.messagesEl.empty();
    const welcome = this.messagesEl.createDiv({ cls: "vera-welcome" });
    welcome.createEl("h3", { text: "Vera" });
    const text = getGreeting(this.plugin.settings.userName);
    const isQuote = text.startsWith("\u201C");
    const p = welcome.createEl("p", { cls: isQuote ? "vera-quote" : "" });
    p.setText(text);
    if (!this.plugin.settings.relayUrl) {
      welcome.createEl("p", {
        cls: "vera-warning",
        text: "Configure your relay URL in Vera Mobile settings to get started.",
      });
    } else {
      const chips = welcome.createDiv({ cls: "vera-preset-chips" });
      for (const preset of PRESETS) {
        const chip = chips.createEl("button", { cls: "vera-preset-chip", text: preset.label });
        chip.addEventListener("click", () => {
          this.inputEl.value = preset.prompt;
          this.sendMessage();
        });
      }
    }
  }

  autoResize() {
    this.inputEl.style.height = "auto";
    this.inputEl.style.height = Math.min(this.inputEl.scrollHeight, 150) + "px";
  }

  clearChat() {
    // Write session journal before clearing
    this.writeSessionJournal();

    // Save current chat before clearing (if it has messages)
    if (this.messages.length > 0 && this.currentChatId) {
      const title = this.getChatTitle();
      this.plugin.saveChat(this.currentChatId, title, [...this.messages]);
    }
    this.messages = [];
    this.currentChatId = null;
    this.claudeCodeSessionId = null;
    this.sessionLog = [];
    this.showingHistory = false;
    this.renderWelcome();
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.isStreaming = false;
  }

  getChatTitle() {
    const first = this.messages.find((m) => m.role === "user");
    if (!first) return "Untitled";
    const text = first.content;
    return text.length > 50 ? text.substring(0, 50) + "..." : text;
  }

  scrollToBottom() {
    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  // --- Chat History ---

  toggleHistory() {
    if (this.showingHistory) {
      // Return to current chat or welcome
      this.showingHistory = false;
      if (this.messages.length > 0) {
        this.rerenderMessages();
      } else {
        this.renderWelcome();
      }
      return;
    }
    this.showingHistory = true;
    this.renderHistory();
  }

  renderHistory() {
    this.messagesEl.empty();
    const history = this.plugin.chatHistory;

    if (history.length === 0) {
      const empty = this.messagesEl.createDiv({ cls: "vera-history-empty" });
      empty.setText("No previous chats.");
      return;
    }

    const list = this.messagesEl.createDiv({ cls: "vera-history-list" });

    for (const chat of history) {
      const item = list.createDiv({ cls: "vera-history-item" });

      const info = item.createDiv({ cls: "vera-history-info" });
      info.createDiv({ cls: "vera-history-title", text: chat.title || "Untitled" });

      const meta = [];
      if (chat.updatedAt) {
        const d = new Date(chat.updatedAt);
        meta.push(formatDate(d) + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
      }
      meta.push(`${chat.messages.length} messages`);
      info.createDiv({ cls: "vera-history-meta", text: meta.join(" · ") });

      // Preview: first assistant response
      const firstAssistant = chat.messages.find((m) => m.role === "assistant");
      if (firstAssistant) {
        const preview = firstAssistant.content.substring(0, 80).replace(/\n/g, " ");
        info.createDiv({ cls: "vera-history-preview", text: preview + (firstAssistant.content.length > 80 ? "..." : "") });
      }

      info.addEventListener("click", () => this.loadChat(chat));

      const deleteBtn = item.createSpan({ cls: "vera-history-delete", attr: { "aria-label": "Delete chat" } });
      obsidian.setIcon(deleteBtn, "trash-2");
      deleteBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.plugin.deleteChat(chat.id);
        this.renderHistory();
      });
    }
  }

  loadChat(chat) {
    this.messages = [...chat.messages];
    this.currentChatId = chat.id;
    this.claudeCodeSessionId = null; // Can't resume old sessions
    this.showingHistory = false;
    this.rerenderMessages();
  }

  rerenderMessages() {
    this.messagesEl.empty();
    for (const msg of this.messages) {
      this.renderMessage(msg.role, msg.content);
    }
    this.scrollToBottom();
  }

  capitalizeFirst(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }

  // --- Model & Effort ---


  updateContextBtn() {
    if (this.plugin.settings.includeActiveNote) {
      this.contextBtn.addClass("vera-toolbar-active");
      this.contextBtn.setAttribute("aria-label", "Active note included (click to disable)");
    } else {
      this.contextBtn.removeClass("vera-toolbar-active");
      this.contextBtn.setAttribute("aria-label", "Active note excluded (click to enable)");
    }
  }

  // --- File Attachment ---

  openFilePicker() {
    new FileSuggestModal(this.app, (file) => {
      // Don't add duplicates
      if (this.attachedFiles.some((f) => f.path === file.path)) return;
      this.attachedFiles.push({ path: file.path, name: file.basename + ".md" });
      this.renderFileChips();
    }).open();
  }

  renderFileChips() {
    this.fileChipsEl.empty();
    for (const file of this.attachedFiles) {
      const chip = this.fileChipsEl.createDiv({ cls: "vera-file-chip" });
      obsidian.setIcon(chip.createSpan({ cls: "vera-file-chip-icon" }), "file-text");
      chip.createSpan({ cls: "vera-file-chip-name", text: file.name });
      const removeBtn = chip.createSpan({ cls: "vera-file-chip-remove" });
      obsidian.setIcon(removeBtn, "x");
      removeBtn.addEventListener("click", () => {
        this.attachedFiles = this.attachedFiles.filter((f) => f.path !== file.path);
        this.renderFileChips();
      });
    }
  }

  async getAttachedFileContents() {
    const contents = [];
    for (const file of this.attachedFiles) {
      try {
        const content = await this.app.vault.adapter.read(file.path);
        contents.push(`## ${file.name}\n${content}`);
      } catch (e) {
        // File may have been deleted
      }
    }
    return contents.join("\n\n---\n\n");
  }

  // --- Whisper Speech-to-Text (3 modes) ---

  buildWhisperDropdown() {
    const sysAudio = isElectron();
    const items = [
      { label: "Voice Recording", mode: "voice" },
      { label: sysAudio ? "Meeting" : "Meeting (mic only)", mode: "meeting" },
      { label: sysAudio ? "Live Meeting" : "Live Meeting (mic only)", mode: "live-meeting" },
    ];
    for (const item of items) {
      const el = this.whisperDropdown.createDiv({ cls: "vera-whisper-dropdown-item" });
      el.setText(item.label);
      el.addEventListener("click", () => {
        this.whisperDropdown.style.display = "none";
        this.startRecordingMode(item.mode);
      });
    }
  }

  handleWhisperClick() {
    if (this.recordingMode) {
      this.stopCurrentRecording();
      return;
    }
    this.whisperDropdown.style.display =
      this.whisperDropdown.style.display === "none" ? "" : "none";
  }

  async startRecordingMode(mode) {
    const result = await getStreamForMode(mode);
    if (!result) return;

    this.recordingMode = mode;
    this.streamCleanup = result.cleanup;
    this.recordingStartTime = Date.now();

    if (mode === "live-meeting") {
      await this.startLiveRecording(result.stream, result.micOnly);
    } else {
      this.startBulkRecording(result.stream);
    }

    this.startTimer();
    this.updateRecordingUI(true);
  }

  startBulkRecording(stream) {
    this.audioChunks = [];
    this.mediaRecorder = new MediaRecorder(stream);
    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.audioChunks.push(e.data);
    };
    this.mediaRecorder.start();
  }

  async startLiveRecording(stream, micOnly) {
    this.liveLastPrompt = "";
    this.liveStream = stream;
    const path = await this.getTranscriptPath("live-transcript");
    this.activeTranscriptPath = path;
    await this.createTranscriptNote(path, micOnly ? "mic-only" : "full-meeting");

    this.startNewLiveChunk();
    this.liveInterval = setInterval(() => this.rotateLiveChunk(), LIVE_CHUNK_MS);
  }

  startNewLiveChunk() {
    this.audioChunks = [];
    this.mediaRecorder = new MediaRecorder(this.liveStream);
    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.audioChunks.push(e.data);
    };
    this.mediaRecorder.onstop = async () => {
      if (this.audioChunks.length > 0) {
        const blob = new Blob(this.audioChunks, { type: "audio/webm" });
        await this.transcribeAndAppend(blob);
      }
    };
    this.mediaRecorder.start();
  }

  rotateLiveChunk() {
    if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
      this.mediaRecorder.stop();
    }
    this.startNewLiveChunk();
  }

  async transcribeAndAppend(blob) {
    const formData = new FormData();
    formData.append("file", blob, "chunk.webm");
    formData.append("model", "whisper-1");
    if (this.liveLastPrompt) formData.append("prompt", this.liveLastPrompt);

    try {
      const resp = await fetch("https://api.openai.com/v1/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: `Bearer ${this.plugin.settings.whisperApiKey}` },
        body: formData,
      });
      const data = await resp.json();
      if (data.text) {
        await this.app.vault.adapter.append(this.activeTranscriptPath, data.text + "\n\n");
        this.liveLastPrompt = data.text.slice(-50);
      }
    } catch (err) {
      new obsidian.Notice("Transcription chunk failed: " + err.message);
    }
  }

  async transcribeBlob(blob, prompt) {
    const formData = new FormData();
    formData.append("file", blob, "recording.webm");
    formData.append("model", "whisper-1");
    if (prompt) formData.append("prompt", prompt);

    const resp = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${this.plugin.settings.whisperApiKey}` },
      body: formData,
    });
    const data = await resp.json();
    return data.text || "";
  }

  async stopCurrentRecording() {
    const mode = this.recordingMode;

    // Stop live interval
    if (this.liveInterval) {
      clearInterval(this.liveInterval);
      this.liveInterval = null;
    }

    // For live-meeting: clear the onstop handler so we handle the final chunk ourselves
    if (mode === "live-meeting" && this.mediaRecorder) {
      this.mediaRecorder.onstop = null;
    }

    // Stop media recorder and collect final chunks
    const chunks = await new Promise((resolve) => {
      if (!this.mediaRecorder || this.mediaRecorder.state === "inactive") {
        resolve(this.audioChunks);
        return;
      }
      this.mediaRecorder.addEventListener("stop", () => resolve(this.audioChunks), { once: true });
      this.mediaRecorder.stop();
    });

    // For live-meeting: transcribe the final partial chunk before cleanup
    if (mode === "live-meeting" && chunks.length > 0 && this.activeTranscriptPath) {
      const blob = new Blob(chunks, { type: "audio/webm" });
      await this.transcribeAndAppend(blob);
    }

    // Cleanup stream
    if (this.streamCleanup) {
      this.streamCleanup();
      this.streamCleanup = null;
    }

    this.stopTimer();
    this.updateRecordingUI(false);
    this.recordingMode = null;
    this.liveStream = null;

    if (mode === "voice") {
      // Voice: transcribe and inject into chat input
      if (chunks.length === 0) {
        new obsidian.Notice("No audio recorded.");
        return;
      }
      const blob = new Blob(chunks, { type: "audio/webm" });
      try {
        const text = await this.transcribeBlob(blob);
        if (text) {
          this.inputEl.value += text;
          this.autoResize();
          this.inputEl.focus();
          new obsidian.Notice("Transcription complete.");
        } else {
          new obsidian.Notice("Transcription returned no text.");
        }
      } catch (err) {
        new obsidian.Notice("Transcription failed: " + err.message);
      }
    } else if (mode === "meeting") {
      // Meeting: bulk transcribe to vault note
      if (chunks.length === 0) {
        new obsidian.Notice("No audio recorded.");
        return;
      }
      const blob = new Blob(chunks, { type: "audio/webm" });
      try {
        const text = await this.transcribeBlob(blob);
        if (text) {
          await this.writeMeetingTranscript(text);
          new obsidian.Notice("Meeting transcript saved.");
        } else {
          new obsidian.Notice("Transcription returned no text.");
        }
      } catch (err) {
        new obsidian.Notice("Transcription failed: " + err.message);
      }
    } else {
      // Live meeting: chunks already transcribed, just notify
      this.activeTranscriptPath = null;
      new obsidian.Notice("Live transcript complete.");
    }
  }

  // --- Transcript Vault Notes ---

  async getTranscriptPath(prefix) {
    const today = formatDate(new Date());
    let basePath = `raw/meetings/${today}-${prefix}.md`;
    if (!(await this.app.vault.adapter.exists(basePath))) return basePath;

    let suffix = 2;
    while (true) {
      const candidate = `raw/meetings/${today}-${prefix}-${suffix}.md`;
      if (!(await this.app.vault.adapter.exists(candidate))) return candidate;
      suffix++;
    }
  }

  async createTranscriptNote(path, sourceMode) {
    // Ensure directory exists
    const dir = path.substring(0, path.lastIndexOf("/"));
    if (!(await this.app.vault.adapter.exists(dir))) {
      await this.app.vault.createFolder(dir);
    }

    const now = new Date();
    const today = formatDate(now);
    const time = `${now.getHours().toString().padStart(2, "0")}:${now.getMinutes().toString().padStart(2, "0")}`;

    const frontmatter = [
      "---",
      `title: "Live Transcript - ${today} ${time}"`,
      "type: meeting",
      `created: ${today}`,
      `updated: ${today}`,
      "tags: [live-transcript]",
      `source-mode: ${sourceMode}`,
      "---",
      "",
      "",
    ].join("\n");

    await this.app.vault.adapter.write(path, frontmatter);

    // Open in a split pane
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file) {
      const leaf = this.app.workspace.getLeaf("split");
      await leaf.openFile(file);
    }
  }

  async writeMeetingTranscript(transcript) {
    const path = await this.getTranscriptPath("meeting-transcript");
    const micOnly = !isElectron();
    await this.createTranscriptNote(path, micOnly ? "mic-only" : "full-meeting");
    await this.app.vault.adapter.append(path, transcript + "\n");
  }

  // --- Timer & Recording UI ---

  startTimer() {
    this.timerInterval = setInterval(() => {
      if (this.whisperTimerEl && this.recordingStartTime) {
        this.whisperTimerEl.setText(formatElapsed(Date.now() - this.recordingStartTime));
      }
    }, 500);
  }

  stopTimer() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
  }

  updateRecordingUI(isRecording) {
    if (isRecording) {
      this.whisperBtn.addClass("vera-recording");
      obsidian.setIcon(this.whisperBtn, "square");
      this.whisperBtn.setAttribute("aria-label", "Stop recording");
      this.whisperTimerEl.style.display = "";
      this.whisperTimerEl.setText("0:00");

      if (this.recordingMode === "live-meeting") {
        this.whisperBadgeEl.setText("LIVE");
        this.whisperBadgeEl.style.display = "";
      } else if (this.recordingMode === "meeting") {
        this.whisperBadgeEl.setText("REC");
        this.whisperBadgeEl.style.display = "";
      } else {
        this.whisperBadgeEl.style.display = "none";
      }
    } else {
      this.whisperBtn.removeClass("vera-recording");
      obsidian.setIcon(this.whisperBtn, "mic");
      this.whisperBtn.setAttribute("aria-label", "Voice input");
      this.whisperTimerEl.style.display = "none";
      this.whisperBadgeEl.style.display = "none";
    }
  }

  // --- Chat ---

  async getActiveNoteContext() {
    if (!this.plugin.settings.includeActiveNote) return "";
    const file = this.app.workspace.getActiveFile();
    if (!file) return "";
    try {
      const content = await this.app.vault.cachedRead(file);
      return content;
    } catch (e) {
      return "";
    }
  }

  async readVaultFile(path) {
    try {
      if (await this.app.vault.adapter.exists(path)) {
        return await this.app.vault.adapter.read(path);
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  async getVaultIndex() {
    // Read index + aliases for Vera's orientation
    let context = "";
    const index = await this.readVaultFile("wiki/index.md");
    if (index) context += `## Vault Index (wiki/index.md)\n${index}\n\n`;
    const aliases = await this.readVaultFile("wiki/people/_aliases.md");
    if (aliases) context += `## Person Aliases (wiki/people/_aliases.md)\n${aliases}\n\n`;
    return context;
  }

  async resolveFileReads(responseText) {
    // Find {{read:path/to/file.md}} markers in Vera's response
    const pattern = /\{\{read:([^}]+)\}\}/g;
    const matches = [...responseText.matchAll(pattern)];
    if (matches.length === 0) return null;

    let fileContents = "";
    const paths = [];
    for (const match of matches) {
      const path = match[1].trim();
      paths.push(path);
      const content = await this.readVaultFile(path);
      if (content) {
        const truncated = content.length > 16000 ? content.substring(0, 16000) + "\n\n[...truncated - file exceeds 16,000 characters]" : content;
        fileContents += `## File: ${path}\n${truncated}\n\n---\n\n`;
      } else {
        fileContents += `## File: ${path}\n[File not found in vault]\n\n---\n\n`;
      }
    }

    return { fileContents, paths };
  }

  async sendToRelay(systemPrompt, history, signal) {
    const { relayUrl, relayApiKey } = this.plugin.settings;
    const response = await fetch(`${relayUrl.replace(/\/$/, "")}/chat/sync`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${relayApiKey}`,
      },
      body: JSON.stringify({
        message: history[history.length - 1].content,
        systemPrompt,
        history: history.slice(0, -1),
        model: this.currentModel,
        effort: this.currentEffort,
      }),
      signal,
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(`Relay error ${response.status}: ${err}`);
    }

    const data = await response.json();
    if (data.error) {
      throw new Error(data.error + (data.details ? ": " + data.details : ""));
    }
    return data.response;
  }

  async sendViaClaudeCode(userMessage, contentEl) {
    const { spawn } = require("child_process");
    const vaultPath = this.app.vault.adapter.basePath;

    return new Promise((resolve, reject) => {
      const args = [
        "--print",
        "--output-format", "stream-json",
        "--verbose",
      ];

      // Resume existing session for multi-turn, or start fresh
      if (this.claudeCodeSessionId) {
        args.push("--resume", this.claudeCodeSessionId);
      }

      // Model selection (before positional prompt)
      if (this.currentModel === "opus") {
        args.push("--model", "opus");
      } else if (this.currentModel === "sonnet") {
        args.push("--model", "sonnet");
      } else if (this.currentModel === "haiku") {
        args.push("--model", "haiku");
      }

      // Permission mode
      if (this.currentPermissionMode === "bypassPermissions") {
        args.push("--dangerously-skip-permissions");
      } else if (this.currentPermissionMode === "acceptEdits") {
        args.push("--permission-mode", "acceptEdits");
      } else if (this.currentPermissionMode === "auto") {
        args.push("--permission-mode", "auto");
      }

      // Effort override from active mode (e.g. Quick Lookup uses low)
      if (this.currentMode && this.currentMode.effortOverride) {
        args.push("--effort", this.currentMode.effortOverride);
      }

      // Positional prompt must come last
      args.push(userMessage);

      const proc = spawn("claude", args, {
        cwd: vaultPath,
        env: { ...process.env },
      });

      let fullResponse = "";
      let stderrOutput = "";
      let toolCalls = [];
      let resultMeta = null;

      proc.stdout.on("data", (data) => {
        const lines = data.toString().split("\n").filter(Boolean);
        for (const line of lines) {
          try {
            const event = JSON.parse(line);
            this.handleClaudeCodeEvent(event, contentEl);

            // Capture session ID for multi-turn resumption
            if (event.session_id && !this.claudeCodeSessionId) {
              this.claudeCodeSessionId = event.session_id;
            }

            // Track tool calls for activity log
            if (event.type === "assistant" && event.message?.content) {
              for (const block of event.message.content) {
                if (block.type === "text") {
                  fullResponse += block.text;
                } else if (block.type === "tool_use") {
                  toolCalls.push({ tool: block.name, detail: block.input?.file_path || block.input?.command?.substring(0, 80) || "" });
                }
              }
            }
            if (event.type === "content_block_delta" && event.delta?.type === "text_delta") {
              fullResponse += event.delta.text;
            }
            if (event.type === "result") {
              resultMeta = { duration: event.duration_ms, cost: event.total_cost_usd, tokens: event.usage, turns: event.num_turns };
            }
          } catch (e) {
            // Skip non-JSON lines
          }
        }
      });

      proc.stderr.on("data", (data) => {
        stderrOutput += data.toString();
      });

      proc.on("close", (code) => {
        // Log activity regardless of success/failure
        this.logVeraActivity(userMessage, fullResponse, toolCalls, resultMeta, code);

        if (code === 0) {
          resolve(fullResponse);
        } else {
          const errMsg = stderrOutput.trim() || "Unknown error";
          reject(new Error("Claude Code error (exit " + code + "): " + errMsg));
        }
      });

      proc.on("error", (err) => {
        reject(err);
      });

      this.claudeCodeProcess = proc;
    });
  }

  handleClaudeCodeEvent(event, contentEl) {
    switch (event.type) {
      case "system":
        if (event.subtype === "init") {
          this.updateStatusIndicator("Connected");
        }
        break;
      case "assistant":
        if (event.message?.content) {
          for (const block of event.message.content) {
            if (block.type === "text") {
              contentEl.dataset.rawText = block.text;
              contentEl.innerHTML = this.renderMarkdown(block.text);
              this.scrollToBottom();
              this.updateStatusIndicator("Responding...");
            } else if (block.type === "tool_use") {
              const label = this.getToolLabel(block.name);
              this.updateStatusIndicator(label + "...");
            }
          }
        }
        break;
      case "content_block_delta":
        if (event.delta?.type === "text_delta") {
          const newText = (contentEl.dataset.rawText || "") + event.delta.text;
          contentEl.dataset.rawText = newText;
          contentEl.innerHTML = this.renderMarkdown(newText);
          this.scrollToBottom();
        }
        break;
      case "result":
        // Capture token usage and cost
        if (event.usage) {
          const totalIn = (event.usage.input_tokens || 0) + (event.usage.cache_read_input_tokens || 0) + (event.usage.cache_creation_input_tokens || 0);
          const totalOut = event.usage.output_tokens || 0;
          this.claudeCodeTokens = { input: totalIn, output: totalOut };
          this.updateTokenDisplay();
        }
        if (event.total_cost_usd) {
          this.claudeCodeCost = (this.claudeCodeCost || 0) + event.total_cost_usd;
        }
        const duration = event.duration_ms ? (event.duration_ms / 1000).toFixed(1) + "s" : "";
        this.updateStatusIndicator("Done" + (duration ? " (" + duration + ")" : ""), true);
        break;
    }
  }

  updateStatusIndicator(text, fadeOut) {
    if (!this.statusEl) return;
    this.statusEl.textContent = text;
    this.statusEl.style.display = "block";
    this.statusEl.classList.toggle("vera-status-done", !!fadeOut);
    if (fadeOut) {
      setTimeout(() => {
        if (this.statusEl) {
          this.statusEl.classList.remove("vera-status-done");
          this.statusEl.style.display = "none";
        }
      }, 3000);
    }
  }

  updateTokenDisplay() {
    if (!this.tokenEl) return;
    const t = this.claudeCodeTokens;
    if (!t) { this.tokenEl.style.display = "none"; return; }
    const fmt = (n) => n >= 1000 ? (n / 1000).toFixed(1) + "k" : n.toString();
    this.tokenEl.textContent = fmt(t.input) + " in / " + fmt(t.output) + " out";
    this.tokenEl.style.display = "inline";
  }

  async logVeraActivity(userMessage, response, toolCalls, resultMeta, exitCode) {
    // Track session data for journal writing
    if (!this.sessionLog) this.sessionLog = [];
    const writes = toolCalls.filter((t) => t.tool === "Write" || t.tool === "Edit");
    this.sessionLog.push({
      time: new Date().toISOString(),
      mode: this.currentMode ? this.currentMode.label : null,
      userMsg: userMessage.replace(/^MODE:.*?\n\nUser input: /s, "").substring(0, 200),
      responsePreview: response.substring(0, 300),
      filesChanged: writes.map((t) => t.detail),
      toolCount: toolCalls.length,
      exitCode,
      cost: resultMeta?.cost || 0,
      duration: resultMeta?.duration || 0,
    });

    // Auto-write session journal every 5 messages or on error
    if (this.sessionLog.length % 5 === 0 || exitCode !== 0) {
      await this.writeSessionJournal();
    }
  }

  async writeSessionJournal() {
    if (!this.sessionLog || this.sessionLog.length === 0) return;
    try {
      const now = new Date();
      const date = now.toISOString().split("T")[0];
      const hour = now.toTimeString().split(":").slice(0, 2).join("");
      const slug = this.getChatTitle().toLowerCase().replace(/[^a-z0-9]+/g, "-").substring(0, 40) || "vera-chat";

      const modes = [...new Set(this.sessionLog.map((e) => e.mode).filter(Boolean))];
      const allFiles = [...new Set(this.sessionLog.flatMap((e) => e.filesChanged))];
      const totalCost = this.sessionLog.reduce((s, e) => s + e.cost, 0);
      const messageCount = this.sessionLog.length;

      const exchanges = this.sessionLog.map((e) => {
        const t = new Date(e.time).toTimeString().split(" ")[0].substring(0, 5);
        let line = `- **${t}**`;
        if (e.mode) line += ` [${e.mode}]`;
        line += ` ${e.userMsg.substring(0, 100).replace(/\n/g, " ")}`;
        if (e.filesChanged.length > 0) line += ` -> modified: ${e.filesChanged.map((f) => f.split("/").pop().split("\\\\").pop()).join(", ")}`;
        if (e.exitCode !== 0) line += ` (ERROR)`;
        return line;
      }).join("\n");

      const journal = `---
title: "Vera chat - ${slug}"
type: session-journal
created: ${date}
project: vera-chat
tags: [session-journal, vera]
---

## Summary

${messageCount} messages exchanged via Vera sidebar.${modes.length > 0 ? " Modes used: " + modes.join(", ") + "." : ""}${totalCost > 0 ? " Cost: $" + totalCost.toFixed(4) + "." : ""}

## Exchanges

${exchanges}

## Files Modified

${allFiles.length > 0 ? allFiles.map((f) => "- " + f).join("\n") : "No files were modified."}
`;

      const journalPath = `vera/sessions/${date}-${hour}-${slug}.md`;
      await this.app.vault.adapter.write(journalPath, journal);
    } catch (e) {
      console.error("Vera: Failed to write session journal:", e);
    }
  }

  getToolLabel(toolName) {
    const labels = {
      "Read": "Reading file",
      "Write": "Writing file",
      "Edit": "Editing file",
      "Bash": "Running command",
      "Task": "Running sub-agent",
      "Search": "Searching",
    };
    for (const [prefix, label] of Object.entries(labels)) {
      if (toolName.startsWith(prefix) || toolName.toLowerCase().includes(prefix.toLowerCase())) {
        return label;
      }
    }
    return "Working";
  }

  async sendMessage() {
    let text = this.inputEl.value.trim();
    if (!text) return;

    // Queue message if currently streaming - it'll be sent after the current response
    if (this.isStreaming) {
      if (!this.messageQueue) this.messageQueue = [];
      this.messageQueue.push(text);
      this.inputEl.value = "";
      this.inputEl.style.height = "auto";
      this.renderMessage("user", text);
      this.messages.push({ role: "user", content: text });
      new obsidian.Notice("Queued - will send after current response");
      return;
    }

    // Separate display text from API text (mode context is hidden from UI)
    const displayText = text;
    let apiText = text;
    if (this.currentMode && this.currentMode.prompt) {
      apiText = this.currentMode.prompt + "\n\nUser input: " + text;
    }

    const { relayUrl } = this.plugin.settings;
    if (!relayUrl && !this.useClaudeCode) {
      new obsidian.Notice("Vera relay URL not configured. Check settings.");
      return;
    }

    // Clear input
    this.inputEl.value = "";
    this.inputEl.style.height = "auto";

    // Remove welcome screen on first message
    const welcome = this.messagesEl.querySelector(".vera-welcome");
    if (welcome) welcome.remove();

    // Assign chat ID on first message
    if (!this.currentChatId) {
      this.currentChatId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    }

    // Add user message (display text only - no mode prompt visible)
    this.messages.push({ role: "user", content: displayText });
    this.renderMessage("user", displayText);

    // Build system prompt
    let systemPrompt = this.plugin.settings.systemPrompt || "";

    // Inject mode context into system prompt (hidden from chat UI)
    if (this.currentMode && this.currentMode.prompt) {
      systemPrompt += "\n\n" + this.currentMode.prompt;
    }

    // Auto-inject vault index on first message of conversation
    if (this.messages.length <= 1) {
      try {
        const vaultContext = await this.getVaultIndex();
        if (vaultContext) {
          systemPrompt += `\n\n## Vault Context (auto-loaded)\n\n${vaultContext}`;
        }
      } catch (e) { /* continue without */ }
    }

    // Active note context
    try {
      const noteContent = await this.getActiveNoteContext();
      if (noteContent) {
        systemPrompt += `\n\n## Active Note\nThe user currently has this note open:\n\n${noteContent}`;
      }
    } catch (e) { /* continue without */ }

    // Attached files
    try {
      const attachedContent = await this.getAttachedFileContents();
      if (attachedContent) {
        systemPrompt += `\n\n## Attached Files\n\n${attachedContent}`;
      }
    } catch (e) { /* continue without */ }

    // Prepare assistant message element
    const assistantEl = this.renderMessage("assistant", "");
    const contentEl = assistantEl.querySelector(".vera-msg-content");

    this.isStreaming = true;
    this.abortController = new AbortController();
    let fullResponse = "";

    try {
      if (this.useClaudeCode) {
        // Desktop: Use Claude Code subprocess
        let enrichedMessage = apiText;
        try {
          const attached = await this.getAttachedFileContents();
          if (attached) {
            enrichedMessage = `[Attached vault files]\n\n${attached}\n\n---\n\n${enrichedMessage}`;
          }
          const noteContent = await this.getActiveNoteContext();
          if (noteContent) {
            enrichedMessage = `[Active note]\n\n${noteContent}\n\n---\n\n${enrichedMessage}`;
          }
        } catch (e) { /* continue without context */ }
        contentEl.innerHTML = '<span class="vera-loading">Working...</span>';
        this.updateStatusIndicator("Starting...");
        fullResponse = await this.sendViaClaudeCode(enrichedMessage, contentEl);
        contentEl.innerHTML = this.renderMarkdown(fullResponse);
        this.scrollToBottom();
        this.messages.push({ role: "assistant", content: fullResponse });
      } else {
        // Mobile/fallback: Use relay server
        contentEl.innerHTML = '<span class="vera-loading">Thinking...</span>';
        fullResponse = await this.sendToRelay(systemPrompt, [...this.messages], this.abortController.signal);

        // Check if Vera requested vault files (up to 5 rounds)
        let readRound = 0;
        const MAX_READ_ROUNDS = 5;
        while (readRound < MAX_READ_ROUNDS) {
          const reads = await this.resolveFileReads(fullResponse);
          if (!reads) break;

          readRound++;
          contentEl.innerHTML = `<span class="vera-loading">Reading ${reads.paths.length} vault file${reads.paths.length > 1 ? "s" : ""}...</span>`;

          const cleanedResponse = fullResponse.replace(/\{\{read:[^}]+\}\}/g, "").trim();
          const followUpHistory = [...this.messages];
          if (cleanedResponse) {
            followUpHistory.push({ role: "assistant", content: cleanedResponse });
          }
          followUpHistory.push({
            role: "user",
            content: `[Vault files loaded by plugin — do not ask the user to attach these]\n\n${reads.fileContents}\n\nNow answer the original question using this context.`,
          });

          fullResponse = await this.sendToRelay(systemPrompt, followUpHistory, this.abortController.signal);
        }

        contentEl.innerHTML = this.renderMarkdown(fullResponse);
        this.scrollToBottom();
        this.messages.push({ role: "assistant", content: fullResponse });
      }

      // Auto-save chat
      this.plugin.saveChat(this.currentChatId, this.getChatTitle(), [...this.messages]);
    } catch (err) {
      if (err.name === "AbortError") {
        contentEl.innerHTML = this.renderMarkdown(fullResponse || "_Cancelled_");
      } else {
        contentEl.innerHTML = `<span class="vera-error">Error: ${err.message}</span>`;
        new obsidian.Notice("Vera: " + err.message);
      }
    } finally {
      this.isStreaming = false;
      this.abortController = null;

      // Process queued messages
      if (this.messageQueue && this.messageQueue.length > 0) {
        const queued = this.messageQueue.shift();
        this.inputEl.value = queued;
        // Small delay so the UI settles before firing the next message
        setTimeout(() => this.sendMessage(), 300);
      }
    }
  }

  renderMessage(role, content) {
    const msgEl = this.messagesEl.createDiv({ cls: `vera-msg vera-msg-${role}` });
    const label = msgEl.createDiv({ cls: "vera-msg-label" });
    label.setText(role === "user" ? "You" : "Vera");
    const contentEl = msgEl.createDiv({ cls: "vera-msg-content" });
    if (content) {
      contentEl.innerHTML = this.renderMarkdown(content);
    }
    this.scrollToBottom();
    return msgEl;
  }

  renderMarkdown(text) {
    // Use Obsidian's built-in markdown rendering via a temp element
    const temp = document.createElement("div");
    obsidian.MarkdownRenderer.render(this.app, text, temp, "", this);
    return temp.innerHTML;
  }

  async onClose() {
    await this.writeSessionJournal();
    if (this.abortController) this.abortController.abort();
    if (this.claudeCodeProcess) {
      this.claudeCodeProcess.kill();
      this.claudeCodeProcess = null;
    }
    if (this.recordingMode) this.stopCurrentRecording();
    if (this.outsideClickHandler) document.removeEventListener("click", this.outsideClickHandler);
  }
}

// ============================================
// Settings Tab
// ============================================

class VeraSettingTab extends obsidian.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Vera" });
    containerEl.createEl("p", {
      text: "Connect to your self-hosted relay server to use Vera with your Claude subscription.",
      cls: "setting-item-description",
    });

    // --- Connection ---
    new obsidian.Setting(containerEl).setName("Connection").setHeading();

    new obsidian.Setting(containerEl)
      .setName("Relay URL")
      .setDesc("Your Vera relay server URL (e.g. https://vera-relay.onrender.com)")
      .addText((text) =>
        text
          .setPlaceholder("https://vera-relay.onrender.com")
          .setValue(this.plugin.settings.relayUrl)
          .onChange(async (value) => {
            this.plugin.settings.relayUrl = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new obsidian.Setting(containerEl)
      .setName("API Key")
      .setDesc("The shared secret from your relay server (VERA_API_KEY)")
      .addText((text) => {
        text
          .setPlaceholder("Enter your API key")
          .setValue(this.plugin.settings.relayApiKey)
          .onChange(async (value) => {
            this.plugin.settings.relayApiKey = value.trim();
            await this.plugin.saveSettings();
          });
        text.inputEl.type = "password";
      });

    // Test connection button
    new obsidian.Setting(containerEl)
      .setName("Test connection")
      .setDesc("Verify your relay server is reachable")
      .addButton((btn) =>
        btn.setButtonText("Test").onClick(async () => {
          const url = this.plugin.settings.relayUrl;
          if (!url) {
            new obsidian.Notice("Set a relay URL first");
            return;
          }
          try {
            const resp = await fetch(`${url.replace(/\/$/, "")}/health`);
            const data = await resp.json();
            if (data.status === "ok") {
              new obsidian.Notice("Connected to relay server!");
            } else {
              new obsidian.Notice("Unexpected response: " + JSON.stringify(data));
            }
          } catch (err) {
            new obsidian.Notice("Connection failed: " + err.message);
          }
        })
      );

    // --- Behavior ---
    new obsidian.Setting(containerEl).setName("Behavior").setHeading();

    new obsidian.Setting(containerEl)
      .setName("Your name")
      .setDesc("For personalized greetings (leave empty for generic)")
      .addText((text) =>
        text
          .setPlaceholder("Pat")
          .setValue(this.plugin.settings.userName || "")
          .onChange(async (value) => {
            this.plugin.settings.userName = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new obsidian.Setting(containerEl)
      .setName("Default model")
      .setDesc("Which Claude model to use by default")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ opus: "Opus", sonnet: "Sonnet", haiku: "Haiku" })
          .setValue(this.plugin.settings.defaultModel)
          .onChange(async (value) => {
            this.plugin.settings.defaultModel = value;
            await this.plugin.saveSettings();
          })
      );

    new obsidian.Setting(containerEl)
      .setName("Default effort")
      .setDesc("Claude's reasoning effort level")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ low: "Low", med: "Medium", high: "High" })
          .setValue(this.plugin.settings.defaultEffort)
          .onChange(async (value) => {
            this.plugin.settings.defaultEffort = value;
            await this.plugin.saveSettings();
          })
      );

    new obsidian.Setting(containerEl)
      .setName("Permission mode (Claude Code)")
      .setDesc("Controls what Claude Code can do without asking. 'Full Access' skips all permission checks.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({
            bypassPermissions: "Full Access",
            acceptEdits: "Accept Edits",
            auto: "Auto",
            default: "Ask (may hang)",
          })
          .setValue(this.plugin.settings.defaultPermissionMode || "bypassPermissions")
          .onChange(async (value) => {
            this.plugin.settings.defaultPermissionMode = value;
            await this.plugin.saveSettings();
          })
      );

    new obsidian.Setting(containerEl)
      .setName("System prompt")
      .setDesc("Custom instructions for Claude")
      .addTextArea((text) => {
        text
          .setPlaceholder("You are Vera, a helpful AI assistant...")
          .setValue(this.plugin.settings.systemPrompt)
          .onChange(async (value) => {
            this.plugin.settings.systemPrompt = value;
            await this.plugin.saveSettings();
          });
        text.inputEl.rows = 6;
        text.inputEl.cols = 50;
      });

    new obsidian.Setting(containerEl)
      .setName("Include active note")
      .setDesc("Automatically include the currently open note as context")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.includeActiveNote)
          .onChange(async (value) => {
            this.plugin.settings.includeActiveNote = value;
            await this.plugin.saveSettings();
          })
      );

    // --- Voice Input ---
    new obsidian.Setting(containerEl).setName("Voice Input").setHeading();

    new obsidian.Setting(containerEl)
      .setName("OpenAI API Key (Whisper)")
      .setDesc("For speech-to-text transcription via Whisper")
      .addText((text) => {
        text
          .setPlaceholder("sk-...")
          .setValue(this.plugin.settings.whisperApiKey)
          .onChange(async (value) => {
            this.plugin.settings.whisperApiKey = value.trim();
            await this.plugin.saveSettings();
          });
        text.inputEl.type = "password";
      });
  }
}

module.exports = VeraMobilePlugin;
