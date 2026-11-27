const sourceEl = document.querySelector("#source");
const translateBtn = document.querySelector("#translate");
const clearBtn = document.querySelector("#clear");
const resultCard = document.querySelector("#result-card");
const detectedEl = document.querySelector("#detected");
const resultEl = document.querySelector("#result");
const originalEl = document.querySelector("#original");
const noteEl = document.querySelector("#note");
const copyBtn = document.querySelector("#copy");
const statusEl = document.querySelector("#status");
const pageBtn = document.querySelector("#translate-page");
const restoreBtn = document.querySelector("#restore-page");
const imageBtn = document.querySelector("#translate-images");

let showOriginal = false;
let copiedText = "";

function setStatus(message, ok = false) {
  statusEl.textContent = message || "";
  statusEl.classList.toggle("ok", Boolean(ok && message));
}

function sendMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      const err = chrome.runtime.lastError;
      if (err) {
        reject(new Error("확장 프로그램과 연결이 끊겼습니다. 팝업을 다시 열어 주세요."));
        return;
      }
      resolve(response);
    });
  });
}

async function loadSettings() {
  const response = await sendMessage({ type: "get-settings" });
  showOriginal = Boolean(response?.settings?.showOriginal);
}

function renderResult(response, original) {
  resultCard.hidden = false;
  const engineName = response.engineLabel ? ` · ${response.engineLabel}` : "";
  detectedEl.textContent = response.skipped && response.src === "ko"
    ? "한국어"
    : `${response.label || "자동 감지"}${engineName}`;
  resultEl.textContent = response.skipped && response.src === "ko"
    ? "이 문장은 이미 한국어로 보입니다."
    : (response.text || "");
  copiedText = response.skipped && response.src === "ko" ? original : (response.text || "");
  if (showOriginal) {
    originalEl.hidden = false;
    originalEl.textContent = `원문\n${original}`;
  } else {
    originalEl.hidden = true;
    originalEl.textContent = "";
  }
  if (response.note) {
    noteEl.hidden = false;
    noteEl.textContent = response.note;
  } else {
    noteEl.hidden = true;
    noteEl.textContent = "";
  }
}

async function translateSource() {
  const text = sourceEl.value;
  if (!text.trim()) {
    setStatus("번역할 텍스트를 입력해 주세요.");
    sourceEl.focus();
    return;
  }
  translateBtn.disabled = true;
  setStatus("번역 중…", true);
  try {
    const response = await sendMessage({ type: "translate", text });
    if (!response?.ok) throw new Error(response?.error || "번역에 실패했습니다.");
    renderResult(response, text.trim());
    setStatus(response.skipped && response.src === "ko" ? "번역할 외국어가 없습니다." : "번역했습니다.", true);
  } catch (error) {
    setStatus(error?.message || "번역에 실패했습니다. 잠시 후 다시 시도해 주세요.");
  } finally {
    translateBtn.disabled = false;
  }
}

async function pageAction(action) {
  pageBtn.disabled = true;
  restoreBtn.disabled = true;
  imageBtn.disabled = true;
  const busy = action === "restore"
    ? "원문으로 되돌리는 중…"
    : action === "translate-images"
      ? "이미지 글자를 번역하는 중…"
      : "페이지를 번역하는 중…";
  setStatus(busy, true);
  try {
    const response = await sendMessage({ type: "page-action", action });
    if (!response?.ok) throw new Error(response?.error || "이 페이지에서는 번역할 수 없습니다.");
    setStatus(response.message || "작업을 마쳤습니다.", true);
  } catch (error) {
    setStatus(error?.message || "이 페이지에서는 번역할 수 없습니다.");
  } finally {
    pageBtn.disabled = false;
    restoreBtn.disabled = false;
    imageBtn.disabled = false;
  }
}

translateBtn.addEventListener("click", () => { translateSource().catch(() => {}); });
clearBtn.addEventListener("click", () => {
  sourceEl.value = "";
  resultCard.hidden = true;
  resultEl.textContent = "";
  copiedText = "";
  setStatus("");
  sourceEl.focus();
});
copyBtn.addEventListener("click", async () => {
  if (!copiedText) return;
  try {
    await navigator.clipboard.writeText(copiedText);
  } catch {
    const area = document.createElement("textarea");
    area.value = copiedText;
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  const previous = copyBtn.textContent;
  copyBtn.textContent = "복사했습니다";
  setTimeout(() => { copyBtn.textContent = previous; }, 1200);
});
pageBtn.addEventListener("click", () => { pageAction("translate").catch(() => {}); });
restoreBtn.addEventListener("click", () => { pageAction("restore").catch(() => {}); });
imageBtn.addEventListener("click", () => { pageAction("translate-images").catch(() => {}); });
document.querySelector("#open-options").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});
sourceEl.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    translateSource().catch(() => {});
  }
});

loadSettings().catch(() => {});
sourceEl.focus();
