(function () {
  "use strict";

  var root = typeof self !== "undefined" ? self : window;
  var Byron = root.Byron = root.Byron || {};

  // The description on every listing, exactly as written. {payment} is the
  // monthly payment you type in Torque CRM (from your grid); that line is left
  // out when there's none. {accessories} is the unit's accessories and total
  // as equipped (from Torque CRM), left out when it has none.
  // Less is more: the hook in the first two lines (what buyers see before
  // "See more"), the details underneath. Torque CRM normally sends its own
  // description (same layout); this is the fallback.
  var description = [
    "NO DEALER FEES · Est. monthly payments of {payment}* · In stock in Florence",
    "Message me for out-the-door price.",
    "",
    "{accessories}",
    "",
    "Byron Green · Shoals Outdoor Sports",
    "",
    "*With approved credit. Estimated payment; actual rate, term, down payment and payment depend on credit approval."
  ].join("\n");

  /** The description for one unit: its monthly payment and accessories filled in. */
  function describe(payment, accessories) {
    var p = Number(payment);
    var lines = description.split("\n");
    if (!(p > 0)) {
      // No payment: none in the hook, and no disclosure for it.
      lines = lines.map(function (l) { return l.replace(" · Est. monthly payments of {payment}*", ""); });
      var d = lines.findIndex(function (l) { return l.indexOf("*With approved credit") === 0; });
      if (d > 0) lines.splice(d - 1, 2);
    }
    var block = String(accessories || "").trim();
    var at = lines.indexOf("{accessories}");
    if (!block) lines.splice(at, lines[at + 1] === "" ? 2 : 1);
    return lines.join("\n").replace("{payment}", p > 0 ? money(p) : "").replace("{accessories}", function () { return block; });
  }

  /** $100, $99.50, $1,250: the payment exactly as typed. */
  function money(p) {
    var whole = Math.abs(p - Math.round(p)) < 0.005;
    return "$" + (whole ? Math.round(p).toLocaleString("en-US") : p.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  }

  /**
   * The unit's color (as the website names it: "Stealth Gray", "Sage Green",
   * "Sunset Red"…) as Facebook's plain color choices, best first. [] when
   * there's no telling (you pick it on Facebook).
   */
  var COLOR_WORDS = [
    [/black|onyx/i, ["Black"]],
    [/white|pearl white/i, ["White", "Off white"]],
    [/silver/i, ["Silver", "Gray", "Grey"]],
    [/gr[ae]y|charcoal|titanium|graphite|gunmetal|slate/i, ["Gray", "Grey", "Charcoal"]],
    [/red|crimson|cherry|burgundy|maroon/i, ["Red", "Burgundy"]],
    [/blue|navy|cobalt|teal|labyrinth/i, ["Blue", "Turquoise"]],
    [/green|sage|olive|army|camo|forest|treeline/i, ["Green"]],
    [/orange|lava|copper/i, ["Orange"]],
    [/yellow/i, ["Yellow", "Gold"]],
    [/tan|sand|desert|khaki|beige|cream/i, ["Tan", "Beige"]],
    [/brown|bronze|mocha/i, ["Brown"]],
    [/gold/i, ["Gold", "Yellow"]],
    [/purple|plum|violet/i, ["Purple"]],
    [/pink/i, ["Pink"]]
  ];
  function fbColors(color) {
    var c = String(color || "");
    for (var i = 0; i < COLOR_WORDS.length; i += 1) if (COLOR_WORDS[i][0].test(c)) return COLOR_WORDS[i][1];
    return [];
  }

  /** Fuel type choices for a unit, best first (electric for the Kinetic and other EVs). */
  function fuelTypes(title) {
    return /kinetic|electric|\bev\b/i.test(String(title || "")) ? ["Electric"] : ["Gasoline", "Gas", "Petrol"];
  }

  Byron.constants = {
    FACEBOOK_CREATE_URL: "https://www.facebook.com/marketplace/create/vehicle",
    DESCRIPTION: description,
    describe: describe,
    LOCATION: "Florence, Alabama",
    VEHICLE_TYPE: "Powersport",
    // Facebook's color lists only have plain colors; the seats on these are black.
    INTERIOR_COLOR: "Black",
    fbColors: fbColors,
    fuelTypes: fuelTypes,
    // Facebook takes up to 20 photos on a vehicle listing.
    MAX_PHOTOS: 20,
    // Where Torque CRM runs (the only pages allowed to start a listing).
    CRM_ORIGINS: ["https://torque-crm.byrongreen2012.workers.dev", "http://127.0.0.1:8788", "http://localhost:5180"],
    // Photo hosts (the dealer's DX1 image servers).
    PHOTO_HOST: /(^|\.)dx1app\.com$/i,
    LISTING_STATE_KEY: "torqueMarketplaceListing",
    // Every unit sent to Facebook (id → when, title), so Torque CRM can mark it Listed.
    LISTED_KEY: "torqueListedUnits",
    VERSION: "0.17.0",
    // OfferUp: the same unit, photos and description on offerup.com's own posting page.
    OFFERUP: {
      // The posting form opens over OfferUp's home page (Post → Sell an item); offerup.com/post only says "update your app".
      POST_URL: "https://offerup.com/",
      // OfferUp takes fewer photos than Facebook; the first ones you chose are used.
      MAX_PHOTOS: 12,
      ZIP: "35634",
      LISTED_KEY: "torqueOfferUpListed"
    },
    // eBay Motors: a local classified ad from your own eBay account. The listing starts on
    // "What are you selling?"; you pick the category, the form is filled, you click List.
    EBAY: {
      POST_URL: "https://www.ebay.com/sl/prelist/suggest",
      MAX_PHOTOS: 24,
      TITLE_MAX: 80,
      ZIP: "35634",
      LISTED_KEY: "torqueEbayListed"
    },
    // ALL THAT GOES ON THE PHOTOS (0.16.0): Byron's badge (store logo +
    // "Byron Green 256-762-0959") bottom-right and the payment top-left, both
    // see-through so the unit stays the star. Made for Byron's own clean
    // photos; on a dealer photo, a mark that would sit on the store's logo
    // takes the other corner on that side. No Call Byron, no added store logo.
    WATERMARKS: [
      { file: "watermarks/byron-badge.png", width: 0.3, corner: "bottom-right", opacity: 0.6 }
    ],
    // "EST. MONTHLY PAYMENTS OF / $520* / *WITH APPROVED CREDIT": drawn by
    // Torque CRM for each listing (the amount you type), top-left.
    PAYMENT_MARK: { width: 0.3, corner: "top-left", opacity: 0.8 },
    STORE_LOGO_CORNER: "bottom-right",
    // A small grey copy of the store's logo, used to find which corner it's in.
    STORE_LOGO_TEMPLATE: "lib/store-logo.png",
    // The full-colour Shoals Outdoor Sports logo. No longer added to photos
    // (the badge carries it).
    STORE_LOGO: { file: "watermarks/store-logo.png", width: 0.21, portraitWidth: 0.3, margin: 0.03 },
    ADD_STORE_LOGO: false,
    // Instagram: the same listing, posted by Torque (Settings → Instagram). Up to 10 photos;
    // Facebook's copies of your photos come from its image servers (fbcdn.net).
    INSTAGRAM: {
      MAX_PHOTOS: 10,
      FB_PHOTO_HOST: /(^|\.)fbcdn\.net$/i,
      // Copy all: one at a time, a short pause between listings.
      COPY_PAUSE_MS: 3000
    },
  };
})();
