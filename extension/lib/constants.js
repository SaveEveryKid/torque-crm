(function () {
  "use strict";

  var root = typeof self !== "undefined" ? self : window;
  var Byron = root.Byron = root.Byron || {};

  // Used only if Torque CRM didn't send a description (it always does: the
  // text you see in the List window).
  var description = "Trade-ins welcome. Message me for details or to set up a test drive!";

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

  /** Facebook's fuel choices for what the website says ("Gasoline Fuel", "Hybrid Fuel"…), best first. */
  function fuelTypes(fuel, title) {
    var t = String(fuel || "") + " " + String(title || "");
    if (/plug.?in|phev|prime\b/i.test(t)) return ["Plug-in hybrid", "Hybrid"];
    if (/hybrid/i.test(t)) return ["Hybrid"];
    if (/diesel/i.test(t)) return ["Diesel"];
    if (/electric|\bbev\b|\bev\b|bz4x/i.test(t)) return ["Electric"];
    if (/flex|e85/i.test(t)) return ["Flex"];
    return /gas|unleaded/i.test(String(fuel || "")) ? ["Gasoline", "Gas", "Petrol"] : [];
  }

  /** Facebook's body style choices for the website's body type; [] when there's no telling. */
  function bodyStyles(body) {
    var b = String(body || "");
    if (/truck|pickup|crew cab|double cab|supercrew|\bcab\b/i.test(b)) return ["Truck"];
    if (/suv|sport utility|crossover/i.test(b)) return ["SUV"];
    if (/minivan/i.test(b)) return ["Minivan"];
    if (/hatch/i.test(b)) return ["Hatchback"];
    if (/wagon/i.test(b)) return ["Wagon"];
    if (/convertible|roadster/i.test(b)) return ["Convertible"];
    if (/coupe/i.test(b)) return ["Coupe"];
    if (/sedan/i.test(b)) return ["Sedan"];
    return [];
  }

  /** Automatic (CVTs too) or manual; [] when the website doesn't say. */
  function transmissions(t) {
    if (/manual/i.test(t || "") && !/auto/i.test(t || "")) return ["Manual transmission", "Manual"];
    return /auto|cvt|variable|dct|dual.?clutch/i.test(t || "") ? ["Automatic transmission", "Automatic"] : [];
  }

  Byron.constants = {
    FACEBOOK_CREATE_URL: "https://www.facebook.com/marketplace/create/vehicle",
    DESCRIPTION: description,
    LOCATION: "Tuscumbia, Alabama",
    VEHICLE_TYPE: "Car/Truck",
    CONDITION: "Excellent",
    fbColors: fbColors,
    fuelTypes: fuelTypes,
    bodyStyles: bodyStyles,
    transmissions: transmissions,
    // Facebook takes up to 20 photos on a vehicle listing.
    MAX_PHOTOS: 20,
    // Where Torque CRM runs (the only pages allowed to start a listing).
    CRM_ORIGINS: ["https://torque-crm.byrongreen2012.workers.dev", "http://127.0.0.1:8788", "http://localhost:5180"],
    // Photo hosts (the dealer's image servers).
    PHOTO_HOST: /(^|\.)(carscommerce\.inc|dealerinspire\.com|setoyota\.com|toyota\.com)$/i,
    LISTING_STATE_KEY: "torqueMarketplaceListing",
    // Every unit sent to Facebook (id → when, title), so Torque CRM can mark it Listed.
    LISTED_KEY: "torqueListedUnits",
    VERSION: "0.18.3",
    // OfferUp: the same unit, photos and description on offerup.com's own posting page.
    OFFERUP: {
      // The posting form opens over OfferUp's home page (Post → Sell an item); offerup.com/post only says "update your app".
      POST_URL: "https://offerup.com/",
      // OfferUp takes fewer photos than Facebook; the first ones you chose are used.
      MAX_PHOTOS: 12,
      ZIP: "35674",
      LISTED_KEY: "torqueOfferUpListed"
    },
    // eBay Motors: a local classified ad from your own eBay account. The listing starts on
    // "What are you selling?"; you pick the category, the form is filled, you click List.
    EBAY: {
      POST_URL: "https://www.ebay.com/sl/prelist/suggest",
      MAX_PHOTOS: 24,
      TITLE_MAX: 80,
      ZIP: "35674",
      LISTED_KEY: "torqueEbayListed"
    },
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
