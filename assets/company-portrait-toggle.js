const HOVER_REVEAL_PX = 39;
const PRESS_REVEAL_PX = 23;
const PRESS_IN_MS = 150;
const REVEAL_DURATION_MS = 720;

export function initCompanyPortraitToggle(root) {
  if (!root) return;

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let animating = false;
  let pressed = false;
  let keyPressed = false;
  let pressFrameId = 0;
  let revealX = 50;
  let revealY = 50;
  let currentRevealRadius = 0;

  const setRevealVars = (xPercent, yPercent, radiusPx) => {
    currentRevealRadius = radiusPx;
    root.style.setProperty("--portrait-reveal-x", `${xPercent}%`);
    root.style.setProperty("--portrait-reveal-y", `${yPercent}%`);
    root.style.setProperty("--portrait-reveal-r", `${radiusPx}px`);
  };

  const readRevealRadius = () => {
    const parsed = parseFloat(root.style.getPropertyValue("--portrait-reveal-r"));
    return Number.isFinite(parsed) ? parsed : currentRevealRadius;
  };

  const cancelPressAnim = () => {
    if (pressFrameId) cancelAnimationFrame(pressFrameId);
    pressFrameId = 0;
  };

  const animateRevealRadius = (from, to, durationMs, onDone) => {
    cancelPressAnim();
    if (reduceMotion || durationMs <= 0) {
      setRevealVars(revealX, revealY, to);
      onDone?.();
      return;
    }

    const start = performance.now();
    const step = (now) => {
      const progress = Math.min(1, (now - start) / durationMs);
      const eased = 1 - (1 - progress) ** 2;
      setRevealVars(revealX, revealY, from + (to - from) * eased);

      if (progress < 1) {
        pressFrameId = requestAnimationFrame(step);
        return;
      }

      pressFrameId = 0;
      onDone?.();
    };

    pressFrameId = requestAnimationFrame(step);
  };

  const updatePointer = (clientX, clientY, radiusPx = HOVER_REVEAL_PX) => {
    const rect = root.getBoundingClientRect();
    revealX = ((clientX - rect.left) / Math.max(rect.width, 1)) * 100;
    revealY = ((clientY - rect.top) / Math.max(rect.height, 1)) * 100;
    setRevealVars(revealX, revealY, radiusPx);
  };

  const maxRevealRadius = (xPercent, yPercent) => {
    const rect = root.getBoundingClientRect();
    const x = (xPercent / 100) * rect.width;
    const y = (yPercent / 100) * rect.height;
    const corners = [
      [0, 0],
      [rect.width, 0],
      [0, rect.height],
      [rect.width, rect.height],
    ];
    return Math.max(...corners.map(([cx, cy]) => Math.hypot(cx - x, cy - y))) + 24;
  };

  const finishToggle = () => {
    const nextFront = root.dataset.front === "photo" ? "effect" : "photo";
    root.dataset.front = nextFront;
    root.dataset.revealing = "false";
    root.setAttribute("aria-pressed", String(nextFront === "photo"));
    setRevealVars(revealX, revealY, root.dataset.hover === "true" ? HOVER_REVEAL_PX : 0);
    animating = false;
  };

  const animateToggle = () => {
    if (animating) return;
    animating = true;
    root.dataset.revealing = "true";
    root.dataset.hover = "true";

    if (reduceMotion) {
      finishToggle();
      return;
    }

    const startRadius = readRevealRadius() || (root.dataset.hover === "true" ? HOVER_REVEAL_PX : 0);
    const endRadius = maxRevealRadius(revealX, revealY);
    const start = performance.now();

    const step = (now) => {
      const progress = Math.min(1, (now - start) / REVEAL_DURATION_MS);
      const eased = 1 - (1 - progress) ** 3;
      const radius = startRadius + (endRadius - startRadius) * eased;
      setRevealVars(revealX, revealY, radius);

      if (progress < 1) {
        requestAnimationFrame(step);
        return;
      }

      finishToggle();
    };

    requestAnimationFrame(step);
  };

  const beginPress = (clientX, clientY) => {
    if (animating || pressed) return;
    pressed = true;
    root.dataset.pressed = "true";
    root.dataset.hover = "true";
    updatePointer(clientX, clientY, readRevealRadius() || HOVER_REVEAL_PX);
    animateRevealRadius(readRevealRadius(), PRESS_REVEAL_PX, PRESS_IN_MS);
  };

  const endPress = (clientX, clientY, shouldToggle) => {
    if (!pressed) return;
    pressed = false;
    root.dataset.pressed = "false";
    cancelPressAnim();

    if (clientX != null && clientY != null) {
      updatePointer(clientX, clientY, readRevealRadius());
    }

    if (!shouldToggle || animating) {
      setRevealVars(revealX, revealY, root.dataset.hover === "true" ? HOVER_REVEAL_PX : 0);
      return;
    }

    animateToggle();
  };

  root.addEventListener("pointerenter", (event) => {
    if (animating || pressed) return;
    root.dataset.hover = "true";
    updatePointer(event.clientX, event.clientY);
  });

  root.addEventListener("pointermove", (event) => {
    if (animating) return;
    root.dataset.hover = "true";
    updatePointer(
      event.clientX,
      event.clientY,
      pressed ? readRevealRadius() || PRESS_REVEAL_PX : HOVER_REVEAL_PX,
    );
  });

  root.addEventListener("pointerleave", () => {
    if (pressed) return;
    root.dataset.hover = "false";
    if (animating) return;
    setRevealVars(revealX, revealY, 0);
  });

  root.addEventListener("pointerdown", (event) => {
    if (animating || event.button !== 0) return;
    beginPress(event.clientX, event.clientY);
    root.setPointerCapture(event.pointerId);
  });

  root.addEventListener("pointerup", (event) => {
    const shouldToggle = pressed;
    if (root.hasPointerCapture?.(event.pointerId)) {
      root.releasePointerCapture(event.pointerId);
    }
    endPress(event.clientX, event.clientY, shouldToggle);
  });

  root.addEventListener("pointercancel", (event) => {
    if (root.hasPointerCapture?.(event.pointerId)) {
      root.releasePointerCapture(event.pointerId);
    }
    endPress(event.clientX, event.clientY, false);
  });

  root.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (animating || keyPressed) return;
    keyPressed = true;
    revealX = 50;
    revealY = 50;
    beginPress(
      root.getBoundingClientRect().left + root.getBoundingClientRect().width * 0.5,
      root.getBoundingClientRect().top + root.getBoundingClientRect().height * 0.5,
    );
  });

  root.addEventListener("keyup", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (!keyPressed) return;
    keyPressed = false;
    endPress(null, null, true);
  });
}
