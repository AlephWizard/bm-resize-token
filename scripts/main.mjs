const MODULE_ID = "bm-resize-token";
const SETTING_MAX_SCALE = "maxScale";
const FLAG_SELECTION_OVERLAY = "selectionOverlay";
const SELECTION_FILTER_FLAG = "__bmResizeTokenSelectionFilter";

function i18n(key, fallback) {
  const localized = game?.i18n?.localize?.(key);
  if (localized && localized !== key) return localized;
  return fallback;
}

function getConfiguredMaxScale() {
  const rawValue = Number(game.settings.get(MODULE_ID, SETTING_MAX_SCALE));
  if (!Number.isFinite(rawValue)) return 10;
  return Math.max(3, rawValue);
}

function toHtmlElement(html) {
  if (!html) return null;
  if (html instanceof HTMLElement) return html;
  if (typeof html.get === "function") {
    const candidate = html.get(0);
    if (candidate instanceof HTMLElement) return candidate;
  }
  if (Array.isArray(html) && html[0] instanceof HTMLElement) return html[0];
  if (html[0] instanceof HTMLElement) return html[0];
  return null;
}

function getTokenScaleFromApp(app, fallback = 1) {
  const sourceScale = Number(
    app?.token?._source?.texture?.scaleX
    ?? app?.document?._source?.texture?.scaleX
    ?? app?.object?._source?.texture?.scaleX
  );
  if (!Number.isFinite(sourceScale)) return fallback;
  return Math.abs(sourceScale);
}

function patchScalePicker(app, root) {
  const scalePicker = root.querySelector('range-picker[name="scale"]');
  if (!(scalePicker instanceof HTMLElement)) return;

  const maxScale = getConfiguredMaxScale();
  const currentMax = Number(scalePicker.getAttribute("max"));
  if (Number.isFinite(currentMax) && currentMax >= maxScale) return;

  const min = Number(scalePicker.getAttribute("min"));
  const step = Number(scalePicker.getAttribute("step"));
  const clampedUiValue = Number(scalePicker.valueAsNumber ?? scalePicker.value ?? scalePicker.getAttribute("value"));
  const sourceValue = getTokenScaleFromApp(app, NaN);
  const valueCandidate = Number.isFinite(sourceValue) ? sourceValue : clampedUiValue;
  const value = Number.isFinite(valueCandidate) ? valueCandidate : 1;
  const ctor = customElements.get("range-picker");

  if (typeof ctor !== "function") return;

  let replacement;
  try {
    replacement = new ctor({
      value,
      min: Number.isFinite(min) ? min : 0.2,
      max: maxScale,
      step: Number.isFinite(step) ? step : 0.05
    });
  } catch (_error) {
    return;
  }

  for (const attr of scalePicker.getAttributeNames()) {
    if (attr === "max") continue;
    replacement.setAttribute(attr, scalePicker.getAttribute(attr) ?? "");
  }
  replacement.setAttribute("max", String(maxScale));
  if (scalePicker.id) replacement.id = scalePicker.id;
  replacement.name = scalePicker.getAttribute("name") || "scale";
  if (scalePicker.className) replacement.className = scalePicker.className;
  if (scalePicker.hasAttribute("disabled")) replacement.setAttribute("disabled", "");

  scalePicker.replaceWith(replacement);
}

function injectSelectionOverlayCheckbox(app, root) {
  if (!(root instanceof HTMLElement)) return;
  if (root.querySelector(".bm-resize-token-selection-overlay")) return;

  const scalePicker = root.querySelector('range-picker[name="scale"]');
  if (!(scalePicker instanceof HTMLElement)) return;
  const scaleGroup = scalePicker.closest(".form-group");
  if (!(scaleGroup instanceof HTMLElement)) return;

  const inputName = `flags.${MODULE_ID}.${FLAG_SELECTION_OVERLAY}`;
  const inputId = `${MODULE_ID}-${String(app?.id || "token-config")}-selection-overlay`;
  const isChecked = app?.document?.getFlag?.(MODULE_ID, FLAG_SELECTION_OVERLAY) === true;

  const group = document.createElement("div");
  group.className = "form-group slim bm-resize-token-selection-overlay";
  group.innerHTML = `
    <label for="${inputId}">${i18n("BM_RESIZE_TOKEN.tokenConfig.selectionOverlay.name", "Contour orange au-dessus du token")}</label>
    <div class="form-fields">
      <label class="checkbox" for="${inputId}">
        <input
          type="checkbox"
          id="${inputId}"
          name="${inputName}"
          data-dtype="Boolean"
          ${isChecked ? "checked" : ""}
        >
      </label>
    </div>
    <p class="hint">${i18n("BM_RESIZE_TOKEN.tokenConfig.selectionOverlay.hint", "Active un contour via OutlineOverlayFilter uniquement pour ce token.")}</p>
  `.trim();

  scaleGroup.insertAdjacentElement("afterend", group);
}

function onRenderTokenSheet(app, html) {
  const root = toHtmlElement(html);
  if (!root) return;
  patchScalePicker(app, root);
  injectSelectionOverlayCheckbox(app, root);
}

function onRenderAnySheet(app, html) {
  const className = app?.constructor?.name;
  if (className !== "TokenConfig" && className !== "PrototypeTokenConfig") return;
  onRenderTokenSheet(app, html);
}

function rerenderOpenTokenConfigWindows() {
  for (const app of Object.values(ui.windows ?? {})) {
    const className = app?.constructor?.name;
    if (className !== "TokenConfig" && className !== "PrototypeTokenConfig") continue;
    app.render(false);
  }
}

function getOutlineFilterClass() {
  return foundry?.canvas?.rendering?.filters?.OutlineOverlayFilter
    ?? canvas?.rendering?.filters?.OutlineOverlayFilter
    ?? null;
}

function removeSelectionOverlayFilter(token) {
  const mesh = token?.mesh;
  if (!mesh) return;
  const filters = Array.isArray(mesh.filters) ? mesh.filters : [];
  const cleaned = filters.filter(filter => !filter?.[SELECTION_FILTER_FLAG]);
  mesh.filters = cleaned.length ? cleaned : null;
}

function ensureSelectionOverlayFilter(token) {
  const mesh = token?.mesh;
  if (!mesh) return;
  const OutlineFilter = getOutlineFilterClass();
  if (typeof OutlineFilter?.create !== "function") return;

  let filter = token[SELECTION_FILTER_FLAG];
  if (!filter) {
    filter = OutlineFilter.create({
      outlineColor: [1, 0.55, 0, 1],
      knockout: false,
      wave: false,
      alphaThreshold: 0.01
    });
    filter.animated = false;
    filter.thickness = 3;
    filter[SELECTION_FILTER_FLAG] = true;
    token[SELECTION_FILTER_FLAG] = filter;
  }

  const filters = Array.isArray(mesh.filters) ? mesh.filters : [];
  if (!filters.includes(filter)) mesh.filters = [filter, ...filters];
}

function isTokenSelectionOverlayEnabled(token) {
  return token?.document?.getFlag?.(MODULE_ID, FLAG_SELECTION_OVERLAY) === true;
}

function refreshSelectionOverlay(token) {
  if (!token?.mesh) return;

  const enabled = isTokenSelectionOverlayEnabled(token);
  const shouldApplyOverlay = enabled
    && token.controlled
    && !token.document?.hidden
    && token.visible !== false;

  if (shouldApplyOverlay) {
    ensureSelectionOverlayFilter(token);
    if (token.border) token.border.visible = false;
    return;
  }

  removeSelectionOverlayFilter(token);

  // Let Foundry base behavior drive border display when overlay is inactive.
  if (token.border) {
    const isSecret = token.document?.isSecret === true;
    const isHover = token.hover || token.layer?.highlightObjects;
    token.border.visible = !isSecret && (token.controlled || isHover);
  }
}

function registerSettings() {
  game.settings.register(MODULE_ID, SETTING_MAX_SCALE, {
    name: "BM_RESIZE_TOKEN.settings.maxScale.name",
    hint: "BM_RESIZE_TOKEN.settings.maxScale.hint",
    scope: "world",
    config: true,
    type: Number,
    default: 10,
    range: {
      min: 3,
      max: 100,
      step: 1
    },
    onChange: rerenderOpenTokenConfigWindows
  });
}

Hooks.once("init", () => {
  registerSettings();
});

Hooks.on("renderTokenConfig", onRenderTokenSheet);
Hooks.on("renderPrototypeTokenConfig", onRenderTokenSheet);
Hooks.on("renderDocumentSheetV2", onRenderAnySheet);
Hooks.on("renderApplicationV2", onRenderAnySheet);
Hooks.on("canvasReady", () => {
  for (const token of canvas?.tokens?.placeables ?? []) {
    refreshSelectionOverlay(token);
  }
});
Hooks.on("drawToken", refreshSelectionOverlay);
Hooks.on("refreshToken", refreshSelectionOverlay);
Hooks.on("controlToken", refreshSelectionOverlay);
Hooks.on("destroyToken", token => {
  removeSelectionOverlayFilter(token);
  delete token?.[SELECTION_FILTER_FLAG];
});
