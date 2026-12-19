import { actionField, placement } from "./alternatives.js";
import { ui } from "./locale.js";

/** @typedef {import("./index.js").Field} Field */

/** These pipes separate examples or operand types, not a closed set of literals. */
const openValues = new Set([
  "account|next", "best|recipe", "file.html|url", "name|dir", "size|reset", "up|down|SCALE",
  "theme-name|theme-dir|colors.toml",
]);

/** A bounded value can also have named presets. Decimal bounds must not impose integer stepping.
 * @param {Field} field @param {RegExpExecArray} range @returns {void} */
function bounded(field, range) {
  /** 范围下限（含）。 */
  const min = Number(range[1]);
  /** 范围上限（含）。 */
  const max = Number(range[2]);
  if (min > max) return;
  /** 是否接受非整数。 */
  const decimal = range[1].includes(".") || range[2].includes(".");
  /** 与数值并列的命名预设。 */
  const presets = range[3]?.split("|");
  if (!decimal && !presets) {
    field.integer = { min, max };
    return;
  }
  /** 仅接受十进制字面量。 */
  const syntax = decimal ? /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/ : /^[+-]?\d+$/;
  field.validate = value => {
    if (!value || presets?.includes(value)) return;
    /** 用于边界比较的数值。 */
    const number = Number(value);
    if (!syntax.test(value) || number < min || number > max) return `${ui.invalidValue}: ${field.label}`;
  };
}

/** A usage slot describes one editable value, even when it produces two argv entries.
 * @param {string} token @returns {Field} */
function control(token) {
  /** 去掉外层省略号后的字段声明。 */
  const body = token.replace(/\.\.\.$/, "");
  /** 方括号表示可省略。 */
  const optional = body.startsWith("[") && body.endsWith("]");
  /** 移除可选标记后的声明。 */
  const slot = optional ? body.slice(1, -1) : body;
  /** @type {Field} */
  const field = { kind: "text", label: token, required: !optional, value: "" };
  if (slot === "--") return { ...field, kind: "switch", flag: slot, value: optional ? "" : slot };

  /** 同组选项优先使用长拼写，两个不同的长选项保持互斥。 */
  const canonical = slot.replace(/^(?:-[a-zA-Z]\|(--[\w-]+)|(--[\w-]+)\|-[a-zA-Z])(?=\s|$)/, "$1$2");
  if (/^--?[a-zA-Z]/.test(canonical) && (/\|\s*--?[a-zA-Z]/.test(canonical) || /^--?[\w-]+\s+\[/.test(canonical))) {
    /** 每个互斥选项及其附带参数。 */
    const options = canonical.split(/\s*\|\s*(?=--?[a-zA-Z])/);
    if (!/\s/.test(canonical)) return { ...field, kind: "choice", choices: options };
    /** @type {Record<string, Field[]>} */
    const branches = Object.create(null);
    /** 按各个选项构造独立分支。 */
    for (const option of options) {
      /** 标记及其余操作数。 */
      const [flag, ...tail] = option.split(/\s+/);
      branches[flag] = usageFields(tail.join(" "));
    }
    return { ...field, kind: "choice", choices: Object.keys(branches), branches };
  }

  /** 单个选项的标记、分隔方式和操作数。 */
  const option = /^(--?[a-zA-Z][\w-]*)(?:(=|\s+)(.+))?$/.exec(canonical);
  if (option) {
    /** 原始标记，不含等号或空格。 */
    const flag = option[1];
    field.flag = flag;
    if (!option[2]) return { ...field, kind: "switch" };
    field.encode = option[2] === "=" ? input => [`${flag}=${input}`] : input => [flag, input];
  }

  /** 带引号的值和逗号列表都只占一个参数。 */
  const raw = option?.[3] ?? slot;
  /** 去掉尖括号的值声明。 */
  const value = raw.replace(/^<([^<>]+)>$/, "$1");
  /** 字段名称；逗号列表不拆分为多个参数。 */
  const name = value.replace(/(?<!,)\s*\.\.\.$/, "");
  /** 无法拆解的自由输入参数组。 */
  const opaque = !option && (name.includes(" ") || /^(?:options|opts|flags|args|arguments)$/i.test(name));
  if (body !== token || name !== value || opaque) field.repeat = true;
  if (!option && !opaque && (optional || slot.startsWith("<")) && !/^--?[a-zA-Z]/.test(name)) field.positional = true;

  /** 可选的数值范围和预设。 */
  const range = /^(-?\d+(?:\.\d+)?)(?:-|\.\.)(-?\d+(?:\.\d+)?)(?:\|([\w|-]+))?$/.exec(name);
  if (range) {
    bounded(field, range);
  } else if (/^(?:count|minutes|rows|columns|width|height|integer|int|percent|N)$/i.test(name)) {
    field.integer = /^percent$/i.test(name) ? { min: 0, max: 100 } : {};
  } else if (/^(?:lines|index|ms|pixels|terminal-pid|log-lines)$/i.test(name)) {
    field.integer = { min: 0 };
  } else if (/^(?:[\w-]+-)?(?:paths?|file|directory|dir|folder)(?:-[\w.-]+)?$|^input-image\.svg\|png$|^file\.png$/i.test(name)) {
    field.path = true;
  } else if (/^[\w.-]+(?:\|[\w.-]+)+$/.test(name) && !openValues.has(name)) {
    field.kind = "choice";
    field.choices = name.split("|");
  } else if (name === "key=value" || name === "property=value" || name === "PKGBASE=FILE") {
    const syntax = name === "property=value" ? /^[A-Za-z_][^=]*=/ : /^[^=]+=[\s\S]+$/;
    field.validate = input => input && !syntax.test(input) ? `${ui.invalidValue}: ${token}` : undefined;
  } else if (!option && !optional && !slot.startsWith("<")) {
    // Unmarked prose isn't reliable evidence of a required positional argument.
    field.required = false;
    field.repeat = true;
  }
  return field;
}

/** Group nested optional clauses, named operands and ellipses before recognizing a
 * freestanding pipe. Pipes inside an option group never start a top-level action.
 * @param {string} usage @returns {Field[]} */
export function usageFields(usage) {
  /** 保留括号嵌套、选项值和省略号的语法单元。 */
  const tokens = usage.match(/\[(?:[^\[\]]|\[[^\[\]]*\])+\](?:\.\.\.)?|--?[a-zA-Z][\w-]*\s+(?:<[^<>]+>|\w[\w.-]*(?:\|[\w.-]+)*)|<[^<>]+>(?:\.\.\.)?|\S+/g);
  if (!tokens) return [];
  if (tokens.includes("|")) return [actionField(tokens, usageFields)];
  if (usage === "<id> [placement]") return usageFields(`<id> ${placement("put")}`);
  return tokens.map(control);
}
