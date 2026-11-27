(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.BktOcrMap = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const MIN_BATCH = 80;
  const MIN_CLICK = 40;

  function shouldSkipImage(width, height, mode) {
    const min = mode === "batch" ? MIN_BATCH : MIN_CLICK;
    if (!width || !height) return true;
    return width < min || height < min;
  }

  function prepareOcrBlocks(lines, options = {}) {
    const minConfidence = options.minConfidence ?? 40;
    const cleaned = [];
    for (const line of lines || []) {
      const text = String(line.text || "").replace(/\s+/g, " ").trim();
      if (text.length < 2) continue;
      if (!/[\p{L}]/u.test(text)) continue;
      const confidence = Number(line.confidence ?? 80);
      if (Number.isFinite(confidence) && confidence >= 0 && confidence < minConfidence) continue;
      const box = line.bbox || {};
      const x0 = Number(box.x0 ?? 0);
      const y0 = Number(box.y0 ?? 0);
      const x1 = Number(box.x1 ?? 0);
      const y1 = Number(box.y1 ?? 0);
      if (x1 - x0 < 4 || y1 - y0 < 4) continue;
      cleaned.push({ text, confidence, bbox: { x0, y0, x1, y1 } });
    }
    return mergeLines(cleaned);
  }

  function canMerge(previous, next) {
    const height = Math.max(8, previous.bbox.y1 - previous.bbox.y0);
    const gap = next.bbox.y0 - previous.bbox.y1;
    const sameColumn = Math.abs(previous.bbox.x0 - next.bbox.x0) < Math.max(28, height);
    return sameColumn && gap >= -6 && gap < height * 0.65;
  }

  function mergeLines(lines) {
    const sorted = [...lines].sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
    const groups = [];
    for (const line of sorted) {
      const previous = groups[groups.length - 1];
      if (previous && canMerge(previous, line)) {
        previous.text = `${previous.text} ${line.text}`.replace(/\s+/g, " ").trim();
        previous.bbox.x0 = Math.min(previous.bbox.x0, line.bbox.x0);
        previous.bbox.y0 = Math.min(previous.bbox.y0, line.bbox.y0);
        previous.bbox.x1 = Math.max(previous.bbox.x1, line.bbox.x1);
        previous.bbox.y1 = Math.max(previous.bbox.y1, line.bbox.y1);
        previous.confidence = Math.min(previous.confidence, line.confidence);
      } else {
        groups.push({
          text: line.text,
          confidence: line.confidence,
          bbox: { ...line.bbox },
        });
      }
    }
    return groups;
  }

  function mapBlocksToOverlay(blocks, layout) {
    const ocrWidth = layout.ocrWidth || layout.naturalWidth || 1;
    const ocrHeight = layout.ocrHeight || layout.naturalHeight || 1;
    const contentWidth = layout.contentWidth || layout.displayWidth || ocrWidth;
    const contentHeight = layout.contentHeight || layout.displayHeight || ocrHeight;
    const offsetX = layout.offsetX || 0;
    const offsetY = layout.offsetY || 0;
    const scaleX = contentWidth / ocrWidth;
    const scaleY = contentHeight / ocrHeight;
    return (blocks || []).map((block) => {
      const box = block.bbox;
      const width = Math.max(12, (box.x1 - box.x0) * scaleX);
      const height = Math.max(16, (box.y1 - box.y0) * scaleY);
      return {
        original: block.text,
        text: block.translation || block.text,
        left: offsetX + box.x0 * scaleX,
        top: offsetY + box.y0 * scaleY,
        width,
        height,
        fontSize: Math.max(11, Math.min(32, height * 0.72)),
      };
    });
  }

  function imageContentBox(displayWidth, displayHeight, naturalWidth, naturalHeight, objectFit) {
    const fit = objectFit || "fill";
    if (!naturalWidth || !naturalHeight || fit === "fill" || fit === "none") {
      return { offsetX: 0, offsetY: 0, contentWidth: displayWidth, contentHeight: displayHeight };
    }
    const scale = fit === "cover"
      ? Math.max(displayWidth / naturalWidth, displayHeight / naturalHeight)
      : Math.min(displayWidth / naturalWidth, displayHeight / naturalHeight);
    const contentWidth = naturalWidth * scale;
    const contentHeight = naturalHeight * scale;
    return {
      offsetX: (displayWidth - contentWidth) / 2,
      offsetY: (displayHeight - contentHeight) / 2,
      contentWidth,
      contentHeight,
    };
  }

  return {
    MIN_BATCH,
    MIN_CLICK,
    shouldSkipImage,
    prepareOcrBlocks,
    mapBlocksToOverlay,
    imageContentBox,
  };
});
