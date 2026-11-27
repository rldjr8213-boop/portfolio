/* v5 수사본부 realism layer: seeded procedural textures (Canvas2D → data URL)
   + decorative DOM props (cork board, desk items, lighting). No external files,
   no AI images; official characters/logos untouched. Deterministic for trailer. */
(function (global) {
  "use strict";
  var doc = global.document;

  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function canvas(w, h) {
    var c = doc.createElement("canvas");
    c.width = w; c.height = h;
    return c;
  }
  function speckle(g, w, h, n, r, colors, alpha, R) {
    for (var i = 0; i < n; i++) {
      g.globalAlpha = alpha * (0.4 + R() * 0.6);
      g.fillStyle = colors[(R() * colors.length) | 0];
      var s = r * (0.4 + R());
      g.fillRect(R() * w, R() * h, s, s);
    }
    g.globalAlpha = 1;
  }

  /* ---- textures ---- */
  function woodTex(opts) {
    var w = opts.w || 512, h = opts.h || 512, R = rng(opts.seed || 7);
    var c = canvas(w, h), g = c.getContext("2d");
    var ph = opts.plank || 64;
    for (var y = 0; y < h; y += ph) {
      var shade = (R() - 0.5) * 18;
      g.fillStyle = shift(opts.base, shade);
      g.fillRect(0, y, w, ph);
      /* grain */
      for (var k = 0; k < ph * 0.9; k++) {
        var yy = y + R() * ph;
        var amp = 1 + R() * 3, fr = 0.004 + R() * 0.01, phs = R() * 6.28;
        g.strokeStyle = R() < 0.5 ? opts.dark : opts.light;
        g.globalAlpha = 0.05 + R() * 0.12;
        g.lineWidth = 0.6 + R() * 1.4;
        g.beginPath();
        for (var x = 0; x <= w; x += 8) {
          var yv = yy + Math.sin(x * fr + phs) * amp + Math.sin(x * fr * 3.1 + phs) * amp * 0.3;
          if (x === 0) g.moveTo(x, yv); else g.lineTo(x, yv);
        }
        g.stroke();
      }
      /* knot */
      if (R() < 0.35) {
        var kx = R() * w, ky = y + ph * (0.3 + R() * 0.4);
        for (var r = 9; r > 1; r -= 1.6) {
          g.globalAlpha = 0.12;
          g.strokeStyle = opts.dark;
          g.beginPath(); g.ellipse(kx, ky, r * 2.6, r * 0.8, 0, 0, 6.29); g.stroke();
        }
      }
      g.globalAlpha = 1;
      /* plank seam + end joints */
      g.fillStyle = "rgba(0,0,0,0.45)";
      g.fillRect(0, y, w, 1.5);
      g.fillStyle = "rgba(255,255,255,0.06)";
      g.fillRect(0, y + 1.5, w, 1);
      if (opts.joints) {
        var jx = R() * w;
        g.fillStyle = "rgba(0,0,0,0.35)";
        g.fillRect(jx, y, 1.5, ph);
      }
    }
    return c.toDataURL("image/png");
  }
  function shift(hex, d) {
    var n = parseInt(hex.slice(1), 16);
    var r = Math.max(0, Math.min(255, ((n >> 16) & 255) + d));
    var gg = Math.max(0, Math.min(255, ((n >> 8) & 255) + d));
    var b = Math.max(0, Math.min(255, (n & 255) + d));
    return "rgb(" + (r | 0) + "," + (gg | 0) + "," + (b | 0) + ")";
  }
  function corkTex() {
    var w = 256, h = 256, R = rng(31), c = canvas(w, h), g = c.getContext("2d");
    g.fillStyle = "#b9875a"; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 9000, 2.2, ["#8a5a32", "#d2a274", "#6e4424", "#c99561", "#e2b98a"], 0.55, R);
    speckle(g, w, h, 900, 3.5, ["#4f2f17", "#3c2412"], 0.35, R);
    return c.toDataURL("image/png");
  }
  function plasterTex() {
    var w = 256, h = 256, R = rng(55), c = canvas(w, h), g = c.getContext("2d");
    g.fillStyle = "#4a5a58"; g.fillRect(0, 0, w, h);
    for (var i = 0; i < 70; i++) {
      var x = R() * w, y = R() * h, r = 10 + R() * 40;
      var gr = g.createRadialGradient(x, y, 0, x, y, r);
      var lite = R() < 0.5;
      gr.addColorStop(0, lite ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.05)");
      gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    speckle(g, w, h, 5000, 1, ["#ffffff", "#000000"], 0.05, R);
    return c.toDataURL("image/png");
  }
  function paperTex() {
    var w = 256, h = 256, R = rng(77), c = canvas(w, h), g = c.getContext("2d");
    g.fillStyle = "#fbf7ee"; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 6000, 1, ["#e9dfc8", "#ffffff", "#ddd2b8"], 0.35, R);
    for (var i = 0; i < 160; i++) {
      g.strokeStyle = "rgba(160,140,100,0.07)";
      g.lineWidth = 0.6;
      g.beginPath();
      var x = R() * w, y = R() * h, a = R() * 6.28, l = 4 + R() * 10;
      g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
    return c.toDataURL("image/png");
  }
  function steelTex() {
    var w = 256, h = 128, R = rng(91), c = canvas(w, h), g = c.getContext("2d");
    g.fillStyle = "#7d8790"; g.fillRect(0, 0, w, h);
    for (var y = 0; y < h; y++) {
      g.fillStyle = "rgba(" + (R() < 0.5 ? "255,255,255" : "0,0,0") + "," + (0.02 + R() * 0.05) + ")";
      g.fillRect(0, y, w, 1);
    }
    speckle(g, w, h, 1200, 1, ["#ffffff", "#20262c"], 0.06, R);
    return c.toDataURL("image/png");
  }
  function cityTex() {
    /* night view through a window: generic skyline silhouettes with lit windows */
    var w = 320, h = 360, R = rng(13), c = canvas(w, h), g = c.getContext("2d");
    var sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, "#0b1526"); sky.addColorStop(0.6, "#1d3150"); sky.addColorStop(1, "#3a3a4a");
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    var x = 0;
    while (x < w) {
      var bw = 26 + R() * 46, bh = 120 + R() * 190;
      g.fillStyle = shift("#121a26", (R() - 0.5) * 16);
      g.fillRect(x, h - bh, bw, bh);
      for (var wy = h - bh + 10; wy < h - 8; wy += 12) {
        for (var wx = x + 5; wx < x + bw - 6; wx += 9) {
          if (R() < 0.36) {
            g.fillStyle = R() < 0.8 ? "rgba(255,214,140,0.85)" : "rgba(170,210,255,0.8)";
            g.fillRect(wx, wy, 4, 6);
          }
        }
      }
      x += bw + 2;
    }
    return c.toDataURL("image/png");
  }
  function photoTex(kind, seed) {
    var w = 160, h = 120, R = rng(seed), c = canvas(w, h), g = c.getContext("2d");
    if (kind === "building") {
      var s = g.createLinearGradient(0, 0, 0, h);
      s.addColorStop(0, "#9fb4c4"); s.addColorStop(1, "#d8dcd6");
      g.fillStyle = s; g.fillRect(0, 0, w, h);
      g.fillStyle = "#6a7078"; g.fillRect(40, 24, 80, 96);
      g.fillStyle = "#4b5058"; g.fillRect(40, 24, 80, 6);
      for (var y = 36; y < 112; y += 12) for (var x = 46; x < 114; x += 12) {
        g.fillStyle = R() < 0.3 ? "#e8d9a8" : "#2f3640"; g.fillRect(x, y, 7, 8);
      }
      g.fillStyle = "#3d4a3a"; g.fillRect(0, 104, w, 16);
    } else if (kind === "phone") {
      g.fillStyle = "#cfc6b4"; g.fillRect(0, 0, w, h);
      g.fillStyle = "#2b2b2e";
      g.beginPath(); g.ellipse(80, 72, 46, 26, 0, 0, 6.29); g.fill();
      g.fillStyle = "#3a3a3e"; g.fillRect(36, 30, 88, 18);
      g.fillStyle = "#e9e3d5";
      for (var i = 0; i < 12; i++) g.fillRect(58 + (i % 4) * 12, 60 + ((i / 4) | 0) * 9, 8, 6);
    } else {
      g.fillStyle = "#d9d2c0"; g.fillRect(0, 0, w, h);
      g.fillStyle = "#57606a";
      g.beginPath(); g.arc(80, 50, 22, 0, 6.29); g.fill();
      g.fillRect(48, 74, 64, 46);
    }
    var v = g.createRadialGradient(80, 60, 20, 80, 60, 110);
    v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(40,30,10,0.45)");
    g.fillStyle = v; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 800, 1, ["#fff", "#000"], 0.08, R);
    return c.toDataURL("image/jpeg", 0.85);
  }

  /* ---- DOM decorations ---- */
  function el(tag, cls, html) {
    var e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }
  function decorateRoom(scene, tex) {
    if (!scene || scene.getAttribute("data-hq") === "v5") return;
    scene.setAttribute("data-hq", "v5");
    var before = scene.querySelector(".prop-cork");

    /* window with blinds (left wall) */
    var win = el("div", "hq-window");
    win.innerHTML = '<div class="hq-window-view"></div><div class="hq-blinds"></div><div class="hq-window-sill"></div>';
    scene.insertBefore(win, before);
    win.querySelector(".hq-window-view").style.backgroundImage = "url(" + tex.city + ")";

    /* wainscot + baseboard */
    scene.insertBefore(el("div", "hq-wainscot"), before);
    /* ceiling pendant */
    scene.insertBefore(el("div", "hq-pendant", "<i></i>"), before);

    /* cork board contents */
    var cork = scene.querySelector(".prop-cork");
    if (cork) {
      cork.innerHTML =
        '<div class="ck-title">사건 #0101 · 보안관제 용역</div>' +
        '<div class="ck-doc ck-d1"><b>투 찰 서</b><em>별무리정보(주)</em><i></i><i></i><i class="s"></i><span class="ck-seal">인</span></div>' +
        '<div class="ck-doc ck-d2"><b>투 찰 서</b><em>도담소프트(주)</em><i></i><i></i><i class="s"></i><span class="ck-seal">인</span></div>' +
        '<div class="ck-doc ck-d3"><b>투 찰 서</b><em>한가람시스템(주)</em><i></i><i></i><i class="s"></i><span class="ck-seal">인</span></div>' +
        '<div class="ck-photo ck-p1"><span class="img"></span><small>가상로 12 건물</small></div>' +
        '<div class="ck-photo ck-p2"><span class="img"></span><small>대표 회선</small></div>' +
        '<div class="ck-note ck-n1">전화번호<br>같은 곳?</div>' +
        '<div class="ck-note ck-n2 blue">오타<br>‘fail-over’</div>' +
        '<div class="ck-note ck-n3 pink">누가<br>들러리?</div>' +
        '<div class="ck-note ck-n4 green">한가람은<br>번호 다름</div>' +
        '<div class="ck-clip"><b>불공정조달 신고 접수</b><span></span><span></span><span class="s"></span></div>' +
        '<svg class="ck-string" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">' +
        '<polyline points="16,20 46,18 30.5,61 16,20" /></svg>' +
        '<span class="ck-pin" style="left:16%;top:20%"></span><span class="ck-pin" style="left:46%;top:18%"></span>' +
        '<span class="ck-pin b" style="left:30.5%;top:61%"></span><span class="ck-pin y" style="left:75%;top:53%"></span>' +
        '<span class="ck-pin g" style="left:76%;top:22%"></span>';
      cork.querySelector(".ck-p1 .img").style.backgroundImage = "url(" + tex.photo1 + ")";
      cork.querySelector(".ck-p2 .img").style.backgroundImage = "url(" + tex.photo2 + ")";
    }

    /* monitor stand */
    var mon = scene.querySelector(".prop-monitor");
    if (mon && !mon.querySelector(".mon-glare")) {
      mon.appendChild(el("i", "mon-glare"));
      mon.appendChild(el("i", "mon-brand", "PPS-INV"));
    }
    var stand = el("div", "hq-mon-stand");
    scene.insertBefore(stand, scene.querySelector(".prop-lamp"));

    /* UV lamp shelf */
    var lamp = scene.querySelector(".prop-lamp");
    if (lamp) lamp.innerHTML = '<i class="uv-shelf"></i><i class="uv-torch"></i><i class="uv-beam"></i><span class="uv-tag">UV 365nm</span>';

    /* safe */
    var safe = scene.querySelector(".prop-safe");
    if (safe) safe.innerHTML = '<i class="sf-door"></i><i class="sf-dial"></i><i class="sf-handle"></i><i class="sf-plate">SAFE</i>';
    /* cabinet drawers */
    var cab = scene.querySelector(".prop-cabinet");
    if (cab) {
      cab.innerHTML = ["참고철 2023–25", "용역 사건", "물품 사건", "공사 사건"]
        .map(function (t) { return '<div class="cab-dr"><span class="cab-label">' + t + '</span><i class="cab-pull"></i></div>'; })
        .join("") + '<i class="cab-lock"></i>';
    }
    /* drawer front */
    var dr = scene.querySelector(".prop-drawer");
    if (dr) dr.innerHTML = '<i class="dr-pull"></i><span class="dr-label">봉인 서류</span>';
    /* door */
    var door = scene.querySelector(".prop-door");
    if (door) door.innerHTML =
      '<span class="door-panel"></span><span class="door-glass"><b>수사본부</b><small>관계자 외 출입금지</small></span>' +
      '<i class="door-knob"></i><i class="door-pad"><b></b></i><i class="door-kick"></i>';

    /* desk top surface + items */
    var desk = scene.querySelector(".room-desk");
    if (desk && !desk.querySelector(".desk-top")) {
      desk.innerHTML = '<i class="desk-top"></i><i class="desk-edge"></i><i class="desk-leg l"></i><i class="desk-leg r"></i>';
    }
    var items = el("div", "hq-desk-items");
    items.innerHTML =
      '<div class="bl-lamp"><i class="bl-shade"></i><i class="bl-neck"></i><i class="bl-base"></i></div>' +
      '<div class="hq-folders"><i class="fd f1"><b>#0103</b></i><i class="fd f2"><b>#0104</b></i><i class="fd f3"><b>#0101</b></i></div>' +
      '<div class="hq-papers"><i></i><i></i></div>' +
      '<div class="hq-mug"><i></i></div>' +
      '<div class="hq-stamp"><i class="st-pad"></i><i class="st-body"></i></div>' +
      '<div class="hq-magnifier"><i></i></div>';
    scene.insertBefore(items, scene.querySelector(".room-narmi"));

    /* lighting */
    var light = el("div", "hq-light");
    light.setAttribute("aria-hidden", "true");
    scene.insertBefore(light, scene.querySelector(".hotspot-layer"));
    scene.insertBefore(el("div", "hq-vignette"), scene.querySelector(".hotspot-layer"));
  }

  var TEX = null;
  function build() {
    if (TEX) return TEX;
    try {
      TEX = {
        wood: woodTex({ base: "#6a4426", dark: "#2d1a0c", light: "#a87a4e", plank: 72, seed: 3 }),
        floor: woodTex({ base: "#3b2a1c", dark: "#120a04", light: "#6b4f35", plank: 40, joints: true, seed: 9 }),
        desk: woodTex({ base: "#8a5c34", dark: "#3a220f", light: "#c08a58", plank: 128, seed: 21 }),
        cork: corkTex(),
        plaster: plasterTex(),
        paper: paperTex(),
        steel: steelTex(),
        city: cityTex(),
        photo1: photoTex("building", 4),
        photo2: photoTex("phone", 5)
      };
    } catch (e) {
      TEX = {};
    }
    var root = doc.documentElement.style;
    var map = { wood: "--tex-wood", floor: "--tex-floor", desk: "--tex-desk", cork: "--tex-cork", plaster: "--tex-plaster", paper: "--tex-paper", steel: "--tex-steel" };
    Object.keys(map).forEach(function (k) {
      if (TEX[k]) root.setProperty(map[k], "url(" + TEX[k] + ")");
    });
    doc.documentElement.classList.add("hq-v5");
    return TEX;
  }

  function init() {
    var tex = build();
    decorateRoom(doc.getElementById("room-scene"), tex);
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init);
  else init();

  global.HQArt = { init: init, textures: function () { return TEX; } };
})(window);
