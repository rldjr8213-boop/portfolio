const DEFAULTS = {
  floatingButton: true,
  showOriginal: false,
  engineMode: "auto",
  engine: "google",
  deeplKey: "",
  deeplEndpoint: "auto",
  papagoClientId: "",
  papagoClientSecret: "",
  azureKey: "",
  azureRegion: "",
  localEnabled: false,
  localBaseUrl: "http://localhost:11434",
  localModel: "qwen2.5:3b",
  localApiKey: "",
  ocrEngine: "tesseract",
  ocrModel: "qwen2.5vl",
};

const form = document.querySelector("#form");
const statusEl = document.querySelector("#status");
const fixedFields = document.querySelector("#fixed-fields");
const localStatus = document.querySelector("#local-status");

function mode() {
  return form.querySelector('input[name="engineMode"]:checked')?.value || "auto";
}

function syncMode() {
  fixedFields.hidden = mode() !== "fixed";
}

function readForm() {
  return {
    floatingButton: document.querySelector("#floatingButton").checked,
    showOriginal: document.querySelector("#showOriginal").checked,
    engineMode: mode(),
    engine: document.querySelector("#engine").value,
    deeplKey: document.querySelector("#deeplKey").value.trim(),
    deeplEndpoint: document.querySelector("#deeplEndpoint").value,
    papagoClientId: document.querySelector("#papagoClientId").value.trim(),
    papagoClientSecret: document.querySelector("#papagoClientSecret").value.trim(),
    azureKey: document.querySelector("#azureKey").value.trim(),
    azureRegion: document.querySelector("#azureRegion").value.trim(),
    localEnabled: document.querySelector("#localEnabled").checked,
    localBaseUrl: document.querySelector("#localBaseUrl").value.trim() || DEFAULTS.localBaseUrl,
    localModel: document.querySelector("#localModel").value.trim() || DEFAULTS.localModel,
    localApiKey: document.querySelector("#localApiKey").value.trim(),
    ocrEngine: document.querySelector("#ocrEngine").value,
    ocrModel: document.querySelector("#ocrModel").value.trim() || DEFAULTS.ocrModel,
  };
}

function fillForm(settings) {
  const data = { ...DEFAULTS, ...settings };
  document.querySelector("#floatingButton").checked = Boolean(data.floatingButton);
  document.querySelector("#showOriginal").checked = Boolean(data.showOriginal);
  const radio = form.querySelector(`input[name="engineMode"][value="${data.engineMode === "fixed" ? "fixed" : "auto"}"]`);
  if (radio) radio.checked = true;
  document.querySelector("#engine").value = data.engine || "google";
  document.querySelector("#deeplKey").value = data.deeplKey || "";
  document.querySelector("#deeplEndpoint").value = data.deeplEndpoint || "auto";
  document.querySelector("#papagoClientId").value = data.papagoClientId || "";
  document.querySelector("#papagoClientSecret").value = data.papagoClientSecret || "";
  document.querySelector("#azureKey").value = data.azureKey || "";
  document.querySelector("#azureRegion").value = data.azureRegion || "";
  document.querySelector("#localEnabled").checked = Boolean(data.localEnabled);
  document.querySelector("#localBaseUrl").value = data.localBaseUrl || DEFAULTS.localBaseUrl;
  document.querySelector("#localModel").value = data.localModel || DEFAULTS.localModel;
  document.querySelector("#localApiKey").value = data.localApiKey || "";
  document.querySelector("#ocrEngine").value = data.ocrEngine === "ollama" ? "ollama" : "tesseract";
  document.querySelector("#ocrModel").value = data.ocrModel || DEFAULTS.ocrModel;
  syncMode();
}

function setStatus(message, warn = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle("warn", warn);
}

form.addEventListener("change", syncMode);
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const settings = readForm();
  await chrome.storage.local.set(settings);
  if (settings.engineMode === "fixed" && settings.engine === "deepl" && !settings.deeplKey) {
    setStatus("저장했습니다. DeepL만 쓰려면 API 키가 필요합니다.", true);
    return;
  }
  if (settings.engineMode === "fixed" && settings.engine === "papago" && (!settings.papagoClientId || !settings.papagoClientSecret)) {
    setStatus("저장했습니다. 파파고만 쓰려면 Client ID와 Secret이 필요합니다.", true);
    return;
  }
  if (settings.engineMode === "fixed" && settings.engine === "azure" && !settings.azureKey) {
    setStatus("저장했습니다. Azure만 쓰려면 키가 필요합니다.", true);
    return;
  }
  setStatus("저장했습니다.");
});

document.querySelector("#reset").addEventListener("click", async () => {
  await chrome.storage.local.set(DEFAULTS);
  fillForm(DEFAULTS);
  setStatus("기본값으로 되돌렸습니다.");
});

document.querySelector("#test-local").addEventListener("click", async () => {
  const button = document.querySelector("#test-local");
  const settings = readForm();
  button.disabled = true;
  localStatus.textContent = "연결을 확인하는 중…";
  try {
    const result = await chrome.runtime.sendMessage({ type: "test-local", settings });
    localStatus.textContent = result?.message || "연결 결과를 받지 못했습니다.";
  } catch {
    localStatus.textContent = "연결 테스트에 실패했습니다. 확장 프로그램을 새로고침한 뒤 다시 시도해 주세요.";
  } finally {
    button.disabled = false;
  }
});

document.querySelectorAll("[data-toggle]").forEach((button) => {
  button.addEventListener("click", () => {
    const input = document.querySelector(`#${button.dataset.toggle}`);
    const showing = input.type === "text";
    input.type = showing ? "password" : "text";
    button.textContent = showing ? "보기" : "숨기기";
  });
});

chrome.storage.local.get(DEFAULTS).then(fillForm).catch(() => fillForm(DEFAULTS));
