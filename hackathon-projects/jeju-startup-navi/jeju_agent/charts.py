"""matplotlib 차트 렌더링(한글 폰트: 동봉 NanumGothic → 맑은 고딕 → 시스템 폰트)."""
from __future__ import annotations
from pathlib import Path
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from .config import ROOT

_FONT_READY = False


def setup_font():
    global _FONT_READY
    if _FONT_READY:
        return
    for p in (ROOT / "fonts").glob("*.ttf"):
        font_manager.fontManager.addfont(str(p))
    names = {f.name for f in font_manager.fontManager.ttflist}
    for cand in ("NanumGothic", "Malgun Gothic", "Noto Sans CJK KR", "AppleGothic"):
        if cand in names:
            plt.rcParams["font.family"] = cand
            break
    plt.rcParams["axes.unicode_minus"] = False
    _FONT_READY = True


COL = "#1f6f8b"; COL2 = "#f2a541"; HL = "#e4572e"


def render(chart: dict, path: Path) -> Path | None:
    if not chart:
        return None
    setup_font()
    t = chart["type"]
    fig, ax = plt.subplots(figsize=(7.2, 3.6), dpi=110)
    if t == "line":
        x = chart["x"]; ax.plot(range(len(x)), chart["y"], color=COL, lw=2)
        step = max(1, len(x) // 10)
        ax.set_xticks(range(0, len(x), step)); ax.set_xticklabels(x[::step], rotation=45, fontsize=8)
        for i, lab in enumerate(x):
            if lab.endswith("-01"):
                ax.axvline(i, color="#ddd", lw=0.8, zorder=0)
        ax.set_ylabel(chart.get("ylabel", ""))
    elif t == "bar":
        ax.bar(chart["x"], chart["y"], color=[HL if v == max(chart["y"]) else (COL2 if v == min(chart["y"]) else COL) for v in chart["y"]])
        if chart.get("hline"):
            ax.axhline(chart["hline"], color="#555", ls="--", lw=1)
        ax.set_ylabel(chart.get("ylabel", ""))
    elif t == "bar2":
        import numpy as np
        x = np.arange(len(chart["labels"])); w = 0.38
        ax.bar(x - w / 2, chart["a"], w, label=chart["a_label"], color=COL)
        ax.bar(x + w / 2, chart["b"], w, label=chart["b_label"], color=COL2)
        for i, (a, b) in enumerate(zip(chart["a"], chart["b"])):
            ax.text(i - w / 2, a + 1, f"{a:.1f}", ha="center", fontsize=8); ax.text(i + w / 2, b + 1, f"{b:.1f}", ha="center", fontsize=8)
        ax.set_xticks(x); ax.set_xticklabels(chart["labels"]); ax.legend(); ax.set_ylabel(chart.get("ylabel", ""))
    elif t == "barh":
        labels = chart["labels"]; vals = chart["values"]
        cols = [HL if lab == chart.get("highlight") else COL for lab in labels]
        ax.barh(labels, vals, color=cols)
        for i, v in enumerate(vals):
            ax.text(v, i, f" {v:,.0f}" if v >= 100 else f" {v:,.1f}", va="center", fontsize=8)
        ax.set_xlabel(chart.get("xlabel", "")); ax.tick_params(axis="y", labelsize=8)
    ax.set_title(chart.get("title", ""), fontsize=10)
    ax.spines[["top", "right"]].set_visible(False)
    fig.tight_layout()
    path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(path); plt.close(fig)
    return path


def render_points(points, title, path: Path, bg_points=None) -> Path | None:
    if not points:
        return None
    setup_font()
    fig, ax = plt.subplots(figsize=(5, 4), dpi=110)
    if bg_points:
        ax.scatter([p[0] for p in bg_points], [p[1] for p in bg_points], s=2, color="#ccc", label="전체 상가")
    ax.scatter([p[0] for p in points], [p[1] for p in points], s=8, color=HL, label="동종 점포")
    ax.set_title(title, fontsize=10); ax.set_xlabel("경도"); ax.set_ylabel("위도"); ax.legend(fontsize=8)
    ax.set_aspect("equal", adjustable="datalim"); ax.locator_params(axis="x", nbins=4); ax.tick_params(labelsize=8)
    fig.tight_layout(); path.parent.mkdir(parents=True, exist_ok=True); fig.savefig(path); plt.close(fig)
    return path
