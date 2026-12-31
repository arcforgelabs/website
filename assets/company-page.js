import { initCompanyFacefield, PORTRAIT_PROFILE_LAYOUT } from "./company-facefield.js?v=627be8ddd4";
import { initCompanyPortraitToggle } from "./company-portrait-toggle.js";

const portraitRoot = document.querySelector("[data-company-portrait]");

const facefield = initCompanyFacefield({
  canvas: document.querySelector("#scene"),
  mount: portraitRoot,
  photoElement: portraitRoot?.querySelector(".company-profile-photo") ?? null,
  portraitFrame: document.querySelector("#portraitFrame"),
  portraitUrl: "/assets/portraits/samuel-effect-cutout.png?v=627be8ddd4",
  photoUrl: "/assets/portraits/samuel-photo-full.png?v=627be8ddd4",
  depthUrl: "/assets/portraits/samuel-effect-cutout-depth.png?v=627be8ddd4",
  detailUrl: "/assets/portraits/samuel-effect-cutout-detail.png?v=627be8ddd4",
  layout: PORTRAIT_PROFILE_LAYOUT,
  portraitAlignPhoto: true,
  objectPosition: { x: 0.5, y: 0.16 },
  transparentScene: true,
  enableBloom: true,
  bloomStrength: 0.26,
  matrixOpacity: 0.42,
  faceOpacity: 0.34,
  pointSize: 0.0075,
  depth: 2.5,
  portraitFov: 18,
  portraitParallax: 0.012,
  glitchIntensity: 0.125,
  threshold: 0.1,
  featureBoost: 0.2,
  sparseness: 0.66,
  sizeJitter: 0.8,
  depthInvert: true,
  requireDetailMaps: true,
});

globalThis.__companyPortrait = facefield;

const PRINCIPLE_CYCLE_MS = 3000;

function initCompanyPrinciples(root) {
  if (!root) return;

  const tabs = [...root.querySelectorAll("[data-principle-option]")];
  const panels = [...root.querySelectorAll("[data-principle-panel]")];
  if (!tabs.length || tabs.length !== panels.length) return;

  root.style.setProperty("--company-principle-cycle", `${PRINCIPLE_CYCLE_MS}ms`);

  const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let activeIndex = 0;
  let cycleTimer = null;

  const restartProgress = (tab) => {
    if (!tab || motionQuery.matches) return;
    tab.classList.remove("is-cycling");
    void tab.offsetWidth;
    tab.classList.add("is-cycling");
  };

  const activate = (index) => {
    activeIndex = index;

    tabs.forEach((tab, tabIndex) => {
      const isActive = tabIndex === index;
      tab.classList.toggle("is-active", isActive);
      tab.classList.toggle("is-cycling", false);
      tab.setAttribute("aria-selected", String(isActive));
      tab.tabIndex = isActive ? 0 : -1;
    });

    panels.forEach((panel, panelIndex) => {
      const isActive = panelIndex === index;
      panel.classList.toggle("is-active", isActive);
      panel.setAttribute("aria-hidden", String(!isActive));
      panel.hidden = !isActive;
    });

    restartProgress(tabs[index]);
  };

  const setCyclePaused = (paused) => {
    root.classList.toggle("is-principles-paused", paused);
  };

  const stopCycle = () => {
    if (cycleTimer !== null) {
      window.clearTimeout(cycleTimer);
      cycleTimer = null;
    }
    setCyclePaused(true);
  };

  const startCycle = () => {
    stopCycle();
    if (motionQuery.matches || tabs.length < 2) return;

    setCyclePaused(false);
    restartProgress(tabs[activeIndex]);

    cycleTimer = window.setTimeout(() => {
      selectPrinciple((activeIndex + 1) % tabs.length);
    }, PRINCIPLE_CYCLE_MS);
  };

  const selectPrinciple = (index) => {
    activate(index);
    startCycle();
  };

  activate(0);
  startCycle();

  motionQuery.addEventListener("change", () => {
    if (motionQuery.matches) {
      stopCycle();
      tabs.forEach((tab) => tab.classList.remove("is-cycling"));
    } else {
      startCycle();
    }
  });

  root.addEventListener("mouseenter", stopCycle);
  root.addEventListener("mouseleave", startCycle);
  root.addEventListener("focusin", stopCycle);
  root.addEventListener("focusout", (event) => {
    if (!root.contains(event.relatedTarget)) {
      startCycle();
    }
  });

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => selectPrinciple(index));
    tab.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectPrinciple(index);
      }
    });

    // Hover support: switch the right panel immediately on mouseenter
    tab.addEventListener("mouseenter", () => {
      activate(index);
    });
  });
}

initCompanyPrinciples(document.querySelector("[data-company-principles]"));
initCompanyPortraitToggle(portraitRoot);
