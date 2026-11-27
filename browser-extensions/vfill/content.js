(() => {
  if (window.__vfill) return; window.__vfill = true;
  const MODES = ['off', 'fit', 'fill'];
  const LABEL = { off: '원래대로', fit: '꽉채우기 (전부 보이게)', fill: '꽉채우기 (화면 가득, 가장자리 잘림)' };
  const QMODES = ['off', 'sharp', 'fsr'];
  const QLABEL = {
    off: '화질 개선 꺼짐',
    sharp: '화질 개선: 선명화',
    fsr: '화질 개선: 강한 선명화 (FSR)'
  };
  const st = new WeakMap(); // video -> {mode, box, manual, qmode, qfallback, qWarned, warned, enh}
  const defaults = { mode: 'off', qmode: 'off', strength: 50, keepbg: false };
  function clampStrength(n) {
    n = Math.round(Number(n));
    if (!Number.isFinite(n)) return 50;
    return Math.max(0, Math.min(100, n));
  }
  function lerp2(t, a, mid, b) {
    t = Math.max(0, Math.min(1, t));
    return t <= 0.5 ? a + (mid - a) * (t / 0.5) : mid + (b - mid) * ((t - 0.5) / 0.5);
  }
  function strengthT(s) {
    return clampStrength(s && s.strength != null ? s.strength : defaults.strength) / 100;
  }
  function sharpUniforms(s, mode) {
    const t = strengthT(s);
    if (mode === 'fsr') {
      return { uSharp: lerp2(t, 0.25, 1.0, 1.0), uAmount: lerp2(t, 0.35, 1.5, 2.35), uHalo: lerp2(t, 0.018, 0.04, 0.07) };
    }
    return { uSharp: lerp2(t, 0.25, 1.0, 1.4), uAmount: lerp2(t, 0.3, 1.1, 2.5), uHalo: lerp2(t, 0.015, 0.035, 0.08) };
  }
  function makeState() {
    return { mode: defaults.mode, box: null, manual: 1, qmode: defaults.qmode, qfallback: false, strength: defaults.strength };
  }
  function extOk() {
    try { return typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.id); }
    catch (e) { return false; }
  }
  const canvas2d = document.createElement('canvas');
  const ctx2d = canvas2d.getContext('2d', { willReadFrequently: true });

  function deepFsEl() {
    let el = document.fullscreenElement;
    while (el && el.shadowRoot && el.shadowRoot.fullscreenElement) el = el.shadowRoot.fullscreenElement;
    return el;
  }
  function allVideos(root = document, out = []) {
    root.querySelectorAll('video').forEach(v => out.push(v));
    root.querySelectorAll('*').forEach(el => { if (el.shadowRoot) allVideos(el.shadowRoot, out); });
    return out;
  }
  function pickVideo() {
    const fs = deepFsEl();
    let vids = allVideos().filter(v => v.videoWidth && v.getBoundingClientRect().width > 50);
    if (fs) { const inFs = vids.filter(v => fs === v || fs.contains(v)); if (inFs.length) vids = inFs; }
    const playing = vids.filter(v => !v.paused);
    if (playing.length) vids = playing;
    vids.sort((a, b) => { const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(); return rb.width * rb.height - ra.width * ra.height; });
    return vids[0];
  }

  function detect(v) {
    const W = 160, H = Math.max(16, Math.round(160 * v.videoHeight / v.videoWidth));
    canvas2d.width = W; canvas2d.height = H;
    try { ctx2d.drawImage(v, 0, 0, W, H); var d = ctx2d.getImageData(0, 0, W, H).data; }
    catch (e) { return null; }
    const TH = 28;
    const colBright = new Array(W).fill(0), rowBright = new Array(H).fill(0);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (Math.max(d[i], d[i + 1], d[i + 2]) > TH) { colBright[x]++; rowBright[y]++; }
    }
    const cMin = H * 0.03, rMin = W * 0.03;
    let x0 = 0; while (x0 < W && colBright[x0] <= cMin) x0++;
    let x1 = W - 1; while (x1 > x0 && colBright[x1] <= cMin) x1--;
    let y0 = 0; while (y0 < H && rowBright[y0] <= rMin) y0++;
    let y1 = H - 1; while (y1 > y0 && rowBright[y1] <= rMin) y1--;
    if (x0 >= x1 || y0 >= y1) return 'dark';
    return { x0: x0 / W, y0: y0 / H, x1: (x1 + 1) / W, y1: (y1 + 1) / H };
  }
  function union(a, b) {
    if (!a) return b; if (!b) return a;
    return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
  }

  // 영상 원본(좌상단 원점)에서 화면에 보여줄 영역 {x,y,w,h} (0~1)
  function cropRect(v, s) {
    const VW = v.videoWidth, VH = v.videoHeight;
    const W = v.clientWidth, H = v.clientHeight;
    if (!s || s.mode === 'off' || !VW) return { x: 0, y: 0, w: 1, h: 1 };
    const b = s.box || { x0: 0, y0: 0, x1: 1, y1: 1 };
    let cx = (b.x0 + b.x1) / 2 * VW, cy = (b.y0 + b.y1) / 2 * VH;
    let cw = (b.x1 - b.x0) * VW, ch = (b.y1 - b.y0) * VH;
    if (s.mode === 'fill' && W && H) {
      const A = W / H;
      if (cw / ch > A) cw = ch * A; else ch = cw / A;
    }
    const m = s.manual || 1; cw /= m; ch /= m;
    cw = Math.min(cw, VW); ch = Math.min(ch, VH);
    const l = Math.max(0, Math.min(VW - cw, cx - cw / 2));
    const t = Math.max(0, Math.min(VH - ch, cy - ch / 2));
    return { x: l / VW, y: t / VH, w: cw / VW, h: ch / VH };
  }

  // zoom이 꺼져 있을 때 object-fit에 맞춰 캔버스 안에 영상을 배치
  // 캔버스 안에서 영상(자른 영역)이 실제로 그려지는 위치 - object-view-box 적용 시 자른 영역이 새 원본 크기가 되고 object-fit이 적용됨
  function destRect(v, s) {
    const W = v.clientWidth, H = v.clientHeight;
    if (!W || !H || !v.videoWidth) return { x: 0, y: 0, w: 1, h: 1 };
    const cr = cropRect(v, s);
    const VW = cr.w * v.videoWidth, VH = cr.h * v.videoHeight;
    if (!VW || !VH) return { x: 0, y: 0, w: 1, h: 1 };
    let fit = (getComputedStyle(v).objectFit || 'contain').toLowerCase();
    if (fit === 'scale-down') fit = (VW <= W && VH <= H) ? 'none' : 'contain';
    const elA = W / H, vidA = VW / VH;
    if (fit === 'contain') {
      if (elA > vidA) { const w = (H * vidA) / W; return { x: (1 - w) / 2, y: 0, w, h: 1 }; }
      const h = (W / vidA) / H; return { x: 0, y: (1 - h) / 2, w: 1, h };
    }
    if (fit === 'cover') {
      if (elA > vidA) { const h = (W / vidA) / H; return { x: 0, y: (1 - h) / 2, w: 1, h }; }
      const w = (H * vidA) / W; return { x: (1 - w) / 2, y: 0, w, h: 1 };
    }
    if (fit === 'none') { const w = VW / W, h = VH / H; return { x: (1 - w) / 2, y: (1 - h) / 2, w, h }; }
    return { x: 0, y: 0, w: 1, h: 1 };
  }

  function apply(v) {
    const s = st.get(v);
    if (!s || s.mode === 'off') {
      v.style.removeProperty('object-view-box');
      if (s && s.ovpSet) {
        v.style.removeProperty('object-position');
        s.ovpSet = false;
      }
      // 사이트가 가운데 정렬에 쓰는 transform(예: left:50% + translateX(-50%))은 지우지 않음
      if (s && s.qmode !== 'off') syncEnhance(v, s);
      return;
    }
    const W = v.clientWidth, H = v.clientHeight, VW = v.videoWidth, VH = v.videoHeight;
    if (!W || !H || !VW) return;
    const b = s.box || { x0: 0, y0: 0, x1: 1, y1: 1 };
    let cx = (b.x0 + b.x1) / 2 * VW, cy = (b.y0 + b.y1) / 2 * VH;
    let cw = (b.x1 - b.x0) * VW, ch = (b.y1 - b.y0) * VH;
    if (s.mode === 'fill') { const A = W / H; if (cw / ch > A) cw = ch * A; else ch = cw / A; }
    const m = s.manual || 1; cw /= m; ch /= m;
    cw = Math.min(cw, VW); ch = Math.min(ch, VH);
    const l = Math.max(0, Math.min(VW - cw, cx - cw / 2)), t = Math.max(0, Math.min(VH - ch, cy - ch / 2));
    const pct = (a, n) => (a / n * 100).toFixed(3) + '%';
    // transform은 사이트의 레이아웃용일 수 있으므로 건드리지 않음. 자르기/확대는 object-view-box만 사용
    v.style.setProperty('object-view-box', `inset(${pct(t, VH)} ${pct(VW - l - cw, VW)} ${pct(VH - t - ch, VH)} ${pct(l, VW)})`, 'important');
    v.style.setProperty('object-position', '50% 50%', 'important');
    s.ovpSet = true;
    if (s.qmode !== 'off') syncEnhance(v, s);
  }

  function refresh(v) {
    const s = st.get(v); if (!s || s.mode === 'off') {
      if (s && s.qmode !== 'off') syncEnhance(v, s);
      return;
    }
    const d = detect(v);
    if (d === null) { if (!s.warned) { toast('이 사이트는 영상 분석이 막혀 있어요. Alt+= / Alt+- 로 직접 확대하세요'); s.warned = true; } }
    else if (d !== 'dark') {
      const area = (d.x1 - d.x0) * (d.y1 - d.y0);
      if (area > 0.05) s.box = union(s.box, d);
    }
    apply(v);
  }

  let timer = null;
  function loop() {
    clearInterval(timer);
    const need = () => allVideos().some(v => { const s = st.get(v); return s && (s.mode !== 'off' || s.qmode !== 'off'); });
    if (!need()) return;
    timer = setInterval(() => allVideos().forEach(v => {
      const s = st.get(v); if (!s) return;
      if (s.mode !== 'off') refresh(v);
      else if (s.qmode !== 'off') syncEnhance(v, s);
    }), 1500);
  }

  let toastEl;
  function toast(msg) {
    const host = document.fullscreenElement || document.body;
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.style.cssText = 'position:fixed;left:50%;top:24px;transform:translateX(-50%);z-index:2147483647;background:rgba(0,0,0,.8);color:#fff;padding:8px 14px;border-radius:8px;font:14px sans-serif;pointer-events:none;transition:opacity .3s';
    }
    if (toastEl.parentNode !== host) host.appendChild(toastEl);
    toastEl.textContent = msg; toastEl.style.opacity = '1';
    clearTimeout(toastEl._t); toastEl._t = setTimeout(() => toastEl.style.opacity = '0', 1800);
  }

  // ---------- 화질 개선 (WebGL2 + CSS 폴백) ----------
  const VS = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main(){
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

  const FS_COMMON = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uTexSize;
uniform vec4 uCrop;
uniform vec4 uDest;
uniform vec2 uOutSize;
uniform float uSharp;
uniform float uAmount;
uniform float uHalo;
in vec2 vUv;
out vec4 fragColor;

vec2 uvTL() { return vec2(vUv.x, 1.0 - vUv.y); }

vec3 samp(vec2 px) {
  vec2 uv = vec2(px.x / uTexSize.x, 1.0 - px.y / uTexSize.y);
  return textureLod(uTex, uv, 0.0).rgb;
}

float lum(vec3 c) { return dot(c, vec3(0.25, 0.50, 0.25)); }

bool outsideDest(vec2 p) {
  return p.x < uDest.x || p.y < uDest.y || p.x > uDest.x + uDest.z || p.y > uDest.y + uDest.w;
}

vec2 srcPx(vec2 p) {
  vec2 local = (p - uDest.xy) / max(uDest.zw, vec2(1e-6));
  return uCrop.xy * uTexSize + local * (uCrop.zw * uTexSize);
}

vec3 casAt(vec3 a, vec3 b, vec3 c, vec3 d, vec3 e, vec3 f, vec3 g, vec3 h, vec3 i, float sharpness) {
  vec3 mn = min(min(min(d, e), min(f, b)), h);
  vec3 mn2 = min(mn, min(min(a, c), min(g, i)));
  mn = mn + mn2;
  vec3 mx = max(max(max(d, e), max(f, b)), h);
  vec3 mx2 = max(mx, max(max(a, c), max(g, i)));
  mx = mx + mx2;
  vec3 amp = clamp(min(mn, 2.0 - mx) / max(mx, vec3(1e-5)), 0.0, 1.0);
  amp = inversesqrt(max(amp, vec3(1e-5)));
  float peak = 8.0 - 3.0 * sharpness;
  vec3 w = -1.0 / (amp * peak);
  vec3 rcp = 1.0 / (1.0 + 4.0 * w);
  return clamp(((b + d + f + h) * w + e) * rcp, 0.0, 1.0);
}

void FsrEasuSet(inout vec2 dir, inout float len, vec2 pp, bool biS, bool biT, bool biU, bool biV,
                float lA, float lB, float lC, float lD, float lE) {
  float w = 0.0;
  if (biS) w = (1.0 - pp.x) * (1.0 - pp.y);
  if (biT) w = pp.x * (1.0 - pp.y);
  if (biU) w = (1.0 - pp.x) * pp.y;
  if (biV) w = pp.x * pp.y;
  float dc = lD - lC, cb = lC - lB;
  float lenX = 1.0 / max(max(abs(dc), abs(cb)), 1e-8);
  float dirX = lD - lB;
  dir.x += dirX * w;
  lenX = clamp(abs(dirX) * lenX, 0.0, 1.0);
  len += (lenX * lenX) * w;
  float ec = lE - lC, ca = lC - lA;
  float lenY = 1.0 / max(max(abs(ec), abs(ca)), 1e-8);
  float dirY = lE - lA;
  dir.y += dirY * w;
  lenY = clamp(abs(dirY) * lenY, 0.0, 1.0);
  len += (lenY * lenY) * w;
}

void FsrEasuTap(inout vec3 aC, inout float aW, vec2 off, vec2 dir, vec2 len, float lob, float clp, vec3 c) {
  vec2 v = vec2(dot(off, dir), dot(off, vec2(-dir.y, dir.x))) * len;
  float d2 = min(dot(v, v), clp);
  float wB = 0.4 * d2 - 1.0;
  float wA = lob * d2 - 1.0;
  wB *= wB;
  wA *= wA;
  wB = 1.5625 * wB - 0.5625;
  float w = wB * wA;
  aC += c * w;
  aW += w;
}

vec3 easu(vec2 pos) {
  vec2 fp = floor(pos - 0.5);
  vec2 off = pos - 0.5 - fp;
  vec3 b = samp(fp + vec2(0.5, -0.5));
  vec3 c = samp(fp + vec2(1.5, -0.5));
  vec3 e = samp(fp + vec2(-0.5, 0.5));
  vec3 f = samp(fp + vec2(0.5, 0.5));
  vec3 g = samp(fp + vec2(1.5, 0.5));
  vec3 h = samp(fp + vec2(2.5, 0.5));
  vec3 i = samp(fp + vec2(-0.5, 1.5));
  vec3 j = samp(fp + vec2(0.5, 1.5));
  vec3 k = samp(fp + vec2(1.5, 1.5));
  vec3 l = samp(fp + vec2(2.5, 1.5));
  vec3 n = samp(fp + vec2(0.5, 2.5));
  vec3 o = samp(fp + vec2(1.5, 2.5));
  float lb = lum(b), lc = lum(c);
  float le = lum(e), lf = lum(f), lg = lum(g), lh = lum(h);
  float li = lum(i), lj = lum(j), lk = lum(k), ll = lum(l);
  float ln = lum(n), lo = lum(o);
  vec2 dir = vec2(0.0);
  float len = 0.0;
  FsrEasuSet(dir, len, off, true,  false, false, false, lb, le, lf, lg, lj);
  FsrEasuSet(dir, len, off, false, true,  false, false, lc, lf, lg, lh, lk);
  FsrEasuSet(dir, len, off, false, false, true,  false, lf, li, lj, lk, ln);
  FsrEasuSet(dir, len, off, false, false, false, true,  lg, lj, lk, ll, lo);
  float dirR = dir.x * dir.x + dir.y * dir.y;
  bool zro = dirR < (1.0 / 32768.0);
  dirR = zro ? 1.0 : inversesqrt(dirR);
  dir.x = zro ? 1.0 : dir.x;
  dir *= dirR;
  len = len * 0.5;
  len *= len;
  float stretch = (dir.x * dir.x + dir.y * dir.y) / max(max(abs(dir.x), abs(dir.y)), 1e-6);
  vec2 len2 = vec2(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
  float lob = 0.5 - 0.29 * len;
  float clp = 1.0 / max(lob, 1e-6);
  vec3 aC = vec3(0.0);
  float aW = 0.0;
  FsrEasuTap(aC, aW, vec2( 0.0,-1.0) - off, dir, len2, lob, clp, b);
  FsrEasuTap(aC, aW, vec2( 1.0,-1.0) - off, dir, len2, lob, clp, c);
  FsrEasuTap(aC, aW, vec2(-1.0, 0.0) - off, dir, len2, lob, clp, e);
  FsrEasuTap(aC, aW, vec2( 0.0, 0.0) - off, dir, len2, lob, clp, f);
  FsrEasuTap(aC, aW, vec2( 1.0, 0.0) - off, dir, len2, lob, clp, g);
  FsrEasuTap(aC, aW, vec2( 2.0, 0.0) - off, dir, len2, lob, clp, h);
  FsrEasuTap(aC, aW, vec2(-1.0, 1.0) - off, dir, len2, lob, clp, i);
  FsrEasuTap(aC, aW, vec2( 0.0, 1.0) - off, dir, len2, lob, clp, j);
  FsrEasuTap(aC, aW, vec2( 1.0, 1.0) - off, dir, len2, lob, clp, k);
  FsrEasuTap(aC, aW, vec2( 2.0, 1.0) - off, dir, len2, lob, clp, l);
  FsrEasuTap(aC, aW, vec2( 0.0, 2.0) - off, dir, len2, lob, clp, n);
  FsrEasuTap(aC, aW, vec2( 1.0, 2.0) - off, dir, len2, lob, clp, o);
  return aC / max(aW, 1e-6);
}

vec3 rcasRing(vec3 b, vec3 d, vec3 e, vec3 f, vec3 h, float sharpness) {
  float bL = lum(b), dL = lum(d), eL = lum(e), fL = lum(f), hL = lum(h);
  float mn = min(min(bL, dL), min(eL, min(fL, hL)));
  float mx = max(max(bL, dL), max(eL, max(fL, hL)));
  float hitMin = -min(mn, eL) / max(4.0 * mx, 1e-6);
  float hitMax = (1.0 - max(mx, eL)) / min(4.0 * mn - 4.0, -1e-6);
  float lobe = max(-0.1875, min(max(hitMin, hitMax), 0.0));
  float sharp = exp2(-2.0 * (1.0 - sharpness));
  lobe *= sharp;
  lobe = max(lobe, -0.1875); // 4*lobe+1 이 음수가 되면 반전/폭주
  return clamp((b + d + f + h) * lobe + e, 0.0, 1.0) / (4.0 * lobe + 1.0);
}

vec3 grade(vec3 c) {
  c = (c - 0.5) * 1.05 + 0.5;
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(y), c, 1.04);
  return clamp(c, 0.0, 1.0);
}
`;

  const FS_SHARP = FS_COMMON + `
void main() {
  vec2 p = uvTL();
  if (outsideDest(p)) { fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec2 pos = srcPx(p);
  vec3 e = samp(pos);
  vec3 a = samp(pos + vec2(-1.0, -1.0));
  vec3 b = samp(pos + vec2( 0.0, -1.0));
  vec3 c = samp(pos + vec2( 1.0, -1.0));
  vec3 d = samp(pos + vec2(-1.0,  0.0));
  vec3 f = samp(pos + vec2( 1.0,  0.0));
  vec3 g = samp(pos + vec2(-1.0,  1.0));
  vec3 h = samp(pos + vec2( 0.0,  1.0));
  vec3 i = samp(pos + vec2( 1.0,  1.0));
  vec3 col = casAt(a, b, c, d, e, f, g, h, i, uSharp);
  // 2단계: 휘도 언샤프 마스크 (원본 픽셀 1~2px 반경) - 확대된 압축 영상에서도 보이게
  vec3 blur = (a + c + g + i + 2.0 * (b + d + f + h) + 4.0 * e) / 16.0;
  vec3 ring2 = (samp(pos + vec2(-2.0, 0.0)) + samp(pos + vec2(2.0, 0.0)) +
                samp(pos + vec2(0.0, -2.0)) + samp(pos + vec2(0.0, 2.0))) * 0.25;
  vec3 wide = mix(blur, ring2, 0.4);
  float det = lum(e) - lum(wide);
  det = sign(det) * max(abs(det) - 0.006, 0.0); // 압축 노이즈는 키우지 않음
  float lim = 0.07;
  float adet = sign(det) * lim * (1.0 - exp(-abs(det) / max(lim, 1e-5)));
  float y = lum(col);
  float y2 = y + uAmount * adet;
  vec3 mn = min(min(min(min(a, b), min(c, d)), min(min(e, f), min(g, h))), i);
  vec3 mx = max(max(max(max(a, b), max(c, d)), max(max(e, f), max(g, h))), i);
  y2 = clamp(y2, lum(mn) - uHalo, lum(mx) + uHalo);
  col *= (y > 1e-5) ? (y2 / y) : 1.0;
  fragColor = vec4(grade(clamp(col, 0.0, 1.0)), 1.0);
}
`;

  const FS_EASU = FS_COMMON + `
void main() {
  vec2 p = uvTL();
  if (outsideDest(p)) { fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  fragColor = vec4(easu(srcPx(p)), 1.0);
}
`;

  const FS_RCAS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uOutSize;
uniform float uSharp;
uniform float uAmount;
uniform float uHalo;
uniform float uRadius;
in vec2 vUv;
out vec4 fragColor;
float lum(vec3 c) { return dot(c, vec3(0.25, 0.50, 0.25)); }
vec3 rcasRing(vec3 b, vec3 d, vec3 e, vec3 f, vec3 h, float sharpness) {
  float bL = lum(b), dL = lum(d), eL = lum(e), fL = lum(f), hL = lum(h);
  float mn = min(min(bL, dL), min(eL, min(fL, hL)));
  float mx = max(max(bL, dL), max(eL, max(fL, hL)));
  float hitMin = -min(mn, eL) / max(4.0 * mx, 1e-6);
  float hitMax = (1.0 - max(mx, eL)) / min(4.0 * mn - 4.0, -1e-6);
  float lobe = max(-0.1875, min(max(hitMin, hitMax), 0.0));
  float sharp = exp2(-2.0 * (1.0 - sharpness));
  lobe *= sharp;
  lobe = max(lobe, -0.1875); // 4*lobe+1 이 음수가 되면 반전/폭주
  return clamp((b + d + f + h) * lobe + e, 0.0, 1.0) / (4.0 * lobe + 1.0);
}
void main() {
  // EASU로 확대된 결과는 원본 1px이 여러 화면 px로 퍼져 있으므로, 확대 배율에 맞춘 반경으로 샘플링
  vec2 t = uRadius / uOutSize;
  vec2 uv = vUv;
  vec3 e = textureLod(uTex, uv, 0.0).rgb;
  vec3 b = textureLod(uTex, uv + vec2(0.0,  t.y), 0.0).rgb;
  vec3 h = textureLod(uTex, uv + vec2(0.0, -t.y), 0.0).rgb;
  vec3 d = textureLod(uTex, uv + vec2(-t.x, 0.0), 0.0).rgb;
  vec3 f = textureLod(uTex, uv + vec2( t.x, 0.0), 0.0).rgb;
  vec3 a = textureLod(uTex, uv + vec2(-t.x,  t.y), 0.0).rgb;
  vec3 c = textureLod(uTex, uv + vec2( t.x,  t.y), 0.0).rgb;
  vec3 g = textureLod(uTex, uv + vec2(-t.x, -t.y), 0.0).rgb;
  vec3 i = textureLod(uTex, uv + vec2( t.x, -t.y), 0.0).rgb;
  vec3 col = rcasRing(b, d, e, f, h, uSharp);
  vec2 t2 = t * 2.0;
  vec3 ring2 = (textureLod(uTex, uv + vec2(-t2.x, 0.0), 0.0).rgb + textureLod(uTex, uv + vec2(t2.x, 0.0), 0.0).rgb +
                textureLod(uTex, uv + vec2(0.0, -t2.y), 0.0).rgb + textureLod(uTex, uv + vec2(0.0, t2.y), 0.0).rgb) * 0.25;
  vec3 blur = (a + c + g + i + 2.0 * (b + d + f + h) + 4.0 * e) / 16.0;
  vec3 wide = mix(blur, ring2, 0.45);
  float det = lum(e) - lum(wide);
  det = sign(det) * max(abs(det) - 0.005, 0.0);
  float lim = 0.07;
  float adet = sign(det) * lim * (1.0 - exp(-abs(det) / max(lim, 1e-5)));
  float y0 = lum(col);
  float y2 = y0 + uAmount * adet;
  vec3 mn = min(min(min(min(a, b), min(c, d)), min(min(e, f), min(g, h))), i);
  vec3 mx = max(max(max(max(a, b), max(c, d)), max(max(e, f), max(g, h))), i);
  y2 = clamp(y2, lum(mn) - uHalo, lum(mx) + uHalo);
  col *= (y0 > 1e-5) ? (y2 / y0) : 1.0;
  col = (col - 0.5) * 1.05 + 0.5;
  float y = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(y), col, 1.04);
  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error(log || 'shader compile failed');
    }
    return sh;
  }
  function program(gl, vs, fs) {
    const p = gl.createProgram();
    const vsh = compile(gl, gl.VERTEX_SHADER, vs);
    const fsh = compile(gl, gl.FRAGMENT_SHADER, fs);
    gl.attachShader(p, vsh);
    gl.attachShader(p, fsh);
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    gl.deleteShader(vsh); gl.deleteShader(fsh);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link failed');
    return p;
  }
  function makeTex(gl) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  function locs(gl, p) {
    return {
      uTex: gl.getUniformLocation(p, 'uTex'),
      uTexSize: gl.getUniformLocation(p, 'uTexSize'),
      uCrop: gl.getUniformLocation(p, 'uCrop'),
      uDest: gl.getUniformLocation(p, 'uDest'),
      uOutSize: gl.getUniformLocation(p, 'uOutSize'),
      uSharp: gl.getUniformLocation(p, 'uSharp'),
      uAmount: gl.getUniformLocation(p, 'uAmount'),
      uHalo: gl.getUniformLocation(p, 'uHalo'),
      uRadius: gl.getUniformLocation(p, 'uRadius')
    };
  }

  // ----- CSS/SVG 폴백 (전체화면 <video>, CORS 막힌 영상) -----
  // 화면 확대 배율(화면 px / 원본 px)에 맞춘 반경의 언샤프 마스크. 3x3 커널은 확대된 화면에서 거의 안 보임.
  let fidSeq = 0;
  const SVGNS = 'http://www.w3.org/2000/svg';
  function svgHost(v) {
    const root = v.getRootNode ? v.getRootNode() : document;
    if (root && root !== document && root.nodeType === 11) return root; // ShadowRoot: url(#id)는 같은 트리 안에서만 찾음
    return document.body || document.documentElement;
  }
  function displayScale(v, s) {
    const W = v.clientWidth, H = v.clientHeight, VW = v.videoWidth, VH = v.videoHeight;
    if (!W || !H || !VW || !VH) return 1;
    const cr = cropRect(v, s), d = destRect(v, s);
    return Math.sqrt((d.w * W) / (cr.w * VW) * (d.h * H) / (cr.h * VH));
  }
  function ensureSvgFilters(v, s) {
    if (!s.fid) s.fid = 'v' + (++fidSeq) + Math.random().toString(36).slice(2, 6);
    const host = svgHost(v);
    const rootNode = host.getRootNode ? host.getRootNode() : document;
    let svg = rootNode.getElementById ? rootNode.getElementById('vfill-sharpen-svg') : null;
    if (!svg && rootNode.querySelector) svg = rootNode.querySelector('#vfill-sharpen-svg');
    if (!svg) {
      svg = document.createElementNS(SVGNS, 'svg');
      svg.id = 'vfill-sharpen-svg';
      svg.setAttribute('width', '0');
      svg.setAttribute('height', '0');
      svg.setAttribute('aria-hidden', 'true');
      svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
      host.appendChild(svg);
    }
    const scale = Math.max(1, displayScale(v, s));
    const dpr = window.devicePixelRatio || 1;
    const tStr = strengthT(s);
    const amtSharp = lerp2(tStr, 0.4, 1.5, 2.8);
    const amtF1 = lerp2(tStr, 0.4, 1.4, 2.6);
    const amtF2 = lerp2(tStr, 0.25, 0.7, 1.2);
    const amtF3 = lerp2(tStr, 0.2, 0.6, 1.15);
    // sharp: 단일 언샤프 / fsr: 원본 1px + 2px 두 반경 언샤프 (클램프 대신 적당한 양)
    const sig1 = Math.min(5, Math.max(0.6, 0.55 * scale)).toFixed(2);
    const sig2 = Math.min(9, Math.max(1.2, 1.25 * scale)).toFixed(2);
    const fine = Math.max(0.5, 0.5 / dpr).toFixed(2);
    const k2 = (amt) => (1 + amt).toFixed(3);
    const k3 = (amt) => (-amt).toFixed(3);
    const defs = {
      sharp: `<feGaussianBlur in="SourceGraphic" stdDeviation="${sig1}" edgeMode="duplicate" result="b1"/>` +
        `<feComposite in="SourceGraphic" in2="b1" operator="arithmetic" k1="0" k2="${k2(amtSharp)}" k3="${k3(amtSharp)}" k4="0"/>`,
      fsr: `<feGaussianBlur in="SourceGraphic" stdDeviation="${sig1}" edgeMode="duplicate" result="b1"/>` +
        `<feComposite in="SourceGraphic" in2="b1" operator="arithmetic" k1="0" k2="${k2(amtF1)}" k3="${k3(amtF1)}" k4="0" result="u1"/>` +
        `<feGaussianBlur in="SourceGraphic" stdDeviation="${sig2}" edgeMode="duplicate" result="b2"/>` +
        `<feComposite in="SourceGraphic" in2="b2" operator="arithmetic" k1="0" k2="${amtF2.toFixed(3)}" k3="${(-amtF2).toFixed(3)}" k4="0.5" result="d2"/>` +
        `<feComposite in="u1" in2="d2" operator="arithmetic" k1="0" k2="1" k3="1" k4="-0.5" result="u2"/>` +
        `<feGaussianBlur in="u2" stdDeviation="${fine}" result="u3"/>` +
        `<feComposite in="u2" in2="u3" operator="arithmetic" k1="0" k2="${k2(amtF3)}" k3="${k3(amtF3)}" k4="0"/>`
    };
    for (const mode of ['sharp', 'fsr']) {
      const id = `vfill-sharpen-${mode}-${s.fid}`;
      let f = svg.querySelector('#' + id);
      const key = mode + sig1 + sig2 + fine + tStr.toFixed(3);
      if (f && f.dataset.key === key) continue;
      if (!f) {
        f = document.createElementNS(SVGNS, 'filter');
        f.id = id;
        f.setAttribute('color-interpolation-filters', 'sRGB');
        f.setAttribute('x', '0'); f.setAttribute('y', '0');
        f.setAttribute('width', '1'); f.setAttribute('height', '1');
        f.setAttribute('filterUnits', 'objectBoundingBox');
        svg.appendChild(f);
      }
      f.innerHTML = defs[mode];
      f.dataset.key = key;
    }
  }

  function cssFilterFor(mode, s) {
    const fid = s && s.fid ? s.fid : '';
    const tStr = strengthT(s);
    if (mode === 'fsr') {
      const c = lerp2(tStr, 1.0, 1.06, 1.10).toFixed(3);
      const sat = lerp2(tStr, 1.0, 1.06, 1.08).toFixed(3);
      return `url(#vfill-sharpen-fsr-${fid}) contrast(${c}) saturate(${sat})`;
    }
    if (mode === 'sharp') {
      const c = lerp2(tStr, 1.0, 1.03, 1.07).toFixed(3);
      const sat = lerp2(tStr, 1.0, 1.03, 1.05).toFixed(3);
      return `url(#vfill-sharpen-sharp-${fid}) contrast(${c}) saturate(${sat})`;
    }
    return '';
  }
  function applyCssFilter(v, s) {
    ensureSvgFilters(v, s);
    const base = userFilter(v, s, null);
    const f = cssFilterFor(s.qmode, s);
    const want = base ? `${base} ${f}` : f;
    if (v.style.filter !== want) v.style.filter = want;
  }
  function isVfillFilter(f) { return !!(f && String(f).indexOf('vfill-sharpen') !== -1); }
  function userFilter(v, s, e) {
    const cand = (e && e.prevFilter != null) ? e.prevFilter
      : (s && s.userFilter != null) ? s.userFilter
      : (v && v.style.filter) || '';
    if (isVfillFilter(cand)) return '';
    return cand;
  }
  function rememberUserFilter(v, s) {
    if (s.userFilter == null) s.userFilter = userFilter(v, s, s.enh);
    return s.userFilter;
  }

  function teardownGL(v, s) {
    const e = s.enh;
    if (!e) return;
    if (e.rvfc != null && v.cancelVideoFrameCallback) {
      try { v.cancelVideoFrameCallback(e.rvfc); } catch (_) {}
    }
    e.rvfc = null; e.pending = false;
    if (e.raf) cancelAnimationFrame(e.raf);
    if (e.ro) try { e.ro.disconnect(); } catch (_) {}
    if (e.revealT) clearTimeout(e.revealT);
    v.removeEventListener('seeked', e.onRedraw);
    v.removeEventListener('loadeddata', e.onRedraw);
    v.removeEventListener('pause', e.onRedraw);
    v.removeEventListener('play', e.onPlay);
    if (e.onHover) { v.removeEventListener('pointermove', e.onHover); v.removeEventListener('pointerdown', e.onHover); }
    window.removeEventListener('resize', e.onRedraw);
    if (e.canvas && e.canvas.parentNode) e.canvas.parentNode.removeChild(e.canvas);
    if (e.gl) {
      const lose = e.gl.getExtension('WEBGL_lose_context');
      if (lose) try { lose.loseContext(); } catch (_) {}
    }
    if (e.parent && e.parent.dataset.vfillPos === '1') {
      e.parent.style.position = e.parentPos || '';
      delete e.parent.dataset.vfillPos;
    }
    s.enh = null;
  }

  function stopEnhance(v, s) {
    teardownGL(v, s);
    v.style.filter = userFilter(v, s, null);
    s.qfallback = false;
  }

  function useCssFallback(v, s, reason) {
    rememberUserFilter(v, s);
    teardownGL(v, s);
    s.qfallback = reason;
    applyCssFilter(v, s);
    if (reason === 'cors' && !s.qWarned) {
      toast('화질 개선: 기본 선명화 모드 (사이트 제한으로 GPU 모드 불가)');
      s.qWarned = true;
    }
  }

  function placeCanvas(v, c) {
    const parent = v.parentElement;
    if (!parent) return null;
    const ppos = getComputedStyle(parent).position;
    if (ppos === 'static' && parent.dataset.vfillPos !== '1') {
      parent.dataset.vfillPos = '1';
      parent.style.position = 'relative';
    }
    // getBoundingClientRect는 뷰포트 좌표(부모 테두리 박스, CSS transform 반영).
    // absolute left/top은 부모의 패딩 엣지 기준 로컬 좌표이므로 테두리와 스케일을 보정한다.
    const vr = v.getBoundingClientRect();
    const pr = parent.getBoundingClientRect();
    const sx = parent.offsetWidth ? (pr.width / parent.offsetWidth) : 1;
    const sy = parent.offsetHeight ? (pr.height / parent.offsetHeight) : 1;
    const left = (sx ? (vr.left - pr.left) / sx : 0) - parent.clientLeft + parent.scrollLeft;
    const top = (sy ? (vr.top - pr.top) / sy : 0) - parent.clientTop + parent.scrollTop;
    const width = sx ? vr.width / sx : vr.width;
    const height = sy ? vr.height / sy : vr.height;
    c.style.position = 'absolute';
    c.style.left = left + 'px';
    c.style.top = top + 'px';
    c.style.right = 'auto';
    c.style.bottom = 'auto';
    c.style.width = width + 'px';
    c.style.height = height + 'px';
    c.style.margin = '0';
    c.style.padding = '0';
    c.style.border = '0';
    c.style.transform = 'none';
    c.style.transformOrigin = '0 0';
    c.style.boxSizing = 'border-box';
    c.style.maxWidth = 'none';
    c.style.maxHeight = 'none';
    c.style.pointerEvents = 'none';
    c.style.display = 'block';
    const vz = getComputedStyle(v).zIndex;
    const wantZ = (vz && vz !== 'auto') ? vz : '';
    if (c.style.zIndex !== wantZ) c.style.zIndex = wantZ;
    const dpr = window.devicePixelRatio || 1;
    const bw = Math.max(1, Math.round(vr.width * dpr));
    const bh = Math.max(1, Math.round(vr.height * dpr));
    if (c.width !== bw) c.width = bw;
    if (c.height !== bh) c.height = bh;
    return parent;
  }

  function initGL(v, s) {
    const c = document.createElement('canvas');
    c.className = 'vfill-enhance';
    c.style.pointerEvents = 'none';
    const parent = v.parentElement;
    if (!parent) return null;
    if (v.nextSibling) parent.insertBefore(c, v.nextSibling);
    else parent.appendChild(c);
    const gl = c.getContext('webgl2', {
      alpha: false,
      premultipliedAlpha: false,
      antialias: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance'
    });
    if (!gl) { parent.removeChild(c); return null; }
    let sharpProg, easuProg, rcasProg;
    try {
      sharpProg = program(gl, VS, FS_SHARP);
      easuProg = program(gl, VS, FS_EASU);
      rcasProg = program(gl, VS, FS_RCAS);
    } catch (err) {
      parent.removeChild(c);
      return null;
    }
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const videoTex = makeTex(gl);
    const fboTex = makeTex(gl);
    const fbo = gl.createFramebuffer();
    rememberUserFilter(v, s);
    const ppos = parent.style.position || '';
    return {
      canvas: c, gl, sharpProg, easuProg, rcasProg,
      sharpLoc: locs(gl, sharpProg),
      easuLoc: locs(gl, easuProg),
      rcasLoc: locs(gl, rcasProg),
      buf, vao, videoTex, fboTex, fbo, fboW: 0, fboH: 0,
      parent, parentPos: ppos,
      rvfc: null, raf: 0, pending: false, ro: null, onRedraw: null, onPlay: null, onHover: null, revealT: 0
    };
  }

  function ensureFbo(e, w, h) {
    const gl = e.gl;
    if (e.fboW === w && e.fboH === h) return;
    gl.bindTexture(gl.TEXTURE_2D, e.fboTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, e.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, e.fboTex, 0);
    e.fboW = w; e.fboH = h;
  }

  function uploadVideo(gl, tex, v) {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, v);
  }

  function setCommon(gl, loc, v, s, w, h) {
    const crop = cropRect(v, s);
    const dest = destRect(v, s);
    gl.uniform1i(loc.uTex, 0);
    gl.uniform2f(loc.uTexSize, v.videoWidth, v.videoHeight);
    gl.uniform4f(loc.uCrop, crop.x, crop.y, crop.w, crop.h);
    gl.uniform4f(loc.uDest, dest.x, dest.y, dest.w, dest.h);
    gl.uniform2f(loc.uOutSize, w, h);
  }

  function drawEnhance(v, s) {
    const e = s.enh;
    if (!e || !e.gl || s.qfallback || s.qmode === 'off') return;
    if (deepFsEl() === v) { useCssFallback(v, s, 'fs'); apply(v); return; }
    if (!v.videoWidth) return;
    const gl = e.gl;
    if (gl.isContextLost()) { useCssFallback(v, s, 'cors'); apply(v); return; }
    placeCanvas(v, e.canvas);
    const w = e.canvas.width, h = e.canvas.height;
    try { uploadVideo(gl, e.videoTex, v); }
    catch (err) { useCssFallback(v, s, 'cors'); apply(v); return; }
    gl.bindVertexArray(e.vao);
    gl.activeTexture(gl.TEXTURE0);
    // 출력 px / 원본 px (확대 배율)
    const crop = cropRect(v, s), dest = destRect(v, s);
    const scale = Math.max(1, Math.min(w / Math.max(1, crop.w * v.videoWidth * dest.w), h / Math.max(1, crop.h * v.videoHeight * dest.h)));
    if (s.qmode === 'fsr') {
      ensureFbo(e, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, e.fbo);
      gl.viewport(0, 0, w, h);
      gl.useProgram(e.easuProg);
      gl.bindTexture(gl.TEXTURE_2D, e.videoTex);
      setCommon(gl, e.easuLoc, v, s, w, h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.useProgram(e.rcasProg);
      gl.bindTexture(gl.TEXTURE_2D, e.fboTex);
      gl.uniform1i(e.rcasLoc.uTex, 0);
      gl.uniform2f(e.rcasLoc.uOutSize, w, h);
      const u = sharpUniforms(s, 'fsr');
      gl.uniform1f(e.rcasLoc.uSharp, u.uSharp);
      gl.uniform1f(e.rcasLoc.uAmount, u.uAmount);
      gl.uniform1f(e.rcasLoc.uHalo, u.uHalo);
      gl.uniform1f(e.rcasLoc.uRadius, Math.min(4, Math.max(1, scale * 0.6)));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.useProgram(e.sharpProg);
      gl.bindTexture(gl.TEXTURE_2D, e.videoTex);
      setCommon(gl, e.sharpLoc, v, s, w, h);
      const u = sharpUniforms(s, 'sharp');
      gl.uniform1f(e.sharpLoc.uSharp, u.uSharp);
      gl.uniform1f(e.sharpLoc.uAmount, u.uAmount);
      gl.uniform1f(e.sharpLoc.uHalo, u.uHalo);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    const uf = userFilter(v, s, null);
    if (v.style.filter !== uf) v.style.filter = uf;
  }

  function armFrameLoop(v, s) {
    const e = s.enh;
    if (!e) return;
    const tick = () => {
      e.pending = false; e.rvfc = null; e.raf = 0;
      if (st.get(v) !== s || s.qmode === 'off' || s.qfallback || s.enh !== e) return;
      drawEnhance(v, s);
      if (s.enh !== e || s.qfallback) return;
      request();
    };
    const request = () => {
      e.pending = true;
      if (v.requestVideoFrameCallback) e.rvfc = v.requestVideoFrameCallback(tick);
      else e.raf = requestAnimationFrame(tick);
    };
    if (e.rvfc != null && v.cancelVideoFrameCallback) {
      try { v.cancelVideoFrameCallback(e.rvfc); } catch (_) {}
    }
    if (e.raf) { cancelAnimationFrame(e.raf); e.raf = 0; }
    e.rvfc = null; e.pending = false;
    drawEnhance(v, s);
    if (s.enh === e && !s.qfallback) request();
  }

  function syncEnhance(v, s) {
    if (!s || s.qmode === 'off') { if (s) stopEnhance(v, s); return; }
    if (deepFsEl() === v) {
      // <video> 자체가 전체화면이면 위에 캔버스를 올릴 수 없으므로 SVG 폴백
      if (s.qfallback !== 'fs' || s.enh) useCssFallback(v, s, 'fs');
      else applyCssFilter(v, s);
      return;
    }
    if (s.qfallback === 'cors') { applyCssFilter(v, s); return; }
    if (s.qfallback === 'fs') {
      // 전체화면에서 나왔으면 WebGL을 다시 시도
      s.qfallback = false;
      v.style.filter = userFilter(v, s, null);
    }
    if (!s.enh || !s.enh.gl || s.enh.gl.isContextLost()) {
      if (s.enh) teardownGL(v, s);
      const e = initGL(v, s);
      if (!e) { useCssFallback(v, s, 'cors'); return; }
      s.enh = e;
      e.onRedraw = () => { if (st.get(v) === s && s.qmode !== 'off' && s.enh === e) drawEnhance(v, s); };
      e.onPlay = () => { if (st.get(v) === s && s.qmode !== 'off' && s.enh === e && !e.pending) armFrameLoop(v, s); };
      // 기본 <video controls> 막대가 캔버스에 가리지 않도록, 마우스를 움직이면 하단 막대 영역을 잠시 비움
      e.onHover = () => {
        if (!v.controls || s.enh !== e) return;
        e.canvas.style.clipPath = 'inset(0 0 64px 0)';
        clearTimeout(e.revealT);
        e.revealT = setTimeout(() => { if (e.canvas) e.canvas.style.clipPath = ''; }, 2500);
      };
      v.addEventListener('seeked', e.onRedraw);
      v.addEventListener('loadeddata', e.onRedraw);
      v.addEventListener('pause', e.onRedraw);
      v.addEventListener('play', e.onPlay);
      v.addEventListener('pointermove', e.onHover);
      v.addEventListener('pointerdown', e.onHover);
      window.addEventListener('resize', e.onRedraw);
      if (typeof ResizeObserver === 'function') {
        e.ro = new ResizeObserver(e.onRedraw);
        e.ro.observe(v);
        if (v.parentElement) e.ro.observe(v.parentElement);
      }
      armFrameLoop(v, s);
      return;
    }
    // 이미 돌고 있으면 루프를 재시작하지 않고 한 장만 다시 그림 (자르기 영역 변경 반영)
    if (!s.enh.pending) armFrameLoop(v, s);
    else if (v.paused) drawEnhance(v, s);
  }

  function setQuality(v, s, mode) {
    s.qmode = mode;
    if (mode === 'off') {
      stopEnhance(v, s);
      apply(v);
      toast(QLABEL.off);
      return;
    }
    s.qfallback = false;
    syncEnhance(v, s);
    apply(v);
    if (s.qfallback === 'cors') toast(QLABEL[mode] + ' (사이트 제한: 기본 방식)');
    else toast(QLABEL[mode]);
  }

  function relayKeepBg(on) {
    on = !!on;
    defaults.keepbg = on;
    try { document.documentElement.setAttribute('data-vfill-keepbg', on ? '1' : '0'); } catch (e) {}
    try {
      window.dispatchEvent(new CustomEvent('vfill-keepbg', { detail: on }));
    } catch (e) {}
  }
  function applyKeepBg(on, { silent } = {}) {
    on = !!on;
    defaults.keepbg = on;
    if (extOk() && chrome.storage && chrome.storage.local) {
      try { chrome.storage.local.set({ vfillKeepBg: on }); } catch (e) {}
    }
    try { chrome.runtime.sendMessage({ type: 'vfill-keepbg-sync', enabled: on }); } catch (e) {}
    relayKeepBg(on);
    if (!silent) toast(on ? '백그라운드 재생 유지 켜짐' : '백그라운드 재생 유지 꺼짐');
    const v = pickVideo();
    const s = v && st.get(v);
    const res = s ? statePayload(s) : {
      ok: true, hasVideo: false,
      mode: defaults.mode, qmode: defaults.qmode, manual: 1,
      qfallback: false, strength: defaults.strength, keepbg: on
    };
    res.keepbg = on;
    if (s) publish(s);
    return res;
  }
  let keepBgResumeBound = false;
  function bindKeepBgResume() {
    if (keepBgResumeBound) return;
    keepBgResumeBound = true;
    let lastVis = 0, lastUser = 0;
    const markVis = () => { lastVis = Date.now(); };
    const markUser = () => { lastUser = Date.now(); };
    document.addEventListener('visibilitychange', markVis, true);
    window.addEventListener('blur', markVis, true);
    window.addEventListener('pagehide', markVis, true);
    document.addEventListener('pointerdown', e => {
      const t = e.target;
      if (t && t.closest && t.closest('video, audio, [controls]')) markUser();
    }, true);
    document.addEventListener('keydown', e => {
      const k = e.key || e.code || '';
      if (k === ' ' || k === 'Spacebar' || k === 'Space' || k === 'k' || k === 'K' ||
          k === 'MediaPlayPause' || e.code === 'Space') markUser();
    }, true);
    document.addEventListener('pause', e => {
      if (!defaults.keepbg) return;
      const v = e.target;
      if (!v || (v.tagName !== 'VIDEO' && v.tagName !== 'AUDIO')) return;
      if (Date.now() - lastUser < 400) return;
      if (Date.now() - lastVis > 300) return;
      const resume = () => {
        if (!defaults.keepbg || !v.paused) return;
        const p = v.play();
        if (p && p.catch) p.catch(() => {});
      };
      try { resume(); } catch (err) {}
      setTimeout(resume, 0);
    }, true);
  }

  function saveDefaults(part) {
    if (part.mode !== undefined) defaults.mode = part.mode;
    if (part.qmode !== undefined) defaults.qmode = part.qmode;
    if (part.strength !== undefined) defaults.strength = clampStrength(part.strength);
    if (part.keepbg !== undefined) defaults.keepbg = !!part.keepbg;
    if (!extOk() || !chrome.storage || !chrome.storage.local) return;
    try {
      chrome.storage.local.set({
        vfillMode: defaults.mode,
        vfillQmode: defaults.qmode,
        vfillStrength: defaults.strength,
        vfillKeepBg: !!defaults.keepbg
      });
    } catch (e) {}
  }
  function statePayload(s) {
    return {
      ok: true,
      hasVideo: true,
      mode: s.mode,
      qmode: s.qmode,
      manual: s.manual || 1,
      qfallback: s.qfallback || false,
      strength: clampStrength(s.strength != null ? s.strength : defaults.strength),
      keepbg: !!defaults.keepbg
    };
  }
  function publish(s) {
    try {
      document.documentElement.setAttribute('data-vfill-state', JSON.stringify({
        mode: s.mode, qmode: s.qmode, manual: +(s.manual || 1).toFixed(4),
        strength: clampStrength(s.strength != null ? s.strength : defaults.strength),
        qfallback: s.qfallback || false,
        keepbg: !!defaults.keepbg
      }));
    } catch (e) {}
  }
  function reapplyQuality(v, s) {
    if (!s || s.qmode === 'off') return;
    if (s.qfallback) { applyCssFilter(v, s); apply(v); return; }
    syncEnhance(v, s);
    apply(v);
  }
  function applyStrength(val, { silent } = {}) {
    const n = clampStrength(val);
    defaults.strength = n;
    saveDefaults({ strength: n });
    allVideos().forEach(v => {
      const s = st.get(v);
      if (!s) return;
      s.strength = n;
      reapplyQuality(v, s);
    });
    const v = pickVideo();
    if (!v) return { ok: true, hasVideo: false, strength: n, mode: defaults.mode, qmode: defaults.qmode, manual: 1, keepbg: !!defaults.keepbg };
    let s = st.get(v); if (!s) { s = makeState(); s.strength = n; st.set(v, s); }
    else s.strength = n;
    bindLayout(v, s);
    reapplyQuality(v, s);
    if (!silent) toast(`선명도 세기 ${n}%`);
    loop();
    publish(s);
    return statePayload(s);
  }
  function handleCmd(cmd, value) {
    if (cmd === 'set-keepbg') return applyKeepBg(!!value);
    if (cmd === 'toggle-keepbg') return applyKeepBg(!defaults.keepbg);
    if (cmd === 'set-strength') return applyStrength(value, { silent: true });
    if (cmd === 'nudge-strength') {
      const v0 = pickVideo();
      const s0 = v0 && st.get(v0);
      const cur = clampStrength((s0 && s0.strength != null) ? s0.strength : defaults.strength);
      return applyStrength(cur + (Number(value) || 0), { silent: false });
    }
    const v = pickVideo();
    if (!v) return null;
    let s = st.get(v); if (!s) { s = makeState(); st.set(v, s); }
    bindLayout(v, s);
    if (cmd === 'get-state') {
      publish(s);
      return statePayload(s);
    }
    if (cmd === 'set-mode' && MODES.includes(value)) {
      s.mode = value;
      s.box = null;
      s.manual = 1;
      toast(LABEL[s.mode]);
      if (value !== 'off') refresh(v);
      apply(v);
      saveDefaults({ mode: s.mode });
    } else if (cmd === 'set-quality' && QMODES.includes(value)) {
      setQuality(v, s, value);
      saveDefaults({ qmode: s.qmode });
    } else if (cmd === 'zoom-in') {
      if (s.mode === 'off') s.mode = 'fit';
      s.manual *= 1.1;
      toast(`확대 ${Math.round(s.manual * 100)}%`);
      refresh(v); apply(v);
      saveDefaults({ mode: s.mode });
    } else if (cmd === 'zoom-out') {
      if (s.mode === 'off') s.mode = 'fit';
      s.manual /= 1.1;
      toast(`확대 ${Math.round(s.manual * 100)}%`);
      refresh(v); apply(v);
      saveDefaults({ mode: s.mode });
    } else if (cmd === 'reset') {
      s.mode = 'off'; s.box = null; s.manual = 1;
      toast(LABEL.off);
      apply(v);
      saveDefaults({ mode: 'off' });
    } else {
      return statePayload(s);
    }
    loop();
    publish(s);
    return statePayload(s);
  }

  document.addEventListener('keydown', e => {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const key = (e.key || '').toLowerCase();
    const code = e.code;
    const isZ = code === 'KeyZ' || key === 'z';
    const isQ = code === 'KeyQ' || key === 'q';
    const isEq = code === 'Equal' || code === 'NumpadAdd' || key === '=' || key === '+';
    const isMinus = code === 'Minus' || code === 'NumpadSubtract' || key === '-';
    const is0 = code === 'Digit0' || code === 'Numpad0' || key === '0';
    const isLBr = code === 'BracketLeft' || key === '[';
    const isRBr = code === 'BracketRight' || key === ']';
    const isB = code === 'KeyB' || key === 'b';
    if (!isZ && !isQ && !isEq && !isMinus && !is0 && !isLBr && !isRBr && !isB) return;
    const v = pickVideo(); if (!v && !isLBr && !isRBr && !isB) return;
    e.preventDefault(); e.stopPropagation();
    if (isB) { handleCmd('toggle-keepbg'); return; }
    if (isLBr) { handleCmd('nudge-strength', -10); return; }
    if (isRBr) { handleCmd('nudge-strength', 10); return; }
    if (!v) return;
    let s = st.get(v); if (!s) { s = makeState(); st.set(v, s); }
    bindLayout(v, s);
    if (isQ) handleCmd('set-quality', QMODES[(QMODES.indexOf(s.qmode) + 1) % QMODES.length]);
    else if (isZ) handleCmd('set-mode', MODES[(MODES.indexOf(s.mode) + 1) % MODES.length]);
    else if (isEq) handleCmd('zoom-in');
    else if (isMinus) handleCmd('zoom-out');
    else if (is0) handleCmd('reset');
  }, true);

  function requestLayout(v) {
    const s = st.get(v); if (!s) return;
    apply(v);
    if (s.qmode !== 'off') syncEnhance(v, s);
  }
  function bindLayout(v, s) {
    if (!s || s.layoutBound) return;
    s.layoutBound = true;
    const onLayout = () => {
      if (st.get(v) !== s) return;
      if (s.layoutT) cancelAnimationFrame(s.layoutT);
      s.layoutT = requestAnimationFrame(() => {
        s.layoutT = 0;
        if (st.get(v) === s) requestLayout(v);
      });
    };
    s.onLayout = onLayout;
    v.addEventListener('loadedmetadata', onLayout);
    v.addEventListener('loadeddata', onLayout);
    v.addEventListener('resize', onLayout);
    if (typeof ResizeObserver === 'function') {
      s.layoutRo = new ResizeObserver(onLayout);
      s.layoutRo.observe(v);
      if (v.parentElement) s.layoutRo.observe(v.parentElement);
    }
  }
  const reapply = () => setTimeout(() => allVideos().forEach(v => {
    const s = st.get(v); if (!s) return;
    requestLayout(v);
  }), 200);
  document.addEventListener('fullscreenchange', reapply);
  window.addEventListener('resize', reapply);
  document.addEventListener('loadedmetadata', e => {
    const t = e.target;
    if (!t || t.tagName !== 'VIDEO') return;
    const s = st.get(t); if (!s) return;
    requestLayout(t);
  }, true);

  function scanAndAttach() {
    if (defaults.mode === 'off' && defaults.qmode === 'off') return;
    let any = false;
    for (const v of allVideos()) {
      if (st.has(v)) continue;
      if (!v.videoWidth || v.getBoundingClientRect().width <= 50) continue;
      const s = makeState();
      st.set(v, s);
      bindLayout(v, s);
      if (s.mode !== 'off') refresh(v);
      apply(v);
      if (s.qmode !== 'off') syncEnhance(v, s);
      publish(s);
      any = true;
    }
    if (any) loop();
  }
  function loadDefaults() {
    if (!extOk() || !chrome.storage || !chrome.storage.local) return;
    try {
      chrome.storage.local.get(['vfillMode', 'vfillQmode', 'vfillStrength', 'vfillKeepBg'], d => {
        try { if (chrome.runtime.lastError) return; } catch (e) {}
        if (d && MODES.includes(d.vfillMode)) defaults.mode = d.vfillMode;
        if (d && QMODES.includes(d.vfillQmode)) defaults.qmode = d.vfillQmode;
        if (d && d.vfillStrength != null) defaults.strength = clampStrength(d.vfillStrength);
        if (d && d.vfillKeepBg != null) {
          defaults.keepbg = !!d.vfillKeepBg;
          relayKeepBg(defaults.keepbg);
        }
        bindKeepBgResume();
        scanAndAttach();
      });
    } catch (e) {}
  }
  if (extOk()) {
    try {
      document.documentElement.setAttribute('data-vfill-ext', chrome.runtime.id);
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (!msg || msg.type !== 'vfill') return;
        const res = handleCmd(msg.cmd, msg.value);
        if (!res) return;
        sendResponse(res);
      });
    } catch (e) {}
    loadDefaults();
    bindKeepBgResume();
    setInterval(scanAndAttach, 2000);
  }

  window.__vfillDebug = {
    pick: pickVideo,
    cmd: handleCmd,
    of(v) {
      const vid = v || pickVideo();
      const s = st.get(vid);
      if (!s) return null;
      return {
        mode: s.mode, qmode: s.qmode, qfallback: s.qfallback, box: s.box, manual: s.manual, keepbg: !!defaults.keepbg,
        strength: clampStrength(s.strength != null ? s.strength : defaults.strength),
        hasGL: !!(s.enh && s.enh.gl && !s.enh.gl.isContextLost()),
        hasCanvas: !!(s.enh && s.enh.canvas && s.enh.canvas.parentNode),
        canvasSize: s.enh && s.enh.canvas ? [s.enh.canvas.width, s.enh.canvas.height] : null,
        videoOpacity: v ? v.style.opacity : (pickVideo() || {}).style?.opacity,
        videoFilter: (v || pickVideo() || {}).style?.filter,
        crop: s && (v || pickVideo()) ? cropRect(v || pickVideo(), s) : null,
        inlineTransform: vid.style.transform,
        computedTransform: getComputedStyle(vid).transform,
        objectViewBox: vid.style.getPropertyValue('object-view-box'),
        objectPosition: getComputedStyle(vid).objectPosition,
        videoRect: { left: vid.getBoundingClientRect().left, top: vid.getBoundingClientRect().top, width: vid.getBoundingClientRect().width, height: vid.getBoundingClientRect().height },
        canvasRect: (s.enh && s.enh.canvas) ? { left: s.enh.canvas.getBoundingClientRect().left, top: s.enh.canvas.getBoundingClientRect().top, width: s.enh.canvas.getBoundingClientRect().width, height: s.enh.canvas.getBoundingClientRect().height } : null
      };
    }
  };
})();
