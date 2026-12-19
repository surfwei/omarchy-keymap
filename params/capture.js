import { ui } from "./locale.js";
import { t } from "../i18n.js";

/** @typedef {import("./index.js").Field} Field */

/** Only enforce dependencies when the host advertises the corresponding options.
 * @param {Field[]} fields @returns {void} */
function recordingConstraints(fields) {
  /** Neither overlay setting is used unless webcam recording is enabled. */
  const webcam = fields.find(field => field.flag === "--with-webcam");
  if (webcam) {
    /** 关联摄像头的设备或尺寸字段。 */
    for (const field of fields) {
      if (field.flag === "--webcam-device") field.validate = value => value && !webcam.value ? ui.webcamRequired : undefined;
      if (field.flag === "--webcam-size") field.validate = value => value && !webcam.value
        ? `${ui.required}: --with-webcam (--webcam-size)` : undefined;
    }
  }
  /** Omarchy passes this size to the recorder; 0x0 requests native dimensions. */
  const size = fields.find(field => field.label === "[--resolution=<size>]");
  if (size) size.validate = value => value && !/^(?:0x0|[1-9]\d*x[1-9]\d*)$/.test(value) ? ui.recordingSize : undefined;
  /** 会提前退出录制流程的状态选项。 */
  for (const mode of fields) {
    if (mode.flag !== "--stop-recording" && mode.flag !== "--status") continue;
    mode.validate = value => {
      if (!value) return;
      /** Status and stop both exit before processing any other recording options. */
      const conflict = fields.find(field => field !== mode && field.value);
      if (!conflict) return;
      return mode.flag === "--stop-recording" ? `${ui.stopConflict} ${conflict.flag ?? conflict.value}`
        : `${ui.invalidChoice}: --status / ${conflict.flag ?? conflict.value}`;
    };
  }
}

/** 为截图和录屏声明补充位置约束和双语名称。
 * @param {import("./index.js").Command} command @param {Field[]} fields @returns {void} */
export function configureCapture(command, fields) {
  /** Match the canonical route, not the displayed name or a search alias. */
  const screenshot = /^omarchy (?:capture )?screenshot$/.test(command.route);
  if (!screenshot && !/^omarchy (?:capture )?screenrecord(?:ing)?$/.test(command.route)) return;
  if (!fields.length) return;
  if (!screenshot) return recordingConstraints(fields);
  /** Processing is positional: omitting mode must not shift it into the first slot. */
  const [scope, output] = fields;
  if (scope.kind !== "choice" || output?.kind !== "choice" || scope.flag || output.flag) return;
  scope.label = () => ui.screenshotScope;
  scope.choiceLabels = {
    smart: ["智能选择", "Smart selection"], region: ["选取区域", "Select a region"],
    windows: ["窗口", "Window"], fullscreen: ["全屏", "Full screen"], scroll: ["滚动截图", "Scrolling capture"],
  };
  output.label = () => t("输出方式", "Output");
  output.choiceLabels = { copy: ["复制到剪贴板", "Copy to clipboard"], save: ["保存到文件", "Save to file"] };
  if (!scope.required && scope.choices.includes("smart")) {
    scope.positional = false;
    output.encode = value => scope.value ? [value] : ["smart", value];
  } else {
    scope.validate = value => !value && output.value ? `${ui.required}: ${ui.screenshotScope}` : undefined;
  }
}
