(function () {
  "use strict";
  const preferenceStore = "arcforge_privacy_v1";
  const revision = "2027.1.1";
  // The Worker revision is the API contract. Reconfirm only a changed purpose.
  const originalNotice = "2027.1.1";
  const notices = { analytics: originalNotice, marketing: "2027.1.3" };
  function needsReview(value, purpose) {
    return value?.[purpose] === true &&
      (value.notices?.[purpose] ?? originalNotice) !== notices[purpose];
  }
  const gpc = () => navigator.globalPrivacyControl === true;
  const off = { analytics: false, marketing: false };
  const fields = ["utm_source", "utm_medium", "utm_campaign", "ref"];
  const details = document.getElementById("privacy-details");
  const panel = document.createElement("section");
  panel.setAttribute("aria-label", "Privacy settings");
  panel.className = details ? "af-privacy af-inline" : "af-privacy af-corner-frame";
  panel.innerHTML = details ? `
    <label>
      <input type="checkbox" name="analytics">
      <span><strong>Analytics</strong></span>
    </label>
    <label>
      <input type="checkbox" name="marketing">
      <span><strong>Marketing</strong></span>
    </label>
    <div class="af-actions">
      <button type="button" data-pick="no">Reject optional</button>
      <button type="button" data-pick="yes">Accept all</button>
      <button type="button" data-pick="custom">Save choices</button>
    </div>
    <p role="status"></p>` : `
    <button type="button" class="af-dismiss" aria-label="Close privacy settings">×</button>
    <div class="af-intro"><h2>Privacy settings</h2></div>
    <a class="af-settings" href="/legal/choices#privacy-details">Privacy details</a>
    <div class="af-actions"><button type="button" data-pick="no">Reject optional</button><button type="button" data-pick="yes">Accept all</button></div>
    <p role="status"></p>`;
  const analytics = panel.querySelector('[name="analytics"]');
  const marketing = panel.querySelector('[name="marketing"]');
  const message = panel.querySelector('[role="status"]');
  if (details) {
    // Keep the published explanations in the page when JavaScript is off.
    const prose = details.querySelector(".oc-prose");
    const rows = [analytics, marketing].map(input => {
      const paragraph = Array.from(details.querySelectorAll("p")).find(p =>
        p.firstElementChild?.tagName === "STRONG" &&
        p.firstElementChild.textContent.trim().toLowerCase() === input.name + ".");
      return { input, paragraph };
    });
    if (prose && rows.every(row => row.paragraph)) {
      rows[0].paragraph.before(panel);
      for (const { input, paragraph } of rows) {
        paragraph.firstElementChild.remove();
        paragraph.id = "af-description-" + input.name;
        input.setAttribute("aria-describedby", paragraph.id);
        input.closest("label").after(paragraph);
      }
    } else {
      (prose || details).append(panel);
    }
  } else {
    panel.classList.add("af-drawer");
    if (document.readyState !== "complete") {
      panel.classList.add("af-waiting");
      window.addEventListener("load", () => panel.classList.remove("af-waiting"), { once: true });
    }
    document.body.append(panel);
    // Dismiss for this page only. Closing makes no choice.
    panel.querySelector(".af-dismiss").addEventListener("click", () => { panel.hidden = true; });
    // Keep focused links above the overlay without changing page layout.
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => {
      const height = panel.offsetHeight;
      const reserve = height && getComputedStyle(panel).position === "fixed";
      document.documentElement.style.setProperty("--af-drawer-space", reserve ? (height + 12) + "px" : "0px");
    }).observe(panel);
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && !panel.hidden) panel.hidden = true;
    });
  }

  // Only this browser's current, unexpired choice can enable optional data.
  function saved() {
    try {
      const value = JSON.parse(localStorage.getItem(preferenceStore));
      if (value?.revision === revision && value.expires > Date.now()) return value;
      if (value) localStorage.removeItem(preferenceStore);
      if (localStorage.getItem("arcforge_tracking") === "off") return off;
    } catch { return off; }
    return null;
  }
  let blocked = false;
  function active() {
    if (blocked) return off;
    const value = saved();
    if (gpc() || !value?.id || value.pending) return off;
    return {
      id: value.id,
      analytics: value.analytics === true && !needsReview(value, "analytics"),
      marketing: value.marketing === true && !needsReview(value, "marketing")
    };
  }
  function clearCampaign() {
    try {
      for (const k of [...fields, "utm_term", "utm_content", "fbclid", "gclid", "msclkid", "campaign"]) {
        sessionStorage.removeItem("arcforge_" + k);
      }
    } catch { /* No storage means no attribution. */ }
  }
  function display() {
    const current = active();
    if (details) {
      analytics.checked = !!current.analytics;
      marketing.checked = !!current.marketing;
    }
    if (!current.marketing) clearCampaign();
    const value = saved();
    const review = Object.keys(notices).some(key => needsReview(value, key));
    panel.hidden = !details && (gpc() || (!!value && !value.pending && !blocked && !review));
    if (gpc()) {
      for (const input of panel.querySelectorAll("input,button")) input.disabled = true;
      message.textContent = "Your browser sends Global Privacy Control. Both settings are off.";
    }
  }
  async function post(path, body) {
    const result = await fetch(path, {
      method: "POST", credentials: "omit", referrerPolicy: "origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, revision })
    });
    if (!result.ok) throw Object.assign(new Error("Choice unavailable"), { status: result.status });
    return result.json();
  }
  function campaign(current) {
    if (!current.marketing) return {};
    try {
      const params = new URLSearchParams(location.search);
      const values = {};
      for (const name of fields) {
        const value = params.get(name);
        if (value && /^[A-Za-z0-9_-]{1,64}$/.test(value)) values[name] = value;
      }
      if (Object.keys(values).length) {
        sessionStorage.setItem("arcforge_campaign", JSON.stringify({ id: current.id, values }));
      }
      const item = JSON.parse(sessionStorage.getItem("arcforge_campaign"));
      return item?.id === current.id ? item.values : {};
    } catch { return {}; }
  }
  window.arcForgeFormHeaders = function (data) {
    const current = active();
    const headers = { "Content-Type": "application/json" };
    if (current.marketing) {
      Object.assign(data, campaign(current));
      headers["X-Arc-Choice"] = current.id;
    }
    return headers;
  };
  // Only send paths accepted by the website Worker.
  const countedPaths = new Set(["/", "/pricing", "/message", "/setup", "/legal", "/privacy", "/terms", "/legal/choices"]);
  let counted = false;
  function visit() {
    const current = active();
    campaign(current);
    if (current.analytics && !counted && countedPaths.has(location.pathname)) {
      counted = true;
      post("/privacy/view", { id: current.id, path: location.pathname }).catch(() => {});
    }
  }
  let saving = false;
  async function save(a, m) {
    if (saving || gpc()) return;
    saving = true;
    blocked = true;
    const prior = saved();
    const id = prior?.id;
    const expires = Date.now() + 180 * 86400000;
    const pending = JSON.stringify({ ...off, revision, expires, id, pending: true });
    try {
      localStorage.setItem(preferenceStore, pending);
      localStorage.removeItem("arcforge_tracking");
      if (!m) clearCampaign();
      const result = !a && !m && !id ? { ...off, expires, revision } :
        await post("/privacy/choices", { id, analytics: a, marketing: m });
      if (localStorage.getItem(preferenceStore) !== pending) return;
      if ((a || m) && (!result.id || result.revision !== revision)) throw new Error();
      localStorage.setItem(preferenceStore, JSON.stringify({ ...result, notices }));
      blocked = false;
      message.textContent = "Your choices are saved.";
      display();
      visit();
    } catch (error) {
      try {
        if (error.status === 409 && localStorage.getItem(preferenceStore) === pending) localStorage.removeItem(preferenceStore);
        else if (localStorage.getItem(preferenceStore) !== pending && saved()?.id === id) localStorage.removeItem(preferenceStore);
      } catch { /* This page remains blocked when browser storage is unavailable. */ }
      display();
      panel.hidden = false;
      message.textContent = "Optional tracking is off on this page. We could not save your changes. Please try again.";
    } finally {
      saving = false;
    }
  }
  for (const button of panel.querySelectorAll("[data-pick]")) {
    button.addEventListener("click", () => {
      const mode = button.dataset.pick;
      if (mode === "custom") save(analytics.checked, marketing.checked);
      else save(mode === "yes", mode === "yes");
    });
  }
  window.addEventListener("storage", (event) => {
    if (event.key !== preferenceStore && event.key !== null) return;
    if (!saving) blocked = false;
    display();
  });
  window.addEventListener("pageshow", display);
  display();
  visit();
})();
