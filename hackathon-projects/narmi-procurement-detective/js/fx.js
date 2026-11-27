/* 60fps canvas VFX, tweens, shake, hit-stop. Offline, no dependencies. */
(function (global) {
  "use strict";

  var canvas = null;
  var ctx = null;
  var dpr = 1;
  var cw = 0;
  var ch = 0;
  var raf = 0;
  var last = 0;
  var running = false;
  var timeScale = 1;
  var hitUntil = 0;
  var quality = "high";
  var particles = [];
  var dust = [];
  var waves = [];
  var popups = [];
  var tweens = [];
  var hooks = [];
  var dts = [];
  var shake = { x: 0, y: 0, mag: 0, rot: 0 };
  var reduce = false;

  var Easing = {
    linear: function (t) { return t; },
    quadIn: function (t) { return t * t; },
    quadOut: function (t) { return 1 - (1 - t) * (1 - t); },
    cubicOut: function (t) { var u = 1 - t; return 1 - u * u * u; },
    cubicInOut: function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; },
    quadInOut: function (t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; },
    quartOut: function (t) { var u = 1 - t; return 1 - u * u * u * u; },
    backOut: function (t) {
      var c = 1.70158;
      var u = t - 1;
      return u * u * ((c + 1) * u + c) + 1;
    },
    expoOut: function (t) { return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t); },
    elasticOut: function (t) {
      if (t === 0 || t === 1) return t;
      return Math.pow(2, -10 * t) * Math.sin((t - 0.075) * (2 * Math.PI) / 0.3) + 1;
    }
  };

  function loadQuality() {
    try {
      var q = localStorage.getItem("g1r-quality");
      if (q === "low" || q === "high") quality = q;
    } catch (e) {}
    try {
      reduce = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch (e) {}
    if (reduce) quality = "low";
  }

  function persistQuality() {
    try { localStorage.setItem("g1r-quality", quality); } catch (e) {}
  }

  function maxParticles() {
    return quality === "high" ? 480 : 90;
  }

  function ensureCanvas() {
    var stage = document.getElementById("stage");
    if (!stage) return;
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.id = "fx-canvas";
      canvas.setAttribute("aria-hidden", "true");
      stage.insertBefore(canvas, stage.firstChild);
    }
    ctx = canvas.getContext("2d", { alpha: true });
    resize();
  }

  function resize() {
    var stage = document.getElementById("stage");
    if (!stage || !canvas) return;
    var r = stage.getBoundingClientRect();
    var cssW = Math.max(1, stage.clientWidth || r.width || 1600);
    var cssH = Math.max(1, stage.clientHeight || r.height || 900);
    dpr = quality === "high" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    canvas.style.width = cssW + "px";
    canvas.style.height = cssH + "px";
    var nw = Math.round(cssW * dpr);
    var nh = Math.round(cssH * dpr);
    if (canvas.width !== nw || canvas.height !== nh) {
      canvas.width = nw;
      canvas.height = nh;
    }
    cw = cssW;
    ch = cssH;
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!dust.length) seedDust();
  }

  function seedDust() {
    dust = [];
    var n = quality === "high" ? 48 : 16;
    var i;
    for (i = 0; i < n; i++) {
      dust.push({
        x: Math.random() * 1600,
        y: Math.random() * 900,
        r: 0.6 + Math.random() * 1.6,
        vx: 6 + Math.random() * 12,
        vy: -4 + Math.random() * 8,
        a: 0.08 + Math.random() * 0.16,
        ph: Math.random() * Math.PI * 2
      });
    }
  }

  function toStage(clientX, clientY) {
    var stage = document.getElementById("stage");
    if (!stage) return { x: clientX, y: clientY };
    var r = stage.getBoundingClientRect();
    var sx = r.width / Math.max(1, stage.clientWidth);
    var sy = r.height / Math.max(1, stage.clientHeight);
    return { x: (clientX - r.left) / (sx || 1), y: (clientY - r.top) / (sy || 1) };
  }

  function tween(from, to, dur, ease, onupd, ondone) {
    var tw = {
      from: from,
      to: to,
      dur: dur || 400,
      t: 0,
      ease: typeof ease === "function" ? ease : (Easing[ease] || Easing.cubicOut),
      onupd: onupd,
      ondone: ondone,
      live: true
    };
    tweens.push(tw);
    return tw;
  }

  function killTweens() {
    tweens = [];
  }

  function spawn(p) {
    if (particles.length >= maxParticles()) particles.splice(0, particles.length - maxParticles() + 8);
    particles.push(p);
  }

  function burst(x, y, n, color, speed) {
    var i, a, sp, c;
    n = n || 16;
    if (quality === "low") n = Math.ceil(n * 0.4);
    for (i = 0; i < n; i++) {
      a = (Math.PI * 2 * i) / n + Math.random() * 0.4;
      sp = (speed || 220) * (0.4 + Math.random() * 0.8);
      c = color || "#ffd36a";
      spawn({
        kind: "spark",
        x: x, y: y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0.35 + Math.random() * 0.35,
        age: 0,
        r: 1.5 + Math.random() * 2.5,
        color: c,
        g: 900
      });
    }
  }

  function glowBurst(x, y, color) {
    spawn({
      kind: "glow",
      x: x, y: y,
      r: 12, R: quality === "high" ? 90 : 50,
      life: 0.45, age: 0,
      color: color || "rgba(255,210,90,0.9)"
    });
    burst(x, y, 18, color || "#ffe08a", 260);
  }

  function ink(x, y, color) {
    var i, n = quality === "high" ? 28 : 10;
    for (i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2;
      var sp = 80 + Math.random() * 340;
      spawn({
        kind: "ink",
        x: x, y: y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 40,
        life: 0.5 + Math.random() * 0.5,
        age: 0,
        r: 3 + Math.random() * 7,
        color: color || "#1a1a28",
        g: 420
      });
    }
    glowBurst(x, y, "rgba(217,43,43,0.7)");
  }

  function shockwave(x, y, color) {
    waves.push({
      x: x, y: y, r: 8, R: 220, age: 0, life: 0.42,
      color: color || "rgba(255,230,180,0.85)"
    });
  }

  function confetti(x, y) {
    var colors = ["#D92B2B", "#C4A35A", "#003860", "#1F7A4D", "#fff3c4"];
    var i, n = quality === "high" ? 36 : 14;
    for (i = 0; i < n; i++) {
      spawn({
        kind: "conf",
        x: x, y: y,
        vx: -180 + Math.random() * 360,
        vy: -420 + Math.random() * 200,
        life: 0.8 + Math.random() * 0.5,
        age: 0,
        r: 3 + Math.random() * 4,
        color: colors[i % colors.length],
        rot: Math.random() * 6,
        vr: -8 + Math.random() * 16,
        g: 1100
      });
    }
  }

  function doShake(mag, dur) {
    shake.mag = Math.max(shake.mag, mag || 10);
    shake.decay = 1 / ((dur || 280) / 16.6);
  }

  function hitStop(ms) {
    hitUntil = performance.now() + (ms || 70);
  }

  function applyShake() {
    var world = document.getElementById("world");
    if (!world) return;
    if (shake.mag < 0.2) {
      shake.x = 0;
      shake.y = 0;
      world.style.transform = "";
      return;
    }
    shake.x = (Math.random() - 0.5) * 2 * shake.mag;
    shake.y = (Math.random() - 0.5) * 2 * shake.mag;
    world.style.transform = "translate(" + shake.x.toFixed(2) + "px," + shake.y.toFixed(2) + "px)";
    shake.mag *= Math.max(0, 1 - shake.decay);
  }

  function popup(x, y, text, color) {
    var el = document.createElement("div");
    el.className = "fx-popup";
    el.textContent = text;
    if (color) el.style.color = color;
    var stage = document.getElementById("stage");
    if (!stage) return;
    el.style.left = x + "px";
    el.style.top = y + "px";
    stage.appendChild(el);
    popups.push({ el: el, age: 0, life: 0.85, x: x, y: y });
  }

  function react(who, kind) {
    var sel = who === "dali"
      ? ".col-dali .portrait-frame, .hero-dali, .end-dali, .cutin-dali"
      : ".col-narmi .portrait-frame, .hero-narmi, .end-narmi, .cutin-narmi, #narmi-portrait";
    var nodes = document.querySelectorAll(sel);
    var cls = "rx-" + (kind || "bounce");
    Array.prototype.forEach.call(nodes, function (n) {
      n.classList.remove(cls);
      void n.offsetWidth;
      n.classList.add(cls);
      setTimeout(function () { n.classList.remove(cls); }, 700);
    });
  }

  function update(dt, now) {
    var i, p, s = dt / 1000;
    for (i = tweens.length - 1; i >= 0; i--) {
      var tw = tweens[i];
      if (!tw.live) { tweens.splice(i, 1); continue; }
      tw.t += dt;
      var u = Math.min(1, tw.t / tw.dur);
      var e = tw.ease(u);
      var v = tw.from + (tw.to - tw.from) * e;
      if (tw.onupd) tw.onupd(v, e, u);
      if (u >= 1) {
        tw.live = false;
        if (tw.ondone) tw.ondone();
        tweens.splice(i, 1);
      }
    }
    for (i = particles.length - 1; i >= 0; i--) {
      p = particles[i];
      p.age += s;
      if (p.age >= p.life) { particles.splice(i, 1); continue; }
      if (p.vx != null) p.x += p.vx * s;
      if (p.vy != null) {
        p.vy += (p.g || 0) * s;
        p.y += p.vy * s;
      }
      if (p.vr) p.rot = (p.rot || 0) + p.vr * s;
    }
    for (i = waves.length - 1; i >= 0; i--) {
      waves[i].age += s;
      if (waves[i].age >= waves[i].life) waves.splice(i, 1);
    }
    for (i = popups.length - 1; i >= 0; i--) {
      var po = popups[i];
      po.age += s;
      var k = po.age / po.life;
      po.el.style.opacity = String(Math.max(0, 1 - k));
      po.el.style.transform = "translate(-50%, -50%) translateY(" + (-40 * k) + "px) scale(" + (1 + 0.25 * k) + ")";
      if (po.age >= po.life) {
        if (po.el.parentNode) po.el.parentNode.removeChild(po.el);
        popups.splice(i, 1);
      }
    }
    for (i = 0; i < dust.length; i++) {
      var d = dust[i];
      d.x += d.vx * s;
      d.y += d.vy * s + Math.sin((now / 800) + d.ph) * 4 * s;
      if (d.x > cw + 10) d.x = -8;
      if (d.y < -10) d.y = ch + 8;
      if (d.y > ch + 10) d.y = -8;
    }
    applyShake();
    for (i = 0; i < hooks.length; i++) {
      try { hooks[i](dt, now); } catch (err) {}
    }
  }

  function hexToRgb(c) {
    if (!c) return "255,220,120";
    if (c.charAt(0) === "#" && c.length === 7) {
      return parseInt(c.slice(1, 3), 16) + "," + parseInt(c.slice(3, 5), 16) + "," + parseInt(c.slice(5, 7), 16);
    }
    return "255,220,120";
  }

  function draw() {
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    var i, p, a, qh = quality === "high";
    // dust (rects: cheaper than arcs on CPU canvas)
    for (i = 0; i < dust.length; i++) {
      p = dust[i];
      ctx.fillStyle = "rgba(255,244,214," + p.a + ")";
      var rr = p.r * 2;
      ctx.fillRect(p.x, p.y, rr, rr);
    }
    if (qh) ctx.globalCompositeOperation = "lighter";
    for (i = 0; i < particles.length; i++) {
      p = particles[i];
      a = 1 - p.age / p.life;
      if (p.kind === "glow") {
        var rg = p.r + (p.R - p.r) * (p.age / p.life);
        var g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rg);
        g.addColorStop(0, "rgba(255,230,160," + (0.55 * a) + ")");
        g.addColorStop(0.4, "rgba(217,43,43," + (0.18 * a) + ")");
        g.addColorStop(1, "rgba(217,43,43,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, rg, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === "spark") {
        ctx.fillStyle = p.color;
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      } else if (p.kind === "ink") {
        ctx.globalCompositeOperation = "source-over";
        ctx.fillStyle = p.color;
        ctx.globalAlpha = a * 0.85;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.r * (1 + p.age), p.r * 0.7, p.rot || 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        if (qh) ctx.globalCompositeOperation = "lighter";
      } else if (p.kind === "conf") {
        ctx.globalCompositeOperation = "source-over";
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot || 0);
        ctx.globalAlpha = a;
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.r, -p.r * 0.5, p.r * 2, p.r);
        ctx.restore();
        ctx.globalAlpha = 1;
        if (qh) ctx.globalCompositeOperation = "lighter";
      }
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    for (i = 0; i < waves.length; i++) {
      var wv = waves[i];
      var k = wv.age / wv.life;
      var rr = wv.r + (wv.R - wv.r) * k;
      ctx.beginPath();
      ctx.strokeStyle = wv.color;
      ctx.globalAlpha = 1 - k;
      ctx.lineWidth = 6 * (1 - k) + 1;
      ctx.arc(wv.x, wv.y, rr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  function loop(t) {
    raf = requestAnimationFrame(loop);
    if (!last) last = t;
    var dt = t - last;
    last = t;
    if (dt > 80) dt = 80;
    dts.push(dt);
    if (dts.length > 240) dts.shift();
    var scaled = t < hitUntil ? 0 : dt * timeScale;
    update(scaled, t);
    draw();
  }

  function start() {
    if (running) return;
    running = true;
    last = 0;
    ensureCanvas();
    raf = requestAnimationFrame(loop);
  }

  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  function resetMetrics() { dts = []; }

  function metrics() {
    if (!dts.length) return { fps: 0, avgDt: 0, minFps: 0, samples: 0 };
    var sum = 0, max = 0, i;
    for (i = 0; i < dts.length; i++) {
      sum += dts[i];
      if (dts[i] > max) max = dts[i];
    }
    var avg = sum / dts.length;
    return {
      fps: Math.round((1000 / avg) * 10) / 10,
      avgDt: Math.round(avg * 10) / 10,
      minFps: Math.round((1000 / Math.max(max, 1)) * 10) / 10,
      samples: dts.length,
      quality: quality
    };
  }

  function init() {
    loadQuality();
    ensureCanvas();
    start();
    window.addEventListener("resize", function () { resize(); });
  }

  function setQuality(q) {
    quality = q === "low" ? "low" : "high";
    persistQuality();
    seedDust();
    resize();
    document.body.classList.toggle("fx-low", quality === "low");
    var btn = document.getElementById("btn-quality");
    if (btn) { btn.textContent = quality === "high" ? "✨" : "🌙"; btn.title = quality === "high" ? "효과 품질: 높음" : "효과 품질: 낮음"; }
  }

  function flash(color, ms) {
    var el = document.getElementById("fx-flash");
    if (!el) return;
    el.hidden = false;
    el.style.background = color || "rgba(255,255,255,0.55)";
    el.classList.add("is-on");
    setTimeout(function () {
      el.classList.remove("is-on");
      el.hidden = true;
    }, ms || 80);
  }

  global.FX = {
    init: init,
    start: start,
    stop: stop,
    resize: resize,
    tween: tween,
    killTweens: killTweens,
    easing: Easing,
    burst: burst,
    glowBurst: glowBurst,
    ink: ink,
    shockwave: shockwave,
    confetti: confetti,
    shake: doShake,
    hitStop: hitStop,
    react: react,
    popup: popup,
    flash: flash,
    toStage: toStage,
    setQuality: setQuality,
    getQuality: function () { return quality; },
    metrics: metrics,
    resetMetrics: resetMetrics,
    onUpdate: function (fn) { hooks.push(fn); },
    shakeOffset: function () { return { x: shake.x, y: shake.y }; }
  };
})(window);
