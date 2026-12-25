(function () {
  "use strict";

  var Byron = self.Byron;
  var C = Byron.constants;
  var form = Byron.facebookForm;
  var utils = Byron.utils;
  var activeRunId = null;

  function send(message) {
    return new Promise(function (resolve) {
      chrome.runtime.sendMessage(message, function (response) {
        resolve(response || { ok: false, error: "No answer from the extension." });
      });
    });
  }

  function setStatus(message, error) {
    var panel = document.getElementById("torque-lister-status");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "torque-lister-status";
      panel.style.cssText = "position:fixed;z-index:2147483647;top:16px;right:16px;max-width:360px;padding:12px 14px;border-radius:10px;color:#fff;font:13px/1.35 Arial,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25)";
      document.documentElement.appendChild(panel);
    }
    panel.textContent = "Torque: " + message;
    panel.style.background = error ? "#991b1b" : "#1f2937";
  }

  async function fill(unit) {
    var results = [];
    await form.ensureVehicleMode();
    // Vehicle type first: Facebook shows the right fields after it's chosen.
    results.push(await form.chooseFromDropdown(["Vehicle type"], C.VEHICLE_TYPE));
    // The Year list: picked for you (waits for the field to appear).
    if (unit.year) results.push(await form.chooseFromDropdown(["Year"], unit.year));
    if (unit.make) results.push(await form.setIfPresent(["Make"], unit.make));
    if (unit.model) results.push(await form.setIfPresent(["Model"], unit.model));
    if (unit.price) results.push(await form.setIfPresent(["Price", "Asking price"], String(unit.price)));
    // Vehicle appearance and details: only what the website says; the rest is left for you.
    async function pick(labels, choices) {
      results.push(choices.length ? await form.chooseFromDropdown(labels, choices, 4000) : { field: labels[0], skipped: true });
    }
    await pick(["Body style"], C.bodyStyles(unit.body));
    await pick(["Exterior color"], C.fbColors(unit.color));
    await pick(["Interior color"], C.fbColors(unit.interior));
    await pick(["Fuel type"], C.fuelTypes(unit.fuel, unit.title));
    await pick(["Transmission"], C.transmissions(unit.transmission));
    if (unit.miles > 0) results.push(await form.setIfPresent(["Mileage"], String(unit.miles)));
    else if (form.findControl(["Mileage"])) results.push({ field: "Mileage", skipped: true });
    // The same on every listing: a clean title and excellent condition.
    var title = await form.checkBox(["This vehicle has a clean title", "Clean title"]);
    title.field = "Clean title";
    results.push(title);
    await pick(["Vehicle condition"], [C.CONDITION]);
    // Location: typed in and the right town clicked in Facebook's suggestions.
    var loc = await form.chooseFromTypeahead(["Location", "Item location"], C.LOCATION);
    loc.field = "Location";
    results.push(loc);
    // Close any open list before moving on, then type the description once.
    if (document.activeElement && typeof document.activeElement.blur === "function") document.activeElement.blur();
    await utils.sleep(300);
    results.push(await form.setLongText(["Description", "Describe your item"], unit.description || C.DESCRIPTION));
    return results;
  }

  async function photo(index) {
    var response = await send({ type: "GET_PHOTO", index: index });
    if (!response.ok) throw new Error(response.error || "Photo " + (index + 1) + " failed.");
    var binary = atob(response.photo.base64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new File([bytes.buffer], response.photo.filename, { type: response.photo.mime || "image/jpeg" });
  }

  async function run() {
    var response = await send({ type: "GET_LISTING_STATE" });
    if (!response.ok || !response.state) return;
    var state = response.state;
    if (state.target && state.target !== "facebook") return; // an OfferUp listing: not ours
    if (!/\/marketplace\/(?:create|sell)/i.test(location.pathname)) {
      // Facebook sent us elsewhere (usually: not logged in).
      if (Date.now() - new Date(state.createdAt).getTime() < 5 * 60000) {
        setStatus("Facebook didn't open its listing form. Log in to Facebook in this browser, then click List on Facebook in Torque CRM again.", true);
      }
      return;
    }
    if (activeRunId === state.runId) return;
    activeRunId = state.runId;
    try {
      setStatus("waiting for Facebook's form…");
      await form.waitFor(function () {
        return form.findControl(["Vehicle type"]) || form.findControl(["Price"]) || form.findFileInput();
      }, 45000, "Facebook's listing form didn't load. Make sure you're logged in to Facebook.");
      setStatus("filling in " + (state.unit.title || "the unit") + "…");
      var results = await fill(state.unit);
      var files = [];
      for (var i = 0; i < state.unit.photos.length; i += 1) {
        setStatus("adding photo " + (i + 1) + " of " + state.unit.photos.length + "…");
        files.push(await photo(i));
      }
      await form.uploadFiles(files);
      var described = form.findControl(["Description", "Describe your item"]);
      await send({ type: "LISTING_COMPLETE", description: described && typeof described.value === "string" ? described.value : "" });
      watchForPublish();
      var missed = results.filter(function (r) { return r.skipped; }).map(function (r) { return r.field; });
      var loc = results.find(function (r) { return r.field === "Location"; });
      setStatus(
        "draft filled with " + files.length + " photos." +
          (missed.length ? " Fill in by hand: " + missed.join(", ") + "." : "") +
          (loc && loc.picked === false ? " Pick Tuscumbia, Alabama in the location list." : "") +
          " Check everything, then click Next / Publish yourself. When you publish, it's also posted to Instagram."
      );
    } catch (error) {
      setStatus(error && error.message ? error.message : "Stopped.", true);
      activeRunId = null;
    }
  }

  /*
   * INSTAGRAM: when you click Facebook's Publish button for this draft, the
   * same listing goes to Instagram. This only watches for your click; it
   * never clicks anything. The description is the one in the form when you
   * publish (with any changes you made).
   */
  var watching = false;
  var latestDescription = "";

  function readDescription() {
    var box = form.findControl(["Description", "Describe your item"]);
    if (box && typeof box.value === "string" && box.value.trim()) latestDescription = box.value;
  }

  function isPublishButton(el) {
    var button = el && el.closest ? el.closest('[role="button"], button') : null;
    if (!button || button.closest("#torque-lister-status")) return null;
    var label = (button.getAttribute("aria-label") || button.innerText || "").trim();
    return /^publish$/i.test(label) ? button : null;
  }

  function publishButtonShowing() {
    return Array.prototype.some.call(document.querySelectorAll('[role="button"], button'), function (b) {
      var label = (b.getAttribute("aria-label") || b.innerText || "").trim();
      return /^publish$/i.test(label) && b.getClientRects().length > 0;
    });
  }

  /** After the click: published once Facebook leaves its form (or the Publish button goes), within 25 seconds. */
  async function published(button) {
    var until = Date.now() + 25000;
    while (Date.now() < until) {
      await utils.sleep(500);
      if (!/\/marketplace\/(?:create|sell)/i.test(location.pathname)) return true;
      if (!document.contains(button) && !publishButtonShowing()) return true;
    }
    return false;
  }

  async function onClick(event) {
    var button = isPublishButton(event.target);
    if (!button || !watching) return;
    readDescription();
    watching = false;
    if (!(await published(button))) {
      watching = true;
      setStatus("Facebook didn't finish publishing, so nothing went to Instagram yet. It will when your listing publishes.", true);
      return;
    }
    setStatus("published. Posting to Instagram too…");
    var r = await send({ type: "IG_PUBLISHED", description: latestDescription });
    if (r.ok && r.result && r.result.post) {
      var post = r.result.post;
      if (post.status === "published") setStatus("Also posted to Instagram ✓");
      else if (post.status === "failed") setStatus("Instagram didn't take it: " + (post.error || "unknown error") + " Retry in Torque → Settings → Instagram.", true);
      else setStatus("Sent to Instagram. It's still processing; Torque finishes it on its own (Settings → Instagram).");
    } else {
      setStatus("Not posted to Instagram: " + (r.error || "Torque didn't answer.") + " Retry in Torque → Settings → Instagram.", true);
    }
  }

  function watchForPublish() {
    if (watching) return;
    watching = true;
    readDescription();
    // Keep the description as you edit it (Facebook removes the box on its last step).
    document.addEventListener("input", function () { if (watching) readDescription(); }, true);
    setInterval(function () { if (watching) readDescription(); }, 2000);
    document.addEventListener("click", function (e) { onClick(e); }, true);
    document.addEventListener("keydown", function (e) { if (e.key === "Enter") onClick(e); }, true);
  }

  async function start() {
    await run();
    // The page was reloaded after the draft was filled: still watch for Publish while the photos are held.
    if (!watching && /\/marketplace\/(?:create|sell)/i.test(location.pathname)) {
      var hold = await send({ type: "IG_HOLD" });
      if (hold.ok && hold.held) watchForPublish();
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
