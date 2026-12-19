import { commandFields } from "./controls.js";
import { configureCapture } from "./capture.js";
import { ui } from "./locale.js";
import { t } from "../i18n.js";

/**
 * 每次打开指令都创建独立草稿。choices 和 value 保留原词，choiceLabels 仅供显示。
 * @typedef {{route: string, args: string}} Command
 * @typedef {{kind: "text" | "choice" | "switch", label: string | (() => string),
 *   value: string, required: boolean, choices?: string[], choiceLabels?: Record<string, [string, string]>,
 *   flag?: string, extra?: boolean, integer?: {min?: number, max?: number}, path?: boolean,
 *   repeat?: boolean, positional?: boolean, active?: () => boolean, requireWhen?: () => boolean,
 *   pad?: boolean, branches?: Record<string, Field[]>, parent?: Field,
 *   validate?: (value: string, fields: Field[]) => string | undefined,
 *   encode?: (value: string, fields: Field[]) => string[]}} Field
 * @typedef {{fields: Field[], allowExtra: boolean}} FieldSpec
 */

/** 不查询系统已安装的外观资源，保留可自由填写的原名称。
 * @type {Record<string, [string, string, string]>} */
const appearance = {
  "omarchy theme set": ["theme-name", "主题", "Theme"],
  "omarchy font set": ["font-name", "字体", "Font"],
  "omarchy icons set": ["icon-set-name", "图标集", "Icon set"],
};

/** 无参数声明时可另加字面量，有声明时只可扩充启用的重复组。
 * @param {Field[]} fields @returns {boolean} */
function canRepeat(fields) {
  return !fields.length || fields.some(field => field.repeat && field.active?.() !== false);
}

/** 展开所选分支及其默认动作，父引用用于整体移除嵌套操作数。
 * @param {Field[]} fields @param {Field} selector @returns {void} */
function expandBranch(fields, selector) {
  /** 同一选择器的不同分支可以共用一个数值字段。 */
  const children = selector.branches[selector.value];
  if (!Array.isArray(children) || !children.length) return;
  fields.splice(fields.indexOf(selector) + 1, 0, ...children);
  /** 分支内直接声明的子字段，不含后来追加的变长参数。 */
  for (const child of children) {
    child.parent = selector;
    if (child.branches) expandBranch(fields, child);
  }
}

/** 按声明顺序生成仅用于预览的参数草稿。
 * @param {Command} command @returns {FieldSpec} */
export function fieldsFor(command) {
  /** 本次草稿独占的参数和校验闭包。 */
  const fields = commandFields(command);
  configureCapture(command, fields);
  /** 外观设置的原参数名和展示名称。 */
  const names = appearance[command.route];
  if (names) {
    /** 仅替换对应参数的提示，不更改其他选项或覆盖枚举。 */
    const field = fields.find(item => item.label === `<${names[0]}>` || item.label === `[${names[0]}]`);
    if (field) field.label = () => t(names[1], names[2]);
  }
  /** 倒序插入默认分支，不重复处理刚插入的字段。 */
  for (let index = fields.length - 1; index >= 0; index--) {
    if (fields[index].branches) expandBranch(fields, fields[index]);
  }
  return { fields, allowExtra: canRepeat(fields) };
}

/** 原地更新字段；开关传入原标记或空字符串，选项传入原值而非翻译。
 * @param {FieldSpec} spec @param {Field} field @param {string} value @returns {void} */
export function setValue(spec, field, value) {
  if (field.value === value) return;
  field.value = value;
  /** 字段数组始终保持参数顺序，切换分支时也不替换数组引用。 */
  const { fields } = spec;
  if (field.branches) {
    /** 当前分支的子树是紧跟选择器的一段连续区间。 */
    const start = fields.indexOf(field) + 1;
    /** 第一个不属于当前分支的参数。 */
    let end = start;
    while (end < fields.length) {
      /** 重复项和更深层的子分支也随所属分支一起移除。 */
      let owner = fields[end].parent;
      while (owner && owner !== field) owner = owner.parent;
      if (!owner) break;
      end++;
    }
    fields.splice(start, end - start);
    expandBranch(fields, field);
  }
  spec.allowExtra = canRepeat(fields);
}

/** 追加到指定重复组的末尾；不指定时使用最后一个启用的重复组。
 * @param {FieldSpec} spec @param {Field} [field] @returns {Field | undefined} */
export function addExtra(spec, field) {
  if (!spec.allowExtra) return;
  /** 只复制单个字段，保留其校验函数、编码器和父分支引用。 */
  const { fields } = spec;
  /** 多个重复组可独立扩展，不能跨过后续选项。 */
  let index = field ? fields.indexOf(field) : fields.findLastIndex(item => item.repeat && item.active?.() !== false);
  if (field && (index < 0 || !field.repeat || field.active?.() === false)) return;
  while (fields[index + 1]?.extra) index++;
  /** 未声明任何参数时允许直接追加一个空字面量。 */
  const template = fields[index];
  /** @type {Field} */
  const added = template ? { ...template, extra: true, value: "" }
    : { kind: "text", label: () => t("参数", "Argument"), value: "", required: false, extra: true, repeat: true };
  fields.splice(index + 1, 0, added);
  return added;
}

/** 只删除本草稿中明确追加的参数，保留原始声明。
 * @param {FieldSpec} spec @param {Field} field @returns {void} */
export function removeExtra(spec, field) {
  if (!field.extra) return;
  /** 以对象身份定位，允许删除值相同的多个参数中的任意一个。 */
  const index = spec.fields.indexOf(field);
  if (index !== -1) spec.fields.splice(index, 1);
}

/** 参数名称附带路径或整数范围提示。
 * @param {Field} field @returns {string} */
export function labelOf(field) {
  /** Keep the CLI declaration intact when adding a localized type hint. */
  const label = typeof field.label === "function" ? field.label() : field.label;
  if (field.path) return `${label} · ${ui.path}`;
  if (!field.integer) return label;
  /** A host may specify an inclusive range or only a lower bound. */
  const { min, max } = field.integer;
  return `${label} · ${ui.integer}${min == null ? "" : max == null ? ` ≥ ${min}` : ` ${min}–${max}`}`;
}

/** True if omitting this slot would shift another positional into its place.
 * @param {Field} field @param {Field[]} fields @returns {boolean} */
function hasLaterValue(field, fields) {
  /** 检查当前位置之后的已启用字段。 */
  for (let i = fields.indexOf(field) + 1; i < fields.length; i++) {
    /** Options never consume positional slots. */
    const next = fields[i];
    // A repeated choice shares its declaration's list, not a new positional slot.
    if (field.repeat && field.choices && next.extra && next.choices === field.choices) continue;
    if (next.positional && next.value && next.active?.() !== false) return true;
  }
  return false;
}

/** 返回未转义的参数数组，保留空值或含空格的单个参数，不执行命令。
 * @param {Field[]} fields @returns {string[]} */
export function argumentsOf(fields) {
  return fields.flatMap(field => {
    if (field.active?.() === false) return [];
    // Only an explicitly added text argument can represent a literal empty string.
    if (!field.value && !(field.extra && field.kind === "text")) {
      return field.pad && hasLaterValue(field, fields) ? [""] : [];
    }
    return field.encode ? field.encode(field.value, fields) : [field.value];
  });
}

/** 返回首条校验错误；未启用或通过校验时无返回值。
 * @param {Field} field @param {Field[]} fields @returns {string | undefined} */
export function validation(field, fields) {
  if (field.active?.() === false) return;
  if (field.value && (field.kind === "choice" && !field.choices.includes(field.value) ||
      field.kind === "switch" && field.value !== field.flag)) {
    return `${ui.invalidChoice}: ${labelOf(field)}`;
  }
  if (!field.value && (field.required || field.requireWhen?.() ||
    field.positional && !field.pad && hasLaterValue(field, fields))) return `${ui.required}: ${labelOf(field)}`;
  if (field.value.includes("\0")) return `${ui.invalidNull}: ${labelOf(field)}`;
  if (field.integer && field.value) {
    /** Do not accept arithmetic, floats or whitespace, or silently rewrite an input. */
    const number = Number(field.value);
    /** Host scripts that accept only digits also reject a signed zero. */
    const syntax = field.integer.min >= 0 ? /^\d+$/ : /^-?\d+$/;
    if (!syntax.test(field.value) || !Number.isSafeInteger(number) ||
        number < field.integer.min || number > field.integer.max) return `${ui.invalidValue}: ${labelOf(field)}`;
  }
  return field.validate?.(field.value, fields);
}
