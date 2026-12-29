/* AI Office dashboard - talks to the relay with a 24h session token.
   No secret lives here: the page is public and the relay key stays server side. */
(function () {
  "use strict";

  var cfg = window.AI_OFFICE_CONFIG || {};
  var SESSION_KEY = "ai-office-session";
  var MODE_KEY = "ai-office-mode";
  var TURNS_KEY = "ai-office-turns";

  var AGENTS = {
    pickle: { label: "피클AI", initial: "피", className: "pickle" },
    muse: { label: "메타 뮤즈", initial: "뮤", className: "muse" },
    codex: { label: "코덱스", initial: "코", className: "codex" },
    dots: { label: "닷츠", initial: "닷", className: "dots" }
  };

  var state = {
    session: null,
    tab: "chat",
    mode: "meeting",
    turns: 4,
    chatTarget: "pickle",
    instructionTarget: "muse",
    items: [],
    hidden: false,
    ackedIds: {},
    sending: false,
    refreshing: false,
    chatTimer: null,
    instructionTimer: null,
    firstRender: true,
    googleTries: 0
  };

  function $(id) { return document.getElementById(id); }

  function safeGet(key) {
    try { return window.sessionStorage.getItem(key); } catch (e) { return null; }
  }
  function safeSet(key, value) {
    try { window.sessionStorage.setItem(key, value); } catch (e) { /* private mode */ }
  }
  function safeRemove(key) {
    try { window.sessionStorage.removeItem(key); } catch (e) { /* ignore */ }
  }

  function agentOf(item) {
    var source = item && item.source;
    if (source === "pickle") return "pickle";
    if (source === "codex") return "codex";
    if (source === "dots") return "dots";
    return "muse";
  }

  /* '[자동 회의 n/m] 주제:' 머리말을 떼고 주제 원문만 남긴다. */
  function displayText(text) {
    var value = String(text || "");
    var lines = value.split("\n");
    lines[0] = lines[0].replace(/^\[자동\s*회의\s*\d+\s*\/\s*\d+\]\s*/, "").replace(/^주제\s*:\s*/, "");
    return lines.join("\n").trim();
  }

  function fmtTime(iso) {
    if (!iso) return "";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    var now = new Date();
    var sameDay = date.toDateString() === now.toDateString();
    var time = date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
    if (sameDay) return time;
    return (date.getMonth() + 1) + "." + date.getDate() + " " + time;
  }

  function ApiError(message, status) {
    this.message = message;
    this.status = status || 0;
  }

  function api(path, options) {
    options = options || {};
    var base = String(cfg.RELAY_BASE_URL || "").replace(/\/+$/, "");
    var headers = { "Content-Type": "application/json" };
    if (state.session && state.session.token) headers.Authorization = "Bearer " + state.session.token;
    var init = { method: options.method || "GET", headers: headers, cache: "no-store" };
    if (options.body) init.body = JSON.stringify(options.body);
    return fetch(base + path, init).then(function (response) {
      if (response.status === 401 && state.session) {
        signOut("세션이 만료됐어요. 다시 로그인해 주세요.");
        throw new ApiError("로그인이 필요해요", 401);
      }
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok) {
          var message = response.status === 429
            ? "잠시 뒤에 다시 시도해 주세요."
            : (data && data.error) || ("오류 " + response.status);
          throw new ApiError(String(message), response.status);
        }
        return data;
      });
    }, function () {
      throw new ApiError("서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
    });
  }

  /* ---------- session ---------- */
  function loadSession() {
    var raw = safeGet(SESSION_KEY);
    if (!raw) return null;
    try {
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.token || !parsed.email) return null;
      if (parsed.expires_at && parsed.expires_at * 1000 <= Date.now()) return null;
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function saveSession(session) {
    state.session = session;
    safeSet(SESSION_KEY, JSON.stringify(session));
  }

  function signOut(message) {
    state.session = null;
    safeRemove(SESSION_KEY);
    stopPolling();
    showLogin(message);
  }

  /* ---------- screens ---------- */
  function showLogin(message) {
    $("workspaceView").hidden = true;
    $("loginView").hidden = false;
    var note = $("loginNote");
    note.textContent = message || "";
    note.classList.toggle("warn", Boolean(message));
    renderGoogle();
  }

  function showWorkspace() {
    $("loginView").hidden = true;
    $("workspaceView").hidden = false;
    $("whoami").textContent = state.session ? state.session.email : "";
    setTab(state.tab, true);
    applyMode();
    refresh();
    startPolling();
  }

  function googleConfigured() {
    var clientId = String(cfg.GOOGLE_CLIENT_ID || "");
    return clientId && clientId.indexOf("YOUR_") !== 0;
  }

  function relayConfigured() {
    var relay = String(cfg.RELAY_BASE_URL || "");
    return relay && relay.indexOf("YOUR-SERVICE") === -1 && relay.indexOf("YOUR_") !== 0;
  }

  function renderGoogle() {
    var slot = $("googleSlot");
    var note = $("loginNote");
    var devButton = $("devLoginButton");
    devButton.hidden = !cfg.DEV_LOGIN;

    var problems = [];
    if (!googleConfigured()) problems.push("config.js 의 GOOGLE_CLIENT_ID 를 채워 주세요.");
    if (!relayConfigured()) problems.push("config.js 의 RELAY_BASE_URL 을 Render 주소로 바꿔 주세요.");
    if (problems.length) {
      slot.innerHTML = "";
      note.textContent = problems.join("\n");
      note.classList.add("warn");
      return;
    }
    if (!(window.google && window.google.accounts && window.google.accounts.id)) {
      if (state.googleTries < 20) {
        state.googleTries += 1;
        setTimeout(renderGoogle, 500);
      } else {
        note.textContent = "Google 로그인 스크립트를 불러오지 못했어요. 새로고침해 주세요.";
        note.classList.add("warn");
      }
      return;
    }
    window.google.accounts.id.initialize({
      client_id: cfg.GOOGLE_CLIENT_ID,
      callback: onGoogleCredential,
      ux_mode: "popup",
      auto_select: false,
      cancel_on_tap_outside: true
    });
    window.google.accounts.id.renderButton(slot, {
      type: "standard",
      theme: "outline",
      size: "large",
      shape: "pill",
      text: "signin_with",
      logo_alignment: "left",
      width: 300
    });
  }

  function onGoogleCredential(response) {
    if (!response || !response.credential) return;
    var note = $("loginNote");
    note.textContent = "확인 중…";
    note.classList.remove("warn");
    api("/api/auth/google", { method: "POST", body: { id_token: response.credential } })
      .then(function (data) {
        note.textContent = "";
        saveSession({ token: data.token, email: data.email, expires_at: data.expires_at });
        showWorkspace();
      })
      .catch(function (error) {
        note.textContent = error.status === 401
          ? "허용되지 않은 계정이에요."
          : (error.message || "로그인하지 못했어요.");
        note.classList.add("warn");
      });
  }

  function devLogin() {
    api("/api/auth/dev", { method: "POST", body: {} })
      .then(function (data) {
        saveSession({ token: data.token, email: data.email, expires_at: data.expires_at });
        showWorkspace();
      })
      .catch(function (error) {
        var note = $("loginNote");
        note.textContent = "테스트 로그인을 쓸 수 없어요 (" + error.message + ")";
        note.classList.add("warn");
      });
  }

  /* ---------- tabs ---------- */
  function setTab(tab, force) {
    if (!force && state.tab === tab) return;
    state.tab = tab;
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (button) {
      button.classList.toggle("is-active", button.dataset.tab === tab);
    });
    $("panel-instruction").hidden = tab !== "instruction";
    $("panel-chat").hidden = tab !== "chat";
    if (tab === "chat") scrollToBottom();
  }

  /* ---------- composer state ---------- */
  function applyMode() {
    var meeting = state.mode === "meeting";
    Array.prototype.forEach.call(document.querySelectorAll(".mode"), function (button) {
      button.classList.toggle("is-active", button.dataset.mode === state.mode);
    });
    $("turnRow").hidden = !meeting;
    $("chatTargetRow").hidden = meeting;
    Array.prototype.forEach.call(document.querySelectorAll(".turn"), function (button) {
      button.classList.toggle("is-active", Number(button.dataset.turns) === state.turns);
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-chat-target]"), function (button) {
      button.classList.toggle("is-active", button.dataset.chatTarget === state.chatTarget);
    });
    var input = $("chatInput");
    input.placeholder = meeting
      ? "회의 주제를 적고 시작하기"
      : (AGENTS[state.chatTarget].label + "에게 한 번 묻기");
    updateStatus();
  }

  function setMode(mode) {
    state.mode = mode;
    safeSet(MODE_KEY, mode);
    applyMode();
    $("chatInput").focus();
  }

  function setTurns(turns) {
    state.turns = turns;
    safeSet(TURNS_KEY, String(turns));
    applyMode();
  }

  function pendingCount() {
    var count = 0;
    for (var i = 0; i < state.items.length; i += 1) {
      if (state.items[i].status === "pending") count += 1;
    }
    return count;
  }

  function lastPendingItem() {
    for (var i = state.items.length - 1; i >= 0; i -= 1) {
      if (state.items[i].status === "pending") return state.items[i];
    }
    return null;
  }

  function updateStatus() {
    var waiting = pendingCount() > 0;
    var chatStatus = $("chatStatus");
    var composer = $("composerStatus");

    if (waiting) {
      chatStatus.textContent = "다음 답변을 기다려요";
    } else if (state.items.length) {
      chatStatus.textContent = state.items.length + "개 대화 · 마지막 " + fmtTime(state.items[state.items.length - 1].created_at);
    } else {
      chatStatus.textContent = "새 회의를 시작해 보세요";
    }

    composer.classList.remove("err");
    if (state.sending) {
      composer.textContent = "보내는 중…";
    } else if (state.mode === "meeting") {
      var pending = lastPendingItem();
      if (pending && pending.meeting_id) {
        composer.textContent = "회의 " + (pending.turn_index || 1) + "/" + (pending.max_turns || state.turns) + " · 다음 답변을 기다려요";
      } else {
        composer.textContent = waiting ? "다음 답변을 기다려요" : ("회의 " + state.turns + "턴 · 회의를 시작해 보세요");
      }
    } else {
      composer.textContent = waiting ? "다음 답변을 기다려요" : "한 번 묻고 답을 기다려요";
    }
  }

  function showError(message) {
    var composer = $("composerStatus");
    composer.textContent = message;
    composer.classList.add("err");
    var hint = $("instructionHint");
    if (hint) {
      hint.textContent = message;
      hint.classList.add("err");
    }
    setTimeout(function () {
      if (hint) {
        hint.textContent = "25초마다 답을 확인해요";
        hint.classList.remove("err");
      }
      updateStatus();
    }, 4000);
  }

  /* ---------- rendering ---------- */
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function relayBadge(item) {
    var wrap = el("div", "relay");
    var index = item.turn_index || 2;
    var total = item.max_turns || 4;
    var who = AGENTS[agentOf(item)].label;
    wrap.appendChild(el("span", null, "🤝 회의 " + index + "/" + total + " · " + who + "에게 전달 중"));
    return wrap;
  }

  function userRow(item) {
    var row = el("div", "row me");
    var stack = el("div", "stack");
    if (item.meeting_id) {
      stack.appendChild(el("div", "tag", "🤝 회의 " + (item.turn_index || 1) + "/" + (item.max_turns || 4)));
    }
    stack.appendChild(el("div", "bubble me", displayText(item.message)));
    row.appendChild(stack);
    return row;
  }

  function agentRow(item) {
    var agent = AGENTS[agentOf(item)];
    var row = el("div", "row");
    var avatar = el("div", "avatar " + agent.className, agent.initial);
    var stack = el("div", "stack");
    stack.appendChild(el("div", "name", agent.label));
    stack.appendChild(el("div", "bubble " + agent.className, displayText(item.reply)));
    row.appendChild(avatar);
    row.appendChild(stack);
    return row;
  }

  function typingRow(item) {
    var agent = AGENTS[agentOf(item)];
    var row = el("div", "row");
    var avatar = el("div", "avatar " + agent.className, agent.initial);
    var stack = el("div", "stack");
    stack.appendChild(el("div", "name", agent.label));
    var bubble = el("div", "bubble " + agent.className);
    var dots = el("div", "typing");
    dots.appendChild(el("i"));
    dots.appendChild(el("i"));
    dots.appendChild(el("i"));
    bubble.appendChild(dots);
    stack.appendChild(bubble);
    row.appendChild(avatar);
    row.appendChild(stack);
    return row;
  }

  function renderThread() {
    var thread = $("thread");
    if (state.hidden) return;
    var atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
    thread.innerHTML = "";
    if (!state.items.length) {
      thread.appendChild(el("p", "empty", "아직 대화가 없어요. 아래에서 회의를 시작해 보세요."));
      return;
    }
    state.items.forEach(function (item) {
      var turn = item.turn_index || 1;
      if (item.meeting_id && turn >= 2) {
        thread.appendChild(relayBadge(item));
      } else {
        thread.appendChild(userRow(item));
      }
      if (item.status === "done" && item.reply) thread.appendChild(agentRow(item));
    });
    var waiting = state.items.filter(function (item) { return item.status === "pending"; });
    if (waiting.length) thread.appendChild(typingRow(waiting[waiting.length - 1]));
    if (state.firstRender || atBottom) {
      state.firstRender = false;
      scrollToBottom();
    }
  }

  function scrollToBottom() {
    var thread = $("thread");
    if (!thread || state.hidden) return;
    thread.scrollTop = thread.scrollHeight;
  }

  function renderInstructions() {
    var list = $("instructionList");
    var empty = $("instructionEmpty");
    list.innerHTML = "";
    // 회의 턴은 채팅방에서 다루고, 이 목록은 한 번짜리 지시만 보여 준다.
    var items = state.items.filter(function (item) { return !item.meeting_id; }).reverse();
    $("instructionCount").textContent = items.length ? items.length + "건" : "";
    if (!items.length) {
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    items.slice(0, 30).forEach(function (item) {
      var card = el("div", "card");
      var top = el("div", "card-top");
      top.appendChild(el("span", "card-who", AGENTS[agentOf(item)].label));
      var chip;
      if (item.status === "done") {
        chip = el("span", "chip-status done", "답변 완료");
      } else {
        chip = el("span", "chip-status wait", "대기 중");
      }
      top.appendChild(chip);
      top.appendChild(el("span", "card-time", fmtTime(item.created_at)));
      card.appendChild(top);
      card.appendChild(el("p", "card-q", displayText(item.message)));
      if (item.reply) card.appendChild(el("p", "card-a", displayText(item.reply)));
      list.appendChild(card);
    });
  }

  function render() {
    renderThread();
    renderInstructions();
    updateStatus();
    ackDisplayed();
  }

  function ackDisplayed() {
    var ids = [];
    state.items.forEach(function (item) {
      if (item.status === "done" && !item.acked && !state.ackedIds[item.id]) {
        state.ackedIds[item.id] = true;
        ids.push(item.id);
      }
    });
    if (!ids.length) return;
    api("/api/muse-chat/replies-ack", { method: "POST", body: { ids: ids } }).then(function () {
      state.items.forEach(function (item) {
        if (ids.indexOf(item.id) !== -1) item.acked = true;
      });
    }).catch(function () { /* next poll retries */ });
  }

  /* ---------- data ---------- */
  function refresh() {
    if (state.refreshing) return Promise.resolve();
    state.refreshing = true;
    return api("/api/muse-chat/feed?limit=100")
      .then(function (data) {
        state.items = Array.isArray(data.items) ? data.items : [];
        render();
      })
      .catch(function (error) {
        if (error.status !== 401) showError(error.message || "불러오지 못했어요");
      })
      .then(function () {
        state.refreshing = false;
      });
  }

  function sendChat() {
    var input = $("chatInput");
    var text = input.value.trim();
    if (!text || state.sending) return;
    var meeting = state.mode === "meeting";
    var payload = {
      message: text,
      target: meeting ? "muse" : state.chatTarget,
      meeting_turns: meeting ? state.turns : 1
    };
    if (meeting) payload.topic = text.split("\n")[0].slice(0, 200);

    state.sending = true;
    updateStatus();
    api("/api/muse-chat/send", { method: "POST", body: payload })
      .then(function () {
        input.value = "";
        autosize(input);
        return refresh();
      })
      .catch(function (error) {
        if (error.status !== 401) showError(error.message || "보내지 못했어요");
      })
      .then(function () {
        state.sending = false;
        updateStatus();
        input.focus();
      });
  }

  function sendInstruction() {
    var input = $("instructionInput");
    var text = input.value.trim();
    if (!text || state.sending) return;
    state.sending = true;
    updateStatus();
    api("/api/muse-chat/send", {
      method: "POST",
      body: { message: text, target: state.instructionTarget, meeting_turns: 1 }
    })
      .then(function () {
        input.value = "";
        autosize(input);
        return refresh();
      })
      .catch(function (error) {
        if (error.status !== 401) showError(error.message || "보내지 못했어요");
      })
      .then(function () {
        state.sending = false;
        updateStatus();
        input.focus();
      });
  }

  /* ---------- polling ---------- */
  function startPolling() {
    stopPolling();
    var chatMs = Number(cfg.POLL_CHAT_MS) || 28000;
    var instructionMs = Number(cfg.POLL_INSTRUCTION_MS) || 25000;
    state.chatTimer = window.setInterval(function () {
      if (document.hidden || state.tab !== "chat") return;
      refresh();
    }, chatMs);
    state.instructionTimer = window.setInterval(function () {
      if (document.hidden || state.tab !== "instruction") return;
      refresh();
    }, instructionMs);
  }

  function stopPolling() {
    if (state.chatTimer) window.clearInterval(state.chatTimer);
    if (state.instructionTimer) window.clearInterval(state.instructionTimer);
    state.chatTimer = null;
    state.instructionTimer = null;
  }

  /* ---------- misc UI ---------- */
  function autosize(element) {
    element.style.height = "auto";
    element.style.height = Math.min(element.scrollHeight, 120) + "px";
  }

  function tidy(shouldHide) {
    state.hidden = shouldHide;
    $("thread").hidden = shouldHide;
    $("tidyNote").hidden = !shouldHide;
    $("tidyButton").hidden = shouldHide;
    if (!shouldHide) {
      state.firstRender = true;
      renderThread();
      scrollToBottom();
    }
  }

  function bind() {
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (button) {
      button.addEventListener("click", function () {
        setTab(button.dataset.tab);
        if (button.dataset.tab === "chat") refresh();
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll(".mode"), function (button) {
      button.addEventListener("click", function () { setMode(button.dataset.mode); });
    });

    Array.prototype.forEach.call(document.querySelectorAll(".turn"), function (button) {
      button.addEventListener("click", function () { setTurns(Number(button.dataset.turns)); });
    });

    Array.prototype.forEach.call(document.querySelectorAll("[data-chat-target]"), function (button) {
      button.addEventListener("click", function () {
        state.chatTarget = button.dataset.chatTarget;
        applyMode();
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll("#targetSelect .seg"), function (button) {
      button.addEventListener("click", function () {
        state.instructionTarget = button.dataset.target;
        Array.prototype.forEach.call(document.querySelectorAll("#targetSelect .seg"), function (other) {
          other.classList.toggle("is-active", other === button);
        });
      });
    });

    $("chatSend").addEventListener("click", sendChat);
    $("instructionSend").addEventListener("click", sendInstruction);
    $("logoutButton").addEventListener("click", function () { signOut(""); });
    $("devLoginButton").addEventListener("click", devLogin);
    $("tidyButton").addEventListener("click", function () { tidy(true); });
    $("restoreButton").addEventListener("click", function () { tidy(false); });

    ["chatInput", "instructionInput"].forEach(function (id) {
      var input = $(id);
      input.addEventListener("input", function () { autosize(input); });
      input.addEventListener("keydown", function (event) {
        var finePointer = window.matchMedia && window.matchMedia("(pointer: fine)").matches;
        if (event.key === "Enter" && !event.shiftKey && finePointer) {
          event.preventDefault();
          if (id === "chatInput") sendChat(); else sendInstruction();
        }
      });
    });

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && state.session) refresh();
    });
  }

  function boot() {
    var savedMode = safeGet(MODE_KEY);
    if (savedMode === "once" || savedMode === "meeting") state.mode = savedMode;
    var savedTurns = Number(safeGet(TURNS_KEY));
    if ([4, 8, 12].indexOf(savedTurns) !== -1) state.turns = savedTurns;

    bind();
    state.session = loadSession();
    if (state.session) {
      showWorkspace();
    } else {
      showLogin("");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
