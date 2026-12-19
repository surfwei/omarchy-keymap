import { ui } from "./locale.js";

/** @typedef {import("./index.js").Field} Field
 * @typedef {(usage: string) => Field[]} Parse */

/** The host abbreviates the same family of placement options in bar and plugin usages.
 * @param {string} action @returns {string} */
export function placement(action) {
  /** 组件可放置的栏目。 */
  const sections = "left|centerBegin|center|centerEnd|tray|right";
  /** 依动作扩展的放置选项。 */
  let usage = `[--section <${sections}>] [--index <index>]`;
  if (action !== "set") usage += " [--before <id>|--after <id>]";
  if (action !== "put") usage += ` [--from-section <${sections}>] [--from-index <index>]`;
  return usage;
}

/** Camera tuning accepts relay settings beyond the camera's six bounded controls.
 * @param {string} value @returns {string | undefined} */
function tuningError(value) {
  if (/^(?:gamma|contrast|saturation)=\d+(\.\d+)?$/.test(value) ||
      /^(?:brightness|warmth|tint)=-?\d+(\.\d+)?$/.test(value) ||
      /^(?:width|height)=[1-9]\d{1,4}$/.test(value) ||
      /^framerate=[1-9]\d*\/[1-9]\d*$/.test(value) ||
      /^format=[A-Z0-9_]+$/.test(value) || /^card_label=[^\n"']+$/.test(value)) return;
  return `${ui.invalidValue}: <key=value>`;
}

/** Expand only the audited shorthand. Other operands, including future flags, stay host-driven.
 * @param {string} action @param {string} usage @param {Parse} parse @returns {Field[]} */
function operands(action, usage, parse) {
  if (usage.endsWith(" [placement]")) {
    /** 已展开位置简写的操作数。 */
    const fields = parse(usage.replace("[placement]", placement(action)));
    if (action === "set" && usage === "<id> <key> <value> [--json] [placement]") {
      /** 是否按 JSON 验证值。 */
      const json = fields[3];
      fields[2].validate = value => {
        if (!json.value) return;
        try { JSON.parse(value); } catch { return `${ui.invalidValue}: --json`; }
      };
    }
    return fields;
  }
  if (action === "connect" && usage === "<ssid> [options]") {
    // The host prompts on the terminal; never put a Wi-Fi passphrase in the preview or argv.
    return parse("<ssid> [--identity <user>] [--hidden] [--interface <dev>]");
  }
  if (action === "link" && usage === "[setup <peer>]") {
    return [{ kind: "choice", label: "[setup]", value: "", required: false, choices: ["setup"], branches: { setup: parse("<peer>") } }];
  }
  if (action === "reverb" && usage === "[on|off|toggle|type|intensity|monitor]") {
    /** 可继续展开的混响模式。 */
    const [field] = parse(usage);
    field.branches = {
      type: parse("[plate|hall|studio]"), intensity: parse("[0..100]"), monitor: parse("[on|off|toggle]"),
    };
    return [field];
  }
  // The MV7+ gain control supports fractional dB despite the abbreviated integer bounds.
  if (action === "gain" && usage === "[0..36]") return parse("[0.0..36.0]");
  /** 根据声明解析的常规操作数。 */
  const fields = parse(usage);
  if (action === "scan" && usage.startsWith("[--timeout <sec>]")) fields[0].integer = { min: 1, max: 60 };
  if (action === "install" && usage.endsWith("[--initramfs PKGBASE=FILE]")) fields.at(-1).repeat = true;
  return fields;
}

/** Camera set and reset share the names and bounds of the individual controls.
 * @param {Record<string, Field[]>} branches @returns {void} */
function cameraControls(branches) {
  /** 使用小数范围作为约束的相机控制项。 */
  const controls = Object.keys(branches).filter(action => {
    /** 当前动作的第一项。 */
    const field = branches[action][0];
    return field?.validate && /^\[-?\d+\.\d+\.\./.test(String(field.label));
  });
  if (!controls.length) return;
  /** 可恢复默认值的相机控制项。 */
  const reset = branches.reset?.[0];
  if (reset?.label === "[control]") {
    reset.kind = "choice";
    reset.choices = controls;
  }
  branches.set[0].validate = value => {
    /** 等号左侧是控制项，右侧是待验证的数值。 */
    const [key, number] = value.split(/=(.*)/s);
    if (!controls.includes(key) || !number) return `${ui.invalidValue}: ${controls.join("|")}=…`;
    return branches[key][0].validate(number, branches[key]);
  };
}

/** Compile each verb with its own mutable draft, including compact heads like on|off|toggle.
 * @param {string[]} tokens @param {Parse} parse @returns {Field} */
export function actionField(tokens, parse) {
  /** @type {Record<string, Field[]>} */
  const branches = Object.create(null);
  /** 默认必须选择动作，除非允许省略。 */
  let required = true;
  /** 分支起始下标。 */
  for (let start = 0; start < tokens.length;) {
    /** 当前分支结束位置，不含分隔符。 */
    let end = tokens.indexOf("|", start);
    if (end === -1) end = tokens.length;
    /** 分支第一项，可能包含多个动作。 */
    const head = tokens[start];
    /** 共享声明的操作数文本。 */
    const usage = tokens.slice(start + 1, end).join(" ");
    if (head === "[--available]" && usage === "[--check] [--yes]") {
      // boot switch dispatches on argv[0]; the flags are alternatives, not combinable.
      required = false;
      /** 可选的启动切换标记。 */
      for (const token of tokens.slice(start, end)) branches[token.slice(1, -1)] = [];
    } else {
      /** 为每个动作独立解析可编辑字段。 */
      for (const action of head.split("|")) branches[action] = operands(action, usage, parse);
    }
    start = end + 1;
  }
  /** 按声明顺序列出可选动作。 */
  const choices = Object.keys(branches);
  /** 显示用动作列表。 */
  const names = choices.join("|");
  if (branches.set?.[0]?.label === "<key=value ...>") cameraControls(branches);
  if (names === "on|off|status|match|set|reset" && branches.set[0]?.label === "<key=value>...") {
    branches.set[0].validate = tuningError;
  }
  return { kind: "choice", required, label: required ? `<${names}>` : `[${names}]`, value: "", choices, branches };
}
