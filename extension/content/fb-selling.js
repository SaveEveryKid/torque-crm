(function () {
  "use strict";

  /*
   * COPY TO INSTAGRAM, for listings you've already posted. On Facebook →
   * Marketplace → Your listings (facebook.com/marketplace/you/selling): a
   * "Copy to Instagram" button on each active listing and one "Copy all to
   * Instagram". On a listing's own page: a "Copy to Instagram" button.
   *
   * Each listing's title, full description and photos are read from its page
   * (background.js opens it in a background tab) and queued in Torque, which
   * posts them to Instagram one at a time (20 minutes apart at most, 15 a
   * day), even after this tab is closed. Listings already on Instagram are
   * skipped. The photos are already watermarked: they're not stamped again.
   * Nothing on Facebook is ever clicked.
   */
  if (window.__torqueSelling) return;
  window.__torqueSelling = true;

  var BLUE = "#1d4ed8";
  var busy = false;

  function send(message) {
    return new Promise(function (resolve) {
      try {
        chrome.runtime.sendMessage(message, function (response) {
          var err = chrome.runtime.lastError;
          resolve(err ? { ok: false, error: err.message } : response || { ok: false, error: "No answer from the extension." });
        });
      } catch (e) {
        resolve({ ok: false, error: "The extension was updated. Reload this page." });
      }
    });
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function button(text, extra) {
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.style.cssText = "cursor:pointer;border:0;border-radius:6px;padding:6px 10px;font:600 12px/1.2 Arial,sans-serif;color:#fff;background:" + BLUE + ";" + (extra || "");
    return b;
  }

  function panel() {
    var p = document.getElementById("torque-ig-panel");
    if (!p) {
      p = document.createElement("div");
      p.id = "torque-ig-panel";
      p.style.cssText = "position:fixed;z-index:2147483646;top:72px;right:16px;max-width:340px;padding:10px 12px;border-radius:10px;background:#111827;color:#fff;font:13px/1.35 Arial,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25);display:flex;flex-direction:column;gap:8px";
      document.documentElement.appendChild(p);
    }
    return p;
  }

  function say(text, error) {
    var p = panel();
    var line = p.querySelector(".torque-ig-msg");
    if (!line) {
      line = document.createElement("div");
      line.className = "torque-ig-msg";
      p.appendChild(line);
    }
    line.textContent = text;
    line.style.color = error ? "#fca5a5" : "#fff";
  }

  /** What Torque said about one listing, in a few words. */
  function outcome(r) {
    if (!r.ok) return { text: r.error || "Didn't work.", error: true };
    var res = r.result || {};
    if (res.duplicate) return { text: "Already on Instagram", skipped: true };
    return { text: "Queued for Instagram ✓" };
  }

  async function copyOne(id, b) {
    if (b) { b.disabled = true; b.textContent = "Reading…"; }
    var r = await send({ type: "IG_COPY", id: id });
    var o = outcome(r);
    if (b) {
      b.textContent = o.error ? "Try again" : o.text;
      b.title = o.error ? o.text : "";
      b.disabled = !o.error;
      b.style.background = o.error ? "#991b1b" : "#166534";
    }
    return o;
  }

  /* ---------- Your listings ---------- */

  var ITEM = /\/marketplace\/item\/(\d+)/;

  /** The listing's card: the biggest box around its link that holds no other listing. */
  function cardOf(link, id) {
    var el = link;
    for (var i = 0; i < 8 && el.parentElement && el.parentElement !== document.body; i += 1) {
      var up = el.parentElement;
      var others = Array.prototype.some.call(up.querySelectorAll('a[href*="/marketplace/item/"]'), function (a) {
        var m = ITEM.exec(a.getAttribute("href") || "");
        return m && m[1] !== id;
      });
      if (others) break;
      el = up;
    }
    return el;
  }

  /** Sold, pending, expired or a draft: not copied. */
  function inactive(card) {
    var text = card.innerText || "";
    if (/Mark as sold/i.test(text)) return false;
    return /\bSold\b|\bPending\b|Mark as available|Relist|Expired|\bDraft\b/.test(text);
  }

  /** The active listings on the page: id → its link. */
  function listings() {
    var out = {};
    document.querySelectorAll('a[href*="/marketplace/item/"]').forEach(function (a) {
      if (a.closest("#torque-ig-panel")) return;
      var m = ITEM.exec(a.getAttribute("href") || "");
      if (!m || out[m[1]]) return;
      var card = cardOf(a, m[1]);
      if (!inactive(card)) out[m[1]] = { link: a, card: card };
    });
    return out;
  }

  function addCardButtons() {
    var found = listings();
    Object.keys(found).forEach(function (id) {
      var card = found[id].card;
      if (card.querySelector(".torque-ig-copy")) return;
      var b = button("Copy to Instagram", "margin:6px 0;display:block");
      b.className = "torque-ig-copy";
      b.dataset.id = id;
      b.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) copyOne(id, b);
      }, true);
      card.appendChild(b);
    });
    return found;
  }

  /** Scrolls down until Facebook has loaded every listing (it loads more as you scroll). */
  async function loadEverything() {
    var last = -1;
    for (var i = 0; i < 25; i += 1) {
      var n = Object.keys(listings()).length;
      if (n === last) break;
      last = n;
      window.scrollTo(0, document.documentElement.scrollHeight);
      await sleep(1500);
    }
    window.scrollTo(0, 0);
  }

  async function copyAll(b) {
    if (busy) return;
    busy = true;
    b.disabled = true;
    try {
      say("Finding all your active listings…");
      await loadEverything();
      var found = addCardButtons();
      var ids = Object.keys(found);
      if (!ids.length) {
        say("No active listings found on this page. Open a listing and use its Copy to Instagram button instead.", true);
        return;
      }
      var check = await send({ type: "IG_CHECK", ids: ids });
      if (!check.ok) {
        say(check.error || "Couldn't reach Torque.", true);
        return;
      }
      var already = (check.result && check.result.posted) || [];
      var todo = ids.filter(function (id) { return already.indexOf(id) === -1; });
      var queued = 0, skipped = already.length, failed = 0;
      for (var i = 0; i < todo.length; i += 1) {
        say("Queuing " + (i + 1) + " of " + todo.length + "… Keep this tab open until it says done (a few minutes). After that, posting carries on without it.");
        var cardButton = found[todo[i]].card.querySelector(".torque-ig-copy");
        var o = await copyOne(todo[i], cardButton);
        if (o.error) failed += 1;
        else if (o.skipped) skipped += 1;
        else queued += 1;
        await sleep(3000);
      }
      say(
        "Done. " + queued + " queued" + (skipped ? ", " + skipped + " already on Instagram (skipped)" : "") + (failed ? ", " + failed + " didn't work (see the red buttons)" : "") +
          ". Torque posts them one every 20 minutes at most, 15 a day. You can close this tab. Progress: Torque → Settings → Instagram.",
        failed > 0
      );
    } finally {
      busy = false;
      b.disabled = false;
    }
  }

  function sellingPage() {
    var p = panel();
    var single = p.querySelector(".torque-ig-one");
    if (single && !busy) p.innerHTML = "";
    if (!p.querySelector(".torque-ig-all")) {
      var b = button("Copy all to Instagram");
      b.className = "torque-ig-all";
      b.addEventListener("click", function () { copyAll(b); });
      p.insertBefore(b, p.firstChild);
      say("Torque: copies listings you've already posted to Instagram, skipping any already there.");
    }
    addCardButtons();
  }

  /* ---------- one listing's page ---------- */

  function itemPage(id) {
    var p = panel();
    var b = p.querySelector(".torque-ig-one");
    if (b && b.dataset.id === id) return;
    p.innerHTML = "";
    b = button("Copy to Instagram");
    b.className = "torque-ig-one";
    b.dataset.id = id;
    b.addEventListener("click", function () {
      if (busy) return;
      busy = true;
      say("Reading this listing and queuing it in Torque…");
      copyOne(id, b).then(function (o) {
        say(o.error ? o.text : o.skipped ? "It's already on Instagram (or queued)." : "Queued. Torque posts it to Instagram within the spacing limits (Settings → Instagram).", o.error);
      }).finally(function () { busy = false; });
    });
    p.appendChild(b);
  }

  /* ---------- Facebook changes pages without reloading: check every second or so ---------- */

  setInterval(function () {
    var path = location.pathname;
    // Not in the background tab the extension opens to read a listing.
    if (document.visibilityState !== "visible" && !document.getElementById("torque-ig-panel")) return;
    if (/^\/marketplace\/you\/selling/.test(path)) return sellingPage();
    var m = /^\/marketplace\/item\/(\d+)/.exec(path);
    if (m) return itemPage(m[1]);
    var p = document.getElementById("torque-ig-panel");
    if (p && !busy) p.remove();
  }, 1200);
})();
