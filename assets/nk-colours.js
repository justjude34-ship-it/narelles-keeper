/* Narelle's Keeper — soft pastel colour for each medicine.
   Loaded first by app.js; the core calls NKColours.paint() when it draws a medicine card.
   - Every saved medicine gets its own pastel colour (stored on the record as `colour`, e.g. "#a9d6f5").
   - A colour a medicine already has (and is valid and not used by another medicine) is always kept.
   - New medicines take the first palette colour nobody is using. Past the palette, soft pastel hues are
     generated with the golden angle so they stay distinct. No amber, brown or neon: hues stay out of 20–75°. */
!function () {
  var KEY = "nk.medicines.v1";
  // [hue, saturation %, lightness %] — all soft, light pastels that read on the black theme.
  var BASE = [
    [203, 72, 80], // sky blue
    [340, 75, 84], // pink
    [150, 55, 80], // mint
    [262, 65, 85], // lavender
    [7, 85, 86],   // peach pink
    [232, 75, 84], // periwinkle
    [176, 55, 78], // aqua
    [308, 55, 83], // orchid
    [128, 40, 80], // soft sage mint
    [217, 80, 78], // cornflower
    [281, 60, 86], // lilac
    [355, 70, 80], // rose
    [190, 70, 85], // ice cyan
    [247, 70, 82], // blue violet
    [326, 70, 82], // blossom
    [140, 40, 88], // honeydew
    [168, 45, 72], // soft teal
    [350, 85, 90], // blush
    [210, 45, 75], // misty blue
    [270, 45, 78]  // wisteria
  ];
  function hsl(h, s, l) {
    s /= 100; l /= 100;
    var k = function (n) { return (n + h / 30) % 12; };
    var a = s * Math.min(l, 1 - l);
    var f = function (n) { return l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); };
    var x = function (v) { var t = Math.round(v * 255).toString(16); return t.length < 2 ? "0" + t : t; };
    return "#" + x(f(0)) + x(f(8)) + x(f(4));
  }
  function validHex(c) { return typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c); }
  function norm(c) { return String(c).toLowerCase(); }
  // Pastel colour number i (0-based). First BASE.length are hand-picked; the rest are generated.
  function colourAt(i) {
    if (i < BASE.length) return hsl(BASE[i][0], BASE[i][1], BASE[i][2]);
    var k = i - BASE.length + 1;
    var h = 95 + ((k * 137.508) % 250);      // 95–345°: greens, blues, purples, pinks (no amber/brown)
    var l = [82, 87, 78][k % 3];
    var s = [50, 58, 44][(k >> 1) % 3];
    return hsl(Math.round(h), s, l);
  }
  function nextFree(used) {
    for (var i = 0; i < 100000; i++) {
      var c = colourAt(i);
      if (!used[norm(c)]) return c;
    }
    return colourAt(0);
  }
  // Give every medicine in the list a unique valid colour. Returns true if any record changed.
  function ensure(list) {
    var used = {}, changed = false, i, m;
    for (i = 0; i < list.length; i++) {            // keep the first holder of each colour
      m = list[i];
      if (m && validHex(m.colour) && !used[norm(m.colour)]) used[norm(m.colour)] = 1;
      else if (m) m.__needs = 1;
    }
    for (i = 0; i < list.length; i++) {
      m = list[i];
      if (m && m.__needs) {
        delete m.__needs;
        m.colour = nextFree(used);
        used[norm(m.colour)] = 1;
        changed = true;
      }
    }
    return changed;
  }
  function persist(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) {}
  }
  function hexToHsl(hex) {
    var r = parseInt(hex.slice(1, 3), 16) / 255,
        g = parseInt(hex.slice(3, 5), 16) / 255,
        b = parseInt(hex.slice(5, 7), 16) / 255,
        max = Math.max(r, g, b), min = Math.min(r, g, b),
        h = 0, sat = 0, l = (max + min) / 2, d = max - min;
    if (d) {
      sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h *= 60;
    }
    return [h, sat * 100, l * 100];
  }
  // A deeper, still-pastel fill of the same hue, for a taken dose button with dark text.
  function deepen(hex) {
    if (!validHex(hex)) return "#7ec8f0";
    var v = hexToHsl(hex);
    return hsl(Math.round(v[0]), Math.min(68, Math.max(42, v[1] + 4)), Math.max(60, Math.min(68, v[2] - 16)));
  }
  function paint(el, med, list) {
    try {
      if (ensure(list)) persist(list);
      var c = med.colour;
      if (!validHex(c)) return;
      el.style.setProperty("--med-c", c);
      el.style.setProperty("--med-soft", c + "1c");
      el.style.setProperty("--med-deep", deepen(c));
      el.setAttribute("data-med-colour", norm(c));
    } catch (e) {}
  }
  window.NKColours = { paint: paint, ensure: ensure, colourAt: colourAt, deepen: deepen, base: BASE.length };
}();
