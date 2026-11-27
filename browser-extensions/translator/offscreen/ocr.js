const LANGS = "eng+jpn+chi_sim+chi_tra+rus";
let workerPromise = null;

function workerOptions() {
  return {
    workerPath: chrome.runtime.getURL("vendor/tesseract/worker.min.js"),
    corePath: chrome.runtime.getURL("vendor/tesseract/tesseract-core-simd-lstm.wasm.js"),
    langPath: "https://cdn.jsdelivr.net/gh/naptha/tessdata@gh-pages/4.0.0_fast",
    workerBlobURL: false,
    gzip: true,
    cacheMethod: "write",
  };
}

function getWorker() {
  if (!workerPromise) {
    workerPromise = Tesseract.createWorker(LANGS, 1, workerOptions()).catch((error) => {
      workerPromise = null;
      throw error;
    });
  }
  return workerPromise;
}

async function toCanvas(bytes) {
  const blob = new Blob([bytes]);
  const bitmap = await createImageBitmap(blob);
  const maxEdge = 1600;
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  if (typeof bitmap.close === "function") bitmap.close();
  return { canvas, width, height };
}

async function recognize(bytes) {
  const buffer = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (!buffer.byteLength) throw new Error("이미지 데이터가 비어 있습니다.");
  const { canvas, width, height } = await toCanvas(buffer);
  const worker = await getWorker();
  const result = await worker.recognize(canvas);
  const lines = (result?.data?.lines || []).map((line) => ({
    text: line.text || "",
    confidence: line.confidence,
    bbox: line.bbox,
  }));
  return { ok: true, width, height, lines };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "offscreen-ocr") return undefined;
  recognize(message.bytes)
    .then(sendResponse)
    .catch((error) => {
      workerPromise = null;
      sendResponse({ ok: false, error: error?.message || "이미지에서 글자를 읽지 못했습니다." });
    });
  return true;
});
