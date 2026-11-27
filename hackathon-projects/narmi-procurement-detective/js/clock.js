/* Virtual clock for deterministic trailer frames (?trailer=2). */
(function (global) {
  "use strict";
  var q = "";
  try { q = location.search || ""; } catch (e) {}
  if (!/[?&]trailer=2(?:&|$)/.test(q)) return;

  var real = {
    now: performance.now.bind(performance),
    dateNow: Date.now.bind(Date),
    raf: window.requestAnimationFrame.bind(window),
    caf: window.cancelAnimationFrame.bind(window),
    st: window.setTimeout.bind(window),
    ct: window.clearTimeout.bind(window),
    si: window.setInterval.bind(window),
    ci: window.clearInterval.bind(window)
  };

  var virtualNow = 0;
  var dateOrigin = real.dateNow();
  var nextId = 1;
  var timeouts = [];
  var rafs = [];
  var seed = 20261120;

  Math.random = function () {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  performance.now = function () { return virtualNow; };
  Date.now = function () { return dateOrigin + virtualNow; };

  window.requestAnimationFrame = function (cb) {
    var id = nextId++;
    rafs.push({ id: id, cb: cb });
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    rafs = rafs.filter(function (r) { return r.id !== id; });
  };

  function armTimer(fn, ms, repeat, args) {
    var id = nextId++;
    timeouts.push({
      id: id,
      time: virtualNow + Math.max(0, Number(ms) || 0),
      fn: typeof fn === "function" ? fn : function () {},
      args: args || [],
      repeat: repeat || 0
    });
    return id;
  }
  window.setTimeout = function (fn, ms) {
    return armTimer(fn, ms, 0, [].slice.call(arguments, 2));
  };
  window.setInterval = function (fn, ms) {
    return armTimer(fn, ms, Math.max(1, Number(ms) || 1), [].slice.call(arguments, 2));
  };
  window.clearTimeout = window.clearInterval = function (id) {
    timeouts = timeouts.filter(function (t) { return t.id !== id; });
  };

  function flushTimeouts(end) {
    var guard = 0;
    while (guard++ < 8000) {
      var due = null;
      var i, t;
      for (i = 0; i < timeouts.length; i++) {
        if (timeouts[i].time <= end + 1e-9) {
          if (!due || timeouts[i].time < due.time) due = timeouts[i];
        }
      }
      if (!due) break;
      timeouts = timeouts.filter(function (x) { return x !== due; });
      virtualNow = due.time;
      try { due.fn.apply(null, due.args); } catch (err) { console.error(err); }
      if (due.repeat) {
        due.time += due.repeat;
        if (due.time <= end + 1e-9 && due.time <= virtualNow) due.time = virtualNow + due.repeat;
        timeouts.push(due);
      }
    }
  }

  function flushRaf() {
    var batch = rafs;
    rafs = [];
    var ts = virtualNow;
    batch.forEach(function (r) {
      try { r.cb(ts); } catch (err) { console.error(err); }
    });
  }

  global.__step = function (ms) {
    var end = virtualNow + Math.max(0, Number(ms) || 0);
    flushTimeouts(end);
    virtualNow = end;
    flushRaf();
    flushTimeouts(end);
    virtualNow = end;
    return virtualNow;
  };

  global.__clock = {
    now: function () { return virtualNow; },
    reset: function (t) {
      virtualNow = t || 0;
      timeouts = [];
      rafs = [];
    }
  };
})(window);
