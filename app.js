(() => {
  "use strict";

  const DATA = window.CHECKLIST_DATA;
  const STORAGE_KEY = "fire_staff_checklist_state_v1";

  const defaultState = () => ({
    selectedRoleId: null,
    activeTab: "role", // 'role' | 'emergency' | 'handover'
    showPicker: true,
    selectedEmergencyId: DATA.emergencies[0].id,
    theme: "dark", // 'dark' | 'light'
    fontSize: "normal", // 'normal' | 'xl'
    compact: false,
    filterUndone: false,
    locked: false,
    lineBannerDismissed: false,
    // roleChecks: { [roleId]: { [itemId]: true | number(timestamp) } }
    roleChecks: {},
    // handoverChecks: { [itemId]: true }
    handoverChecks: {},
    handoverUpdatedAt: null,
  });

  let state = loadState();
  let wakeLockSentinel = null;
  let wakeLockEnabled = false;
  let pendingResetTarget = null; // 'role' | 'handover' | null
  let toastTimer = null;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      const merged = { ...defaultState(), ...parsed };
      if (merged.selectedRoleId && !getRoleById(merged.selectedRoleId)) {
        merged.selectedRoleId = null;
        merged.showPicker = true;
      }
      return merged;
    } catch {
      return defaultState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors in restricted browsing modes
    }
  }

  function getRoleById(id) {
    return DATA.roles.find((r) => r.id === id) || null;
  }

  function getRoleChecks(roleId) {
    if (!state.roleChecks[roleId]) {
      state.roleChecks[roleId] = {};
    }
    return state.roleChecks[roleId];
  }

  function formatTimeHHMM(ts) {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  }

  function formatDateYMD(ts) {
    const d = new Date(ts);
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${m}/${day}`;
  }

  function getElapsedMinutes(ts) {
    if (typeof ts !== "number") return null;
    return Math.max(0, Math.floor((Date.now() - ts) / 60000));
  }

  function isItemDone(item, val) {
    if (item.periodicMinutes) return typeof val === "number";
    if (item.recordTime) return typeof val === "number" || val === true;
    return val === true;
  }

  function getRoleStats(role) {
    const checks = state.roleChecks[role.id] || {};
    let done = 0;
    let overdue = 0;
    const total = role.items.length;

    for (const item of role.items) {
      const val = checks[item.id];
      if (item.periodicMinutes) {
        if (typeof val === "number") {
          done += 1;
          const elapsed = getElapsedMinutes(val);
          if (elapsed !== null && elapsed >= item.periodicMinutes) {
            overdue += 1;
          }
        }
      } else if (isItemDone(item, val)) {
        done += 1;
      }
    }
    return { done, total, overdue };
  }

  // -------------------- DOM References --------------------
  const els = {
    html: document.documentElement,
    themeMeta: document.getElementById("theme-color-meta"),
    brandHomeBtn: document.getElementById("brand-home-btn"),
    fontToggleBtn: document.getElementById("font-toggle-btn"),
    themeToggleBtn: document.getElementById("theme-toggle-btn"),
    lineBanner: document.getElementById("line-banner"),
    lineBannerClose: document.getElementById("line-banner-close"),
    lockBanner: document.getElementById("lock-banner"),
    unlockBtn: document.getElementById("unlock-btn"),

    viewPicker: document.getElementById("view-picker"),
    roleGroupsContainer: document.getElementById("role-groups-container"),

    viewRole: document.getElementById("view-role"),
    roleTitle: document.getElementById("role-title"),
    roleCallsign: document.getElementById("role-callsign"),
    roleNote: document.getElementById("role-note"),
    switchRoleBtn: document.getElementById("switch-role-btn"),
    roleProgressText: document.getElementById("role-progress-text"),
    roleOverduePill: document.getElementById("role-overdue-pill"),
    roleProgressFill: document.getElementById("role-progress-fill"),
    filterUndoneBtn: document.getElementById("filter-undone-btn"),
    compactToggleBtn: document.getElementById("compact-toggle-btn"),
    lockToggleBtn: document.getElementById("lock-toggle-btn"),
    wakelockBtn: document.getElementById("wakelock-btn"),
    doctrineToggleBtn: document.getElementById("doctrine-toggle-btn"),
    doctrineArrow: document.getElementById("doctrine-arrow"),
    doctrineBody: document.getElementById("doctrine-body"),
    closedLoopFlow: document.getElementById("closed-loop-flow"),
    fiveQList: document.getElementById("five-q-list"),
    roleChecklistContainer: document.getElementById("role-checklist-container"),
    copyRoleSummaryBtn: document.getElementById("copy-role-summary-btn"),
    resetRoleBtn: document.getElementById("reset-role-btn"),

    viewEmergency: document.getElementById("view-emergency"),
    emgCurrentRoleHint: document.getElementById("emg-current-role-hint"),
    emgSelector: document.getElementById("emg-selector"),
    emgDetailContainer: document.getElementById("emg-detail-container"),

    viewHandover: document.getElementById("view-handover"),
    handoverDateLabel: document.getElementById("handover-date-label"),
    handoverProgressText: document.getElementById("handover-progress-text"),
    handoverLastTime: document.getElementById("handover-last-time"),
    handoverProgressFill: document.getElementById("handover-progress-fill"),
    handoverListContainer: document.getElementById("handover-list-container"),
    copyHandoverSummaryBtn: document.getElementById(
      "copy-handover-summary-btn"
    ),
    resetHandoverBtn: document.getElementById("reset-handover-btn"),

    navTabs: Array.from(document.querySelectorAll(".nav-tab")),
    navRoleLabel: document.getElementById("nav-role-label"),

    confirmModal: document.getElementById("confirm-modal"),
    modalTitle: document.getElementById("modal-title"),
    modalDesc: document.getElementById("modal-desc"),
    modalConfirmBtn: document.getElementById("modal-confirm-btn"),
    modalCancelBtn: document.getElementById("modal-cancel-btn"),
    toast: document.getElementById("toast"),
  };

  // -------------------- Toast & Vibration --------------------
  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.add("hidden");
    }, 2400);
  }

  function subtleVibrate(ms = 18) {
    if (navigator.vibrate) {
      try {
        navigator.vibrate(ms);
      } catch {
        // Ignore
      }
    }
  }

  // -------------------- Theme / Preferences --------------------
  function applyVisualPrefs() {
    els.html.setAttribute("data-theme", state.theme);
    els.html.setAttribute("data-font", state.fontSize);
    els.html.setAttribute("data-compact", String(state.compact));

    const isLight = state.theme === "light";
    els.themeMeta.setAttribute("content", isLight ? "#FFFFFF" : "#0B0F14");
    els.themeToggleBtn.setAttribute("aria-pressed", String(isLight));
    els.themeToggleBtn.textContent = isLight ? "夜間" : "日間";

    const isXl = state.fontSize === "xl";
    els.fontToggleBtn.setAttribute("aria-pressed", String(isXl));
    els.fontToggleBtn.textContent = isXl ? "標準字" : "大字";

    els.filterUndoneBtn.setAttribute("aria-pressed", String(state.filterUndone));
    els.compactToggleBtn.setAttribute("aria-pressed", String(state.compact));
    els.lockToggleBtn.setAttribute("aria-pressed", String(state.locked));
    els.lockToggleBtn.textContent = state.locked
      ? "🔒 已鎖定"
      : "🔒 防誤觸鎖定";
    els.lockBanner.classList.toggle("hidden", !state.locked);

    const role = getRoleById(state.selectedRoleId);
    const accent = role ? role.accent : "#EF4444";
    const accentText = role ? role.accentText : "#FFFFFF";
    els.html.style.setProperty("--role-accent", accent);
    els.html.style.setProperty("--role-accent-text", accentText);

    els.navRoleLabel.textContent = role ? role.shortLabel : "選擇職位";
  }

  // -------------------- LINE In-App Browser Detection --------------------
  function updateLineBanner() {
    const isLineUA = /\bLine\//i.test(navigator.userAgent);
    const params = new URLSearchParams(window.location.search);
    const simulated = params.get("simulate_line") === "1";
    const shouldShow = (isLineUA || simulated) && !state.lineBannerDismissed;
    els.lineBanner.classList.toggle("hidden", !shouldShow);
  }

  // -------------------- Screen Wake Lock --------------------
  async function toggleWakeLock() {
    if (!("wakeLock" in navigator)) {
      showToast("此瀏覽器不支援螢幕常亮，請於手機設定延長休眠");
      return;
    }
    if (wakeLockEnabled) {
      wakeLockEnabled = false;
      if (wakeLockSentinel) {
        try {
          await wakeLockSentinel.release();
        } catch {
          // Ignore
        }
        wakeLockSentinel = null;
      }
      updateWakeLockBtn();
      showToast("已關閉螢幕常亮");
      return;
    }

    try {
      wakeLockSentinel = await navigator.wakeLock.request("screen");
      wakeLockEnabled = true;
      wakeLockSentinel.addEventListener("release", () => {
        wakeLockSentinel = null;
        if (!wakeLockEnabled) updateWakeLockBtn();
      });
      updateWakeLockBtn();
      showToast("已開啟螢幕常亮（請留意電量）");
    } catch {
      wakeLockEnabled = false;
      updateWakeLockBtn();
      showToast("無法啟用螢幕常亮（需 HTTPS 或前景視窗）");
    }
  }

  function updateWakeLockBtn() {
    els.wakelockBtn.setAttribute("aria-pressed", String(wakeLockEnabled));
    els.wakelockBtn.textContent = wakeLockEnabled
      ? "☀️ 常亮中"
      : "☀️ 螢幕常亮";
  }

  // -------------------- Doctrine Banner --------------------
  function renderDoctrineOnce() {
    els.closedLoopFlow.innerHTML = "";
    DATA.meta.closedLoop.forEach((step, idx) => {
      const span = document.createElement("span");
      span.className = "loop-step";
      span.textContent = idx === 0 ? step : `→ ${step}`;
      els.closedLoopFlow.appendChild(span);
    });

    els.fiveQList.innerHTML = "";
    DATA.meta.fiveQuestions.forEach((q) => {
      const li = document.createElement("li");
      li.textContent = q;
      els.fiveQList.appendChild(li);
    });
  }

  // -------------------- Render: Role Picker --------------------
  function renderPicker() {
    els.roleGroupsContainer.innerHTML = "";

    DATA.roleGroups.forEach((group) => {
      const rolesInGroup = DATA.roles.filter((r) => r.group === group.id);
      const wrap = document.createElement("div");
      wrap.className = "role-group";

      const heading = document.createElement("div");
      heading.className = "role-group-label";
      heading.textContent = group.label;
      wrap.appendChild(heading);

      const grid = document.createElement("div");
      grid.className = "role-grid";

      rolesInGroup.forEach((role) => {
        const stats = getRoleStats(role);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "role-card";
        btn.dataset.roleId = role.id;
        btn.style.setProperty("--card-accent", role.accent);
        if (role.id === state.selectedRoleId) {
          btn.classList.add("is-active");
        }

        const top = document.createElement("div");
        top.className = "role-card-name";
        const nameSpan = document.createElement("span");
        nameSpan.textContent = role.name;
        const progSpan = document.createElement("span");
        progSpan.className = "role-card-prog tabular";
        if (stats.overdue > 0) {
          progSpan.classList.add("has-overdue");
          progSpan.textContent = `逾時${stats.overdue}`;
        } else {
          progSpan.textContent = `${stats.done}/${stats.total}`;
        }
        top.appendChild(nameSpan);
        top.appendChild(progSpan);

        const callsign = document.createElement("div");
        callsign.className = "role-card-callsign";
        callsign.textContent = role.callsign;

        btn.appendChild(top);
        btn.appendChild(callsign);
        btn.addEventListener("click", () => {
          state.selectedRoleId = role.id;
          state.showPicker = false;
          state.activeTab = "role";
          saveState();
          subtleVibrate(15);
          renderAll();
          window.scrollTo({ top: 0, behavior: "instant" });
        });

        grid.appendChild(btn);
      });

      wrap.appendChild(grid);
      els.roleGroupsContainer.appendChild(wrap);
    });
  }

  // -------------------- Render: Role Checklist --------------------
  function renderRoleView() {
    const role = getRoleById(state.selectedRoleId);
    if (!role) return;

    const checks = getRoleChecks(role.id);
    const stats = getRoleStats(role);

    els.roleTitle.textContent = role.name;
    els.roleCallsign.textContent = role.callsign;
    els.roleNote.textContent = role.note;
    els.roleProgressText.textContent = `${stats.done} / ${stats.total} 完成`;
    const pct = stats.total > 0 ? Math.round((stats.done / stats.total) * 100) : 0;
    els.roleProgressFill.style.width = `${pct}%`;

    if (stats.overdue > 0) {
      els.roleOverduePill.textContent = `⚠ ${stats.overdue} 項週期逾時`;
      els.roleOverduePill.classList.remove("hidden");
    } else {
      els.roleOverduePill.classList.add("hidden");
    }

    // Group items by step preserving order
    const stepMap = new Map();
    for (const item of role.items) {
      if (!stepMap.has(item.step)) stepMap.set(item.step, []);
      stepMap.get(item.step).push(item);
    }

    els.roleChecklistContainer.innerHTML = "";
    let visibleCount = 0;

    for (const [stepName, items] of stepMap.entries()) {
      const filteredItems = items.filter((item) => {
        if (!state.filterUndone) return true;
        const val = checks[item.id];
        if (item.periodicMinutes) {
          if (typeof val !== "number") return true;
          const elapsed = getElapsedMinutes(val);
          return elapsed !== null && elapsed >= item.periodicMinutes;
        }
        return !isItemDone(item, val);
      });

      if (filteredItems.length === 0) continue;
      visibleCount += filteredItems.length;

      const section = document.createElement("div");
      section.className = "step-section";

      const stepDone = items.filter((it) => isItemDone(it, checks[it.id])).length;

      const header = document.createElement("div");
      header.className = "step-header";
      const hTitle = document.createElement("span");
      hTitle.textContent = stepName;
      const hCount = document.createElement("span");
      hCount.className = "step-count tabular";
      hCount.textContent = `${stepDone}/${items.length}`;
      header.appendChild(hTitle);
      header.appendChild(hCount);
      section.appendChild(header);

      const list = document.createElement("div");
      list.className = "item-list";

      filteredItems.forEach((item) => {
        list.appendChild(buildChecklistCard(role.id, item, checks[item.id]));
      });

      section.appendChild(list);
      els.roleChecklistContainer.appendChild(section);
    }

    if (visibleCount === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "目前無未完成或逾時項目（可關閉「僅看未完成」檢視全部）";
      els.roleChecklistContainer.appendChild(empty);
    }
  }

  function buildChecklistCard(roleId, item, value) {
    const isPeriodic = Boolean(item.periodicMinutes);
    const isTimed = Boolean(item.recordTime) && !isPeriodic;
    const isChecked = isItemDone(item, value);
    const elapsed = isPeriodic ? getElapsedMinutes(value) : null;
    const isOverdue =
      isPeriodic && elapsed !== null && elapsed >= item.periodicMinutes;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "check-card";
    btn.dataset.itemId = item.id;
    btn.disabled = state.locked;
    btn.setAttribute("aria-pressed", String(isChecked));

    if (item.aar) btn.classList.add("is-aar");
    if (isPeriodic) btn.classList.add("is-periodic");
    if (isChecked) btn.classList.add("is-done");
    if (isOverdue) btn.classList.add("is-overdue");

    // Checkbox / Periodic indicator
    const box = document.createElement("span");
    box.className = "check-box";
    box.setAttribute("aria-hidden", "true");
    if (isPeriodic) {
      box.textContent = isOverdue ? "!" : isChecked ? "✓" : "↻";
    } else if (isChecked) {
      box.innerHTML =
        '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
    }
    btn.appendChild(box);

    // Body
    const body = document.createElement("div");
    body.className = "item-body";

    const badges = document.createElement("div");
    badges.className = "item-badges";

    const dutyBadge = document.createElement("span");
    dutyBadge.className =
      item.duty === "主辦" || item.duty === "必檢"
        ? "badge badge-duty-main"
        : "badge badge-duty-sub";
    dutyBadge.textContent = item.duty;
    badges.appendChild(dutyBadge);

    if (item.aar) {
      const aarBadge = document.createElement("span");
      aarBadge.className = "badge badge-aar";
      aarBadge.textContent = "AAR重點";
      badges.appendChild(aarBadge);
    }

    if (isPeriodic) {
      const perBadge = document.createElement("span");
      perBadge.className = isOverdue
        ? "badge badge-overdue"
        : "badge badge-periodic";
      perBadge.textContent = isOverdue
        ? `逾時（每${item.periodicMinutes}分）`
        : `🔁 每${item.periodicMinutes}分`;
      badges.appendChild(perBadge);
    } else if (isTimed) {
      const timeBadge = document.createElement("span");
      if (isChecked && typeof value === "number") {
        timeBadge.className = "badge badge-time tabular";
        timeBadge.textContent = `✓ ${formatTimeHHMM(value)}`;
      } else {
        timeBadge.className = "badge badge-time-hint";
        timeBadge.textContent = "⏱ 記時";
      }
      badges.appendChild(timeBadge);
    }

    body.appendChild(badges);

    const title = document.createElement("div");
    title.className = "item-title";
    title.textContent = item.title;
    body.appendChild(title);

    if (item.sub) {
      const sub = document.createElement("div");
      sub.className = "item-sub";
      sub.textContent = item.sub;
      body.appendChild(sub);
    }

    if (isPeriodic) {
      const status = document.createElement("div");
      status.className = "periodic-status tabular";
      const left = document.createElement("span");
      const right = document.createElement("span");
      right.className = "periodic-cta";

      if (!isChecked) {
        left.textContent = "尚未開始簽核";
        right.textContent = "點擊記錄本次時間";
      } else if (isOverdue) {
        left.textContent = `上次 ${formatTimeHHMM(value)}｜已過 ${elapsed} 分`;
        right.textContent = "點擊重新確認";
      } else {
        left.textContent = `上次 ${formatTimeHHMM(value)}｜已過 ${elapsed} 分`;
        right.textContent = "點擊更新時間";
      }
      status.appendChild(left);
      status.appendChild(right);
      body.appendChild(status);
    }

    btn.appendChild(body);

    btn.addEventListener("click", () => {
      if (state.locked) return;
      const checks = getRoleChecks(roleId);
      if (isPeriodic) {
        const now = Date.now();
        checks[item.id] = now;
        saveState();
        subtleVibrate(22);
        showToast(`已記錄 ${formatTimeHHMM(now)}：${item.title}`);
      } else if (isTimed) {
        if (isItemDone(item, checks[item.id])) {
          delete checks[item.id];
          saveState();
          subtleVibrate(15);
        } else {
          const now = Date.now();
          checks[item.id] = now;
          saveState();
          subtleVibrate(18);
        }
      } else {
        checks[item.id] = !checks[item.id];
        saveState();
        subtleVibrate(15);
      }
      renderRoleView();
    });

    return btn;
  }

  // -------------------- Render: Emergency View --------------------
  function renderEmergencyView() {
    const currentRole = getRoleById(state.selectedRoleId);
    els.emgCurrentRoleHint.textContent = currentRole
      ? `已高亮：${currentRole.shortLabel}`
      : "未選職位（顯示全體）";

    els.emgSelector.innerHTML = "";
    DATA.emergencies.forEach((emg) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "emg-chip";
      btn.dataset.emgId = emg.id;
      if (emg.id === state.selectedEmergencyId) {
        btn.classList.add("is-selected");
      }
      btn.textContent = `[${emg.tag}] ${emg.title}`;
      btn.addEventListener("click", () => {
        state.selectedEmergencyId = emg.id;
        saveState();
        subtleVibrate(15);
        renderEmergencyView();
      });
      els.emgSelector.appendChild(btn);
    });

    const selected =
      DATA.emergencies.find((e) => e.id === state.selectedEmergencyId) ||
      DATA.emergencies[0];

    els.emgDetailContainer.innerHTML = "";
    const card = document.createElement("div");
    card.className = "emg-detail-card";

    const h2 = document.createElement("h2");
    h2.className = "emg-detail-title";
    h2.textContent = selected.title;
    card.appendChild(h2);

    const trig = document.createElement("p");
    trig.className = "emg-detail-trigger";
    trig.textContent = `觸發情境：${selected.trigger}`;
    card.appendChild(trig);

    // Sort so current user's role appears at the very top
    const sortedActions = [...selected.actions].sort((a, b) => {
      const aMine = currentRole && a.roleIds.includes(currentRole.id) ? 1 : 0;
      const bMine = currentRole && b.roleIds.includes(currentRole.id) ? 1 : 0;
      return bMine - aMine;
    });

    const list = document.createElement("div");
    list.className = "emg-action-list";

    sortedActions.forEach((act) => {
      const isMine =
        Boolean(currentRole) && act.roleIds.includes(currentRole.id);
      const box = document.createElement("div");
      box.className = "emg-action";
      if (isMine) box.classList.add("is-mine");

      const head = document.createElement("div");
      head.className = "emg-action-head";

      const tag = document.createElement("span");
      tag.className = "emg-role-tag";
      tag.textContent = act.roleLabel;
      head.appendChild(tag);

      if (isMine) {
        const mine = document.createElement("span");
        mine.className = "mine-pill";
        mine.textContent = "★ 目前職位優先處理";
        head.appendChild(mine);
      }

      const t = document.createElement("div");
      t.className = "emg-action-title";
      t.textContent = act.title;

      const s = document.createElement("div");
      s.className = "emg-action-sub";
      s.textContent = act.sub;

      box.appendChild(head);
      box.appendChild(t);
      box.appendChild(s);
      list.appendChild(box);
    });

    card.appendChild(list);
    els.emgDetailContainer.appendChild(card);
  }

  // -------------------- Render: Handover View --------------------
  function renderHandoverView() {
    els.handoverDateLabel.textContent = `今日 ${formatDateYMD(Date.now())}`;

    const total = DATA.handoverItems.length;
    const done = DATA.handoverItems.filter(
      (i) => state.handoverChecks[i.id] === true
    ).length;

    els.handoverProgressText.textContent = `${done} / ${total} 完成`;
    els.handoverProgressFill.style.width = `${Math.round((done / total) * 100)}%`;
    els.handoverLastTime.textContent = state.handoverUpdatedAt
      ? `更新 ${formatTimeHHMM(state.handoverUpdatedAt)}`
      : "尚未清點";

    els.handoverListContainer.innerHTML = "";
    DATA.handoverItems.forEach((item) => {
      const isChecked = state.handoverChecks[item.id] === true;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "check-card";
      btn.dataset.handoverId = item.id;
      btn.disabled = state.locked;
      btn.setAttribute("aria-pressed", String(isChecked));
      if (isChecked) btn.classList.add("is-done");

      const box = document.createElement("span");
      box.className = "check-box";
      box.setAttribute("aria-hidden", "true");
      if (isChecked) {
        box.innerHTML =
          '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
      }
      btn.appendChild(box);

      const body = document.createElement("div");
      body.className = "item-body";

      const badges = document.createElement("div");
      badges.className = "item-badges";
      const tag = document.createElement("span");
      tag.className = "badge badge-duty-sub";
      tag.textContent = item.tag;
      badges.appendChild(tag);
      body.appendChild(badges);

      const title = document.createElement("div");
      title.className = "item-title";
      title.textContent = item.title;
      body.appendChild(title);

      const sub = document.createElement("div");
      sub.className = "item-sub";
      sub.textContent = item.sub;
      body.appendChild(sub);

      btn.appendChild(body);

      btn.addEventListener("click", () => {
        if (state.locked) return;
        state.handoverChecks[item.id] = !state.handoverChecks[item.id];
        state.handoverUpdatedAt = Date.now();
        saveState();
        subtleVibrate(15);
        renderHandoverView();
      });

      els.handoverListContainer.appendChild(btn);
    });
  }

  // -------------------- Render All Views --------------------
  function renderAll() {
    applyVisualPrefs();
    updateLineBanner();

    els.navTabs.forEach((tab) => {
      tab.classList.toggle("is-active", tab.dataset.tab === state.activeTab);
    });

    const showingPicker =
      state.activeTab === "role" &&
      (state.showPicker || !state.selectedRoleId);
    const showingRole =
      state.activeTab === "role" &&
      !state.showPicker &&
      Boolean(state.selectedRoleId);
    const showingEmergency = state.activeTab === "emergency";
    const showingHandover = state.activeTab === "handover";

    els.viewPicker.classList.toggle("hidden", !showingPicker);
    els.viewRole.classList.toggle("hidden", !showingRole);
    els.viewEmergency.classList.toggle("hidden", !showingEmergency);
    els.viewHandover.classList.toggle("hidden", !showingHandover);

    if (showingPicker) renderPicker();
    if (showingRole) renderRoleView();
    if (showingEmergency) renderEmergencyView();
    if (showingHandover) renderHandoverView();
  }

  // -------------------- Copy Summary --------------------
  function buildRoleSummaryText() {
    const role = getRoleById(state.selectedRoleId);
    if (!role) return "";
    const checks = getRoleChecks(role.id);
    const stats = getRoleStats(role);
    const lines = [
      `【救災幕僚檢核摘要｜${role.name}（${role.callsign}）】`,
      `產出時間：${formatDateYMD(Date.now())} ${formatTimeHHMM(Date.now())}｜進度：${stats.done}/${stats.total}`,
    ];
    const doneLines = [];
    const undoneLines = [];

    role.items.forEach((item) => {
      const val = checks[item.id];
      if (item.periodicMinutes) {
        if (typeof val === "number") {
          const el = getElapsedMinutes(val);
          const warn = el >= item.periodicMinutes ? "【逾時】" : "";
          doneLines.push(
            `↻ ${item.title}（上次 ${formatTimeHHMM(val)}，已過${el}分${warn}）`
          );
        } else {
          undoneLines.push(`□ ${item.title}（週期每${item.periodicMinutes}分未開始）`);
        }
      } else if (item.recordTime && typeof val === "number") {
        doneLines.push(`✓ ${formatTimeHHMM(val)} ${item.title}`);
      } else if (isItemDone(item, val)) {
        doneLines.push(`✓ ${item.title}`);
      } else {
        undoneLines.push(`□ ${item.title}`);
      }
    });

    if (undoneLines.length > 0) {
      lines.push("", "【尚未完成／待追蹤】", ...undoneLines);
    }
    if (doneLines.length > 0) {
      lines.push("", "【已完成／已簽核】", ...doneLines);
    }
    return lines.join("\n");
  }

  function buildHandoverSummaryText() {
    const total = DATA.handoverItems.length;
    const done = DATA.handoverItems.filter(
      (i) => state.handoverChecks[i.id] === true
    ).length;
    const lines = [
      `【大隊幕僚交接班裝備清點｜${formatDateYMD(Date.now())} ${formatTimeHHMM(Date.now())}】`,
      `完成進度：${done}/${total}`,
      "",
    ];
    DATA.handoverItems.forEach((item) => {
      const ok = state.handoverChecks[item.id] === true;
      lines.push(`${ok ? "✓" : "□"} [${item.tag}] ${item.title}`);
    });
    return lines.join("\n");
  }

  async function copyText(text, successMsg) {
    if (!text) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        showToast(successMsg);
        return;
      }
    } catch {
      // Fall back below
    }
    // Fallback for non-HTTPS or restricted clipboard contexts
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      showToast(successMsg);
    } catch {
      showToast("複製失敗，請確認瀏覽器剪貼簿權限");
    }
  }

  // -------------------- Two-Step Reset Modal --------------------
  function openResetModal(target) {
    pendingResetTarget = target;
    if (target === "role") {
      const role = getRoleById(state.selectedRoleId);
      els.modalTitle.textContent = "確認重置本場出勤？";
      els.modalDesc.textContent = `將清空「${role ? role.name : ""}」的所有勾選與週期簽核紀錄（不影響其他職位與交接清點）。`;
      els.modalConfirmBtn.textContent = "確認清空本職位紀錄";
    } else {
      els.modalTitle.textContent = "確認重置本日清點？";
      els.modalDesc.textContent = "將清空 9 項交接班幕僚裝備清點狀態，供下一班重新確認。";
      els.modalConfirmBtn.textContent = "確認清空交接清點";
    }
    els.confirmModal.classList.remove("hidden");
  }

  function closeResetModal() {
    pendingResetTarget = null;
    els.confirmModal.classList.add("hidden");
  }

  // -------------------- Event Wiring --------------------
  els.brandHomeBtn.addEventListener("click", () => {
    state.activeTab = "role";
    state.showPicker = true;
    saveState();
    renderAll();
    window.scrollTo({ top: 0, behavior: "instant" });
  });

  els.switchRoleBtn.addEventListener("click", () => {
    state.showPicker = true;
    saveState();
    renderAll();
    window.scrollTo({ top: 0, behavior: "instant" });
  });

  els.themeToggleBtn.addEventListener("click", () => {
    state.theme = state.theme === "dark" ? "light" : "dark";
    saveState();
    applyVisualPrefs();
  });

  els.fontToggleBtn.addEventListener("click", () => {
    state.fontSize = state.fontSize === "normal" ? "xl" : "normal";
    saveState();
    applyVisualPrefs();
  });

  els.lineBannerClose.addEventListener("click", () => {
    state.lineBannerDismissed = true;
    saveState();
    updateLineBanner();
  });

  els.filterUndoneBtn.addEventListener("click", () => {
    state.filterUndone = !state.filterUndone;
    saveState();
    applyVisualPrefs();
    renderRoleView();
  });

  els.compactToggleBtn.addEventListener("click", () => {
    state.compact = !state.compact;
    saveState();
    applyVisualPrefs();
  });

  els.lockToggleBtn.addEventListener("click", () => {
    state.locked = !state.locked;
    saveState();
    renderAll();
    showToast(state.locked ? "已鎖定畫面防雨滴誤觸" : "已解除鎖定");
  });

  els.unlockBtn.addEventListener("click", () => {
    state.locked = false;
    saveState();
    renderAll();
    showToast("已解除鎖定");
  });

  els.wakelockBtn.addEventListener("click", () => {
    toggleWakeLock();
  });

  els.doctrineToggleBtn.addEventListener("click", () => {
    const expanded =
      els.doctrineToggleBtn.getAttribute("aria-expanded") === "true";
    const next = !expanded;
    els.doctrineToggleBtn.setAttribute("aria-expanded", String(next));
    els.doctrineBody.classList.toggle("hidden", !next);
    els.doctrineArrow.textContent = next ? "收合 ▴" : "展開 ▾";
  });

  els.navTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.dataset.tab;
      if (target === "role" && state.activeTab === "role" && state.selectedRoleId) {
        // Already on role tab: toggle between list and picker if user taps again?
        // Keep stable so rain tap doesn't jump away; user uses "切換職位" button.
        if (state.showPicker) {
          state.showPicker = false;
        }
      } else {
        state.activeTab = target;
      }
      saveState();
      renderAll();
      window.scrollTo({ top: 0, behavior: "instant" });
    });
  });

  els.copyRoleSummaryBtn.addEventListener("click", () => {
    copyText(buildRoleSummaryText(), "已複製本職位交接摘要（可直接貼 LINE）");
  });

  els.resetRoleBtn.addEventListener("click", () => {
    openResetModal("role");
  });

  els.copyHandoverSummaryBtn.addEventListener("click", () => {
    copyText(buildHandoverSummaryText(), "已複製交接清點回報（可直接貼 LINE）");
  });

  els.resetHandoverBtn.addEventListener("click", () => {
    openResetModal("handover");
  });

  els.modalCancelBtn.addEventListener("click", closeResetModal);
  els.confirmModal.addEventListener("click", (e) => {
    if (e.target === els.confirmModal) closeResetModal();
  });

  els.modalConfirmBtn.addEventListener("click", () => {
    if (pendingResetTarget === "role" && state.selectedRoleId) {
      state.roleChecks[state.selectedRoleId] = {};
      state.filterUndone = false;
      saveState();
      closeResetModal();
      renderAll();
      showToast("已重置本職位出勤紀錄");
    } else if (pendingResetTarget === "handover") {
      state.handoverChecks = {};
      state.handoverUpdatedAt = null;
      saveState();
      closeResetModal();
      renderAll();
      showToast("已重置本日交接清點");
    }
  });

  // Periodic elapsed-time refresh (15s while open + instant recalc on wake)
  setInterval(() => {
    if (state.activeTab === "role" && !state.showPicker && state.selectedRoleId) {
      renderRoleView();
    } else if (state.activeTab === "role" && state.showPicker) {
      renderPicker();
    }
  }, 15000);

  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState === "visible") {
      renderAll();
      if (wakeLockEnabled && "wakeLock" in navigator && !wakeLockSentinel) {
        try {
          wakeLockSentinel = await navigator.wakeLock.request("screen");
        } catch {
          // Ignore re-acquire errors
        }
      }
    }
  });

  window.addEventListener("focus", () => {
    renderAll();
  });

  // -------------------- Service Worker Registration --------------------
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {
        // Ignore SW registration failure on unsupported origins
      });
    });
  }

  // -------------------- Init --------------------
  renderDoctrineOnce();
  renderAll();
})();
