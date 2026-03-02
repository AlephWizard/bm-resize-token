const MODULE_ID = "bm-resize-token";
const SETTING_MAX_SCALE = "maxScale";
const FLAG_SELECTION_OVERLAY = "selectionOverlay";
const SELECTION_FILTER_FLAG = "__bmResizeTokenSelectionFilter";
const SELECTION_HITAREA_SIGNATURE_FLAG = "__bmResizeTokenHitAreaSignature";
const SELECTION_OVERLAY_APPLIED_FLAG = "__bmResizeTokenOverlayApplied";

function i18n(key, fallback) {
  const localized = game?.i18n?.localize?.(key);
  if (localized && localized !== key) return localized;
  return fallback;
}

function getConfiguredMaxScale() {
  const rawValue = Number(game.settings.get(MODULE_ID, SETTING_MAX_SCALE));
  if (!Number.isFinite(rawValue)) return 20;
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
    <label for="${inputId}">${i18n("BM_RESIZE_TOKEN.tokenConfig.selectionOverlay.name", "Contour de selection sur l'image")}</label>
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
    <p class="hint">${i18n("BM_RESIZE_TOKEN.tokenConfig.selectionOverlay.hint", "Affiche le contour de selection directement sur l'image et permet de cliquer/deplacer dans cette zone.")}</p>
  `.trim();

  scaleGroup.insertAdjacentElement("afterend", group);
}

function enableLiveScalePreview(root) {
  const scalePicker = root.querySelector('range-picker[name="scale"]');
  if (!(scalePicker instanceof HTMLElement)) return;
  if (scalePicker.dataset.bmLiveScaleBound === "1") return;

  const rangeInput = scalePicker.querySelector('input[type="range"]');
  const numberInput = scalePicker.querySelector('input[type="number"]');
  if (!(rangeInput instanceof HTMLInputElement)) return;

  // Update the form-associated custom element continuously while dragging.
  const syncPickerValue = value => {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return;
    if ("value" in scalePicker) scalePicker.value = numeric;
  };

  rangeInput.addEventListener("input", event => {
    syncPickerValue(event.currentTarget?.valueAsNumber);
  });

  if (numberInput instanceof HTMLInputElement) {
    numberInput.addEventListener("input", event => {
      syncPickerValue(event.currentTarget?.valueAsNumber);
    });
  }

  scalePicker.dataset.bmLiveScaleBound = "1";
}

function onRenderTokenSheet(app, html) {
  const root = toHtmlElement(html);
  if (!root) return;
  patchScalePicker(app, root);
  injectSelectionOverlayCheckbox(app, root);
  enableLiveScalePreview(root);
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

function hasSelectionOverlayFilter(token) {
  const filters = Array.isArray(token?.mesh?.filters) ? token.mesh.filters : [];
  return filters.some(filter => filter?.[SELECTION_FILTER_FLAG]);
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
    if (token[SELECTION_OVERLAY_APPLIED_FLAG] === true && hasSelectionOverlayFilter(token)) return;
    ensureSelectionOverlayFilter(token);
    if (token.border) token.border.visible = false;
    token[SELECTION_OVERLAY_APPLIED_FLAG] = true;
    return;
  }

  if (token[SELECTION_OVERLAY_APPLIED_FLAG] !== true && !hasSelectionOverlayFilter(token)) return;
  removeSelectionOverlayFilter(token);
  token[SELECTION_OVERLAY_APPLIED_FLAG] = false;
}

function getShapeBounds(shape) {
  if (!shape) return null;
  if (shape instanceof PIXI.Rectangle) return {x: shape.x, y: shape.y, width: shape.width, height: shape.height};
  if (shape instanceof PIXI.Circle) {
    return {x: shape.x - shape.radius, y: shape.y - shape.radius, width: shape.radius * 2, height: shape.radius * 2};
  }
  if (shape instanceof PIXI.Ellipse) {
    return {x: shape.x - shape.width, y: shape.y - shape.height, width: shape.width * 2, height: shape.height * 2};
  }
  if (shape instanceof PIXI.Polygon) {
    const points = Array.isArray(shape.points) ? shape.points : [];
    if (points.length < 2) return null;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < points.length; i += 2) {
      const px = Number(points[i]);
      const py = Number(points[i + 1]);
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      minX = Math.min(minX, px);
      minY = Math.min(minY, py);
      maxX = Math.max(maxX, px);
      maxY = Math.max(maxY, py);
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
      return null;
    }
    return {x: minX, y: minY, width: maxX - minX, height: maxY - minY};
  }
  return null;
}

function refreshTokenHitArea(token) {
  if (!token?.shape) return;

  // Foundry default behavior when option is disabled.
  if (!isTokenSelectionOverlayEnabled(token)) {
    token.hitArea = token.shape;
    delete token[SELECTION_HITAREA_SIGNATURE_FLAG];
    return;
  }

  const bounds = getShapeBounds(token.shape);
  if (!bounds) {
    token.hitArea = token.shape;
    delete token[SELECTION_HITAREA_SIGNATURE_FLAG];
    return;
  }

  const scaleX = Math.abs(Number(token.document?.texture?.scaleX ?? 1));
  const scaleY = Math.abs(Number(token.document?.texture?.scaleY ?? 1));
  if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY)) {
    token.hitArea = token.shape;
    delete token[SELECTION_HITAREA_SIGNATURE_FLAG];
    return;
  }

  const centerX = bounds.x + (bounds.width / 2);
  const centerY = bounds.y + (bounds.height / 2);
  const width = Math.max(2, bounds.width * Math.max(scaleX, 0.05));
  const height = Math.max(2, bounds.height * Math.max(scaleY, 0.05));
  const hitAreaSignature = [centerX, centerY, width, height]
    .map(value => Number(value).toFixed(4))
    .join("|");
  if (token[SELECTION_HITAREA_SIGNATURE_FLAG] === hitAreaSignature && token.hitArea instanceof PIXI.Rectangle) {
    return;
  }

  token[SELECTION_HITAREA_SIGNATURE_FLAG] = hitAreaSignature;
  token.hitArea = new PIXI.Rectangle(centerX - (width / 2), centerY - (height / 2), width, height);
}

function refreshTokenPresentation(token) {
  refreshSelectionOverlay(token);
  refreshTokenHitArea(token);
}

function registerSettings() {
  game.settings.register(MODULE_ID, SETTING_MAX_SCALE, {
    name: "BM_RESIZE_TOKEN.settings.maxScale.name",
    hint: "BM_RESIZE_TOKEN.settings.maxScale.hint",
    scope: "world",
    config: true,
    type: Number,
    default: 20,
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
    refreshTokenPresentation(token);
  }
});
Hooks.on("drawToken", refreshTokenPresentation);
Hooks.on("refreshToken", refreshTokenPresentation);
Hooks.on("controlToken", refreshTokenPresentation);
Hooks.on("destroyToken", token => {
  removeSelectionOverlayFilter(token);
  token.hitArea = token.shape;
  delete token[SELECTION_FILTER_FLAG];
  delete token[SELECTION_HITAREA_SIGNATURE_FLAG];
  delete token[SELECTION_OVERLAY_APPLIED_FLAG];
});
