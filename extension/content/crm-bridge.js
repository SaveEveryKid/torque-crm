(function () {
  "use strict";

  /**
   * Torque CRM ↔ the extension. The CRM page posts
   *   { source: "torque-crm", type: "LIST_ON_MARKETPLACE" | "LIST_ON_OFFERUP" | "LIST_ON_EBAY" | "PING", id, unit }
   * and gets back { source: "torque-lister", id, ok, error?, version? }.
   * It also announces itself, so the CRM knows the extension is installed.
   */
  function reply(id, body) {
    window.postMessage(Object.assign({ source: "torque-lister", id: id }, body), window.location.origin);
  }

  window.addEventListener("message", function (event) {
    if (event.source !== window || event.origin !== window.location.origin) return;
    var m = event.data;
    if (!m || m.source !== "torque-crm") return;
    var type = m.type === "LIST_ON_MARKETPLACE" ? "START_LISTING" : m.type === "LIST_ON_OFFERUP" ? "START_OFFERUP" : m.type === "LIST_ON_EBAY" ? "START_EBAY" : m.type === "PING" ? "PING" : null;
    if (!type) return;
    chrome.runtime.sendMessage({ type: type, unit: m.unit }, function (response) {
      var err = chrome.runtime.lastError;
      reply(m.id, err ? { ok: false, error: err.message } : response || { ok: false, error: "No answer from the extension." });
    });
  });

  /*
   * The other way round: requests from the extension to the Torque page.
   *  - "Save to Torque" on a Facebook chat (content/fb-chat.js → background.js → here):
   *    SAVE_CHAT, answered SAVE_CHAT_RESULT (src/crm/chatLeads.ts).
   *  - Instagram: IG_POST (a listing you just published on Facebook), IG_QUEUE (one
   *    copied from Your listings), IG_CHECK (which are already on Instagram), answered
   *    IG_RESULT (src/crm/instagram.ts).
   * The page says CHAT_READY once you're logged in; until then requests wait (up to 30 seconds).
   */
  var pageReady = false;
  var waiting = [];
  var pending = {};
  var seq = 0;

  window.addEventListener("message", function (event) {
    if (event.source !== window || event.origin !== window.location.origin) return;
    var m = event.data;
    if (!m || m.source !== "torque-crm") return;
    if (m.type === "CHAT_READY") {
      pageReady = true;
      waiting.splice(0).forEach(function (go) { go(); });
    } else if ((m.type === "SAVE_CHAT_RESULT" || m.type === "IG_RESULT") && pending[m.id]) {
      pending[m.id](m);
      delete pending[m.id];
    }
  });

  var KINDS = {
    TORQUE_SAVE_CHAT: { type: "SAVE_CHAT", body: function (msg) { return { lead: msg.lead }; }, ms: 120000, error: "Torque couldn't save it.", login: "Log in to Torque (the tab that just opened), then click Save again." },
    TORQUE_IG: { type: null, body: function (msg) { return msg.payload || {}; }, ms: 300000, error: "Torque couldn't send it to Instagram.", login: "Log in to Torque (the tab that just opened), then try again." }
  };

  chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    var kind = message && KINDS[message.type];
    if (!kind) return false;
    var type = kind.type || (["IG_POST", "IG_QUEUE", "IG_CHECK"].indexOf(message.kind) !== -1 ? message.kind : null);
    if (!type) return false;
    var id = type.toLowerCase() + "-" + Date.now() + "-" + (++seq);
    var done = false;
    var finish = function (body) { if (!done) { done = true; sendResponse(body); } };
    var go = function () {
      pending[id] = function (m) { finish(m.ok ? { ok: true, result: m.result } : { ok: false, error: m.error || kind.error }); };
      window.postMessage(Object.assign({}, kind.body(message), { source: "torque-lister", type: type, id: id }), window.location.origin);
      // Claude can take a little while to write a reply; Instagram a little while to post.
      setTimeout(function () { delete pending[id]; finish({ ok: false, error: "Torque didn't answer in time. Check the Torque tab, then try again." }); }, kind.ms);
    };
    if (pageReady) go();
    else {
      waiting.push(go);
      setTimeout(function () { finish({ ok: false, needsLogin: true, error: kind.login }); }, 30000);
    }
    return true;
  });

  reply(null, { ok: true, type: "READY", version: chrome.runtime.getManifest().version });
})();
