(function () {
  "use strict";

  /* Your privacy choices (/legal/choices): an opt-out or a Global Privacy Control signal stops all tracking. */
  function trackingOff() {
    if (window.ARC_FORGE_TRACKING_OFF === true || navigator.globalPrivacyControl === true) {
      return true;
    }
    try {
      return window.localStorage.getItem("arcforge_tracking") === "off";
    } catch (error) {
      return false;
    }
  }

  if (trackingOff()) {
    window.arcForgeTrack = window.arcForgeTrackStandard = function () {};
    window.arcForgeTrackingReady = false;
    return;
  }

  var script = document.currentScript;
  var pixelId = (script && script.getAttribute("data-meta-pixel-id") || window.ARC_FORGE_META_PIXEL_ID || "").trim();
  var hasMetaPixel = /^[0-9]{6,}$/.test(pixelId);
  var attributionKeys = [
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_content",
    "utm_term",
    "fbclid",
    "gclid",
    "msclkid"
  ];

  function pageContext() {
    return {
      page_path: window.location.pathname,
      page_title: document.title,
      hostname: window.location.hostname
    };
  }

  function loadMetaPixel(id) {
    if (!id || window.fbq) {
      return;
    }

    /* Meta Pixel bootstrap, kept in one site-owned file so campaign events stay consistent. */
    !function (f, b, e, v, n, t, s) {
      if (f.fbq) return;
      n = f.fbq = function () {
        n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
      };
      if (!f._fbq) f._fbq = n;
      n.push = n;
      n.loaded = true;
      n.version = "2.0";
      n.queue = [];
      t = b.createElement(e);
      t.async = true;
      t.src = v;
      s = b.getElementsByTagName(e)[0];
      s.parentNode.insertBefore(t, s);
    }(window, document, "script", "https://connect.facebook.net/en_US/fbevents.js");

    window.fbq("init", id);
    window.fbq("track", "PageView");
  }

  function track(eventName, params) {
    var payload = Object.assign({}, pageContext(), params || {});

    window.dispatchEvent(new CustomEvent("arcforge:track", {
      detail: {
        event: eventName,
        params: payload
      }
    }));

    if (window.fbq) {
      window.fbq("trackCustom", eventName, payload);
    }
  }

  function trackStandard(eventName, params) {
    var payload = Object.assign({}, pageContext(), params || {});

    window.dispatchEvent(new CustomEvent("arcforge:track", {
      detail: {
        event: eventName,
        params: payload
      }
    }));

    if (window.fbq) {
      window.fbq("track", eventName, payload);
    }
  }

  function currentAttribution() {
    var source = new URLSearchParams(window.location.search);
    var values = {};

    attributionKeys.forEach(function (key) {
      var value = source.get(key);
      if (value) {
        values[key] = value;
        try {
          window.sessionStorage.setItem("arcforge_" + key, value);
        } catch (error) {
          // Ignore unavailable storage; query-string attribution still works.
        }
      }
    });

    attributionKeys.forEach(function (key) {
      if (values[key]) {
        return;
      }
      try {
        var stored = window.sessionStorage.getItem("arcforge_" + key);
        if (stored) {
          values[key] = stored;
        }
      } catch (error) {
        // Ignore unavailable storage.
      }
    });

    return values;
  }

  function withAttribution(url) {
    var values = currentAttribution();
    if (!Object.keys(values).length) {
      return url;
    }

    try {
      var target = new URL(url, window.location.href);
      Object.keys(values).forEach(function (key) {
        if (!target.searchParams.has(key)) {
          target.searchParams.set(key, values[key]);
        }
      });
      if (!target.searchParams.has("referrer_path")) {
        target.searchParams.set("referrer_path", window.location.pathname);
      }
      return target.toString();
    } catch (error) {
      return url;
    }
  }

  function preserveAttribution() {
    document.querySelectorAll('a[href*="agents.arcforge.au"], a[href^="/#"], a[href^="/agents"], a[href^="/message"]').forEach(function (link) {
      link.href = withAttribution(link.getAttribute("href"));
    });

    document.querySelectorAll('form').forEach(function (form) {
      var attrs = currentAttribution();
      Object.keys(attrs).forEach(function (key) {
        if (form.querySelector('input[name="' + key + '"]')) {
          return;
        }
        var input = document.createElement("input");
        input.type = "hidden";
        input.name = key;
        input.value = attrs[key];
        form.appendChild(input);
      });
      if (!form.querySelector('input[name="referrer_path"]')) {
        var referrer = document.createElement("input");
        referrer.type = "hidden";
        referrer.name = "referrer_path";
        referrer.value = window.location.pathname;
        form.appendChild(referrer);
      }
    });
  }

  function bindEvents() {
    document.addEventListener("click", function (event) {
      var link = event.target.closest && event.target.closest("a[href]");
      if (!link) {
        return;
      }

      var href = link.getAttribute("href") || "";
      var absoluteHref = link.href || href;

      if (href.indexOf("/message") === 0) {
        track("AgentSetupQuoteClick", {
          link_text: (link.textContent || "").trim(),
          destination_url: absoluteHref
        });
      }
    }, { capture: true });

    document.addEventListener("submit", function (event) {
      var form = event.target;
      if (!form || !form.matches || !form.matches("form")) {
        return;
      }

      var topic = form.querySelector('[name="topic"]');
      var offer = form.querySelector('[name="offer"]');
      var sourcePath = form.querySelector('[name="source_path"]');

      track("MessageFormSubmit", {
        topic: topic && topic.value,
        offer: offer && offer.value,
        source_path: sourcePath && sourcePath.value
      });
      trackStandard("Lead", {
        content_name: "Arc Forge message form",
        content_category: "Agent setup enquiry",
        topic: topic && topic.value,
        offer: offer && offer.value
      });
    }, { capture: true });
  }

  if (hasMetaPixel) {
    loadMetaPixel(pixelId);
  }
  window.arcForgeTrack = track;
  window.arcForgeTrackStandard = trackStandard;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      preserveAttribution();
      bindEvents();
    });
  } else {
    preserveAttribution();
    bindEvents();
  }

  window.arcForgeTrackingReady = hasMetaPixel;
})();
