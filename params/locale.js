import { t } from "../i18n.js";

/** Resolve validation messages when the draft is checked, not when its fields are created. */
export const ui = {
  /** Screenshot mode and its dependent output option. */
  get screenshotScope() { return t("截图范围", "Capture area"); },
  /** Recording device dependency. */
  get webcamRequired() { return t("--webcam-device 需要 --with-webcam", "--webcam-device requires --with-webcam"); },
  /** Followed by the conflicting flag. */
  get stopConflict() { return t("--stop-recording 不能同时使用以下选项：", "--stop-recording cannot be combined with"); },
  /** Resolution syntax, including the native-size sentinel. */
  get recordingSize() { return t("--resolution: 格式如 1920x1080 或 0x0", "--resolution: use a size such as 1920x1080 or 0x0"); },
  /** Missing argument. */
  get required() { return t("必填", "Required"); },
  /** Shell operands cannot contain NUL. */
  get invalidNull() { return t("不能包含 NUL", "NUL is not allowed"); },
  /** Unsupported option or combination. */
  get invalidChoice() { return t("选项无效", "Invalid option"); },
  /** Host path operand. */
  get path() { return t("路径", "Path"); },
  /** Followed by any declared numeric bounds. */
  get integer() { return t("整数", "Integer"); },
  /** Format or range mismatch. */
  get invalidValue() { return t("数值无效", "Invalid value"); },
  /** Reserved delimiter in a Walker argument list. */
  get menuSeparator() { return t("-- 是 Walker 参数分隔符", "-- is reserved for separating Walker arguments"); },
  /** Stable builds do not support development packages. */
  get devConflict() { return t("--dev 与 --channel stable 冲突", "--dev cannot be used with --channel stable"); },
};
