(function () {
  "use strict";

  var root = typeof self !== "undefined" ? self : window;
  var Byron = root.Byron = root.Byron || {};
  // Facebook shrinks photos to 2048 px on the long side anyway.
  var MAX_SIDE = 2048;

  /** The size a photo is saved at: never bigger than it came. */
  function sizeFor(width, height) {
    var scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    return { width: Math.round(width * scale), height: Math.round(height * scale) };
  }

  /** The photo as a JPEG. NOTHING is ever drawn on it: no logo, no badge, no payment. */
  async function plain(bytes, mime, quality) {
    var photo = await createImageBitmap(new Blob([bytes], { type: mime || "image/jpeg" }));
    var size = sizeFor(photo.width, photo.height);
    var canvas = new OffscreenCanvas(size.width, size.height);
    var ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Could not prepare the photo.");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(photo, 0, 0, size.width, size.height);
    photo.close();
    var out = await canvas.convertToBlob({ type: "image/jpeg", quality: quality || 0.92 });
    return { buffer: await out.arrayBuffer(), mime: "image/jpeg", size: size };
  }

  Byron.photo = { plain: plain, sizeFor: sizeFor };
})();
