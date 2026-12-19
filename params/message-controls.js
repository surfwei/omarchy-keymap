import { ui } from "./locale.js";
import { usageFields } from "./usage.js";

/** @typedef {import("./index.js").Field} Field */

/** Only the select command needs a delimiter. The file picker already inserts it
 * before forwarding these same flags to select.
 * @param {boolean} separate @returns {Field[]} */
function menuOptions(separate) {
  /** Selected values are independent --selected pairs, not a joined list. */
  const fields = usageFields("[--multiple] [--selected <value>] [--on-change <command-json>] [--change-key <key>] [--width <pixels>] [--maxheight <pixels>]");
  fields[1].repeat = true;
  fields[2].validate = value => {
    if (!value) return;
    try {
      JSON.parse(value);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return `${ui.invalidValue}: --on-change <command-json>`;
    }
  };
  fields[4].integer = fields[5].integer = { min: 1 };
  if (separate) {
    /** 菜单透传选项。 */
    for (const field of fields) {
      /** Prefix the first supplied flag, including when earlier flags were skipped. */
      const encode = field.encode;
      /** @this {Field} @param {string} value @param {Field[]} all @returns {string[]} */
      field.encode = function (value, all) {
        /** A repeated selection has its own position in the live form. */
        const tokens = encode ? encode(value, all) : [value];
        if (all.find(item => item.flag && (item.value || item.extra)) === this) tokens.unshift("--");
        return tokens;
      };
    }
  }
  return fields;
}

/** @param {string} route @param {string} usage @returns {Field[] | undefined} */
export function menuFields(route, usage) {
  if (route === "omarchy menu" && usage === "[toggle|summon|close|refresh|ping] [route]") {
    /** Refresh, ping and close ignore routes. A route alone needs the default verb. */
    const [verb, target] = usageFields(usage);
    verb.positional = false;
    target.active = () => !verb.value || verb.value === "toggle" || verb.value === "summon";
    target.encode = value => verb.value ? [value] : ["toggle", value];
    return [verb, target];
  }
  if (route === "omarchy menu file") {
    if (usage === "label paths formats [walker args...]") return usageFields("<label> <paths> <formats> [walker args...]");
    if (usage === "label paths formats [menu args...]") return [...usageFields("<label> <paths> <formats>"), ...menuOptions(false)];
  }
  if (route === "omarchy menu input") {
    if (usage === "prompt [walker args...]") return usageFields("<prompt> [walker args...]");
    if (usage === "prompt [menu args...]") {
      /** The native input dialog only reads --width. */
      const fields = usageFields("<prompt> [--width <pixels>]");
      fields[1].integer = { min: 1 };
      return fields;
    }
  }
  if (route !== "omarchy menu select") return;
  if (usage === "prompt option... [-- walker args...]") {
    /** Walker only receives tokens following the first delimiter. */
    const [prompt, option, walker] = usageFields("<prompt> <option...> [-- walker args...]");
    option.validate = value => value === "--" ? ui.menuSeparator : undefined;
    walker.positional = true;
    /** @this {Field} @param {string} value @returns {string[]} */
    walker.encode = function (value) { return this.extra ? [value] : ["--", value]; };
    return [prompt, option, walker];
  }
  if (usage === "prompt [option...] [-- --multiple --selected <value> --on-change <command-json> --change-key <key> --width <pixels> --maxheight <pixels>]") {
    /** 预览不提供标准输入，至少需要一个菜单项。 */
    const [prompt, option] = usageFields("<prompt> <option...>");
    option.validate = value => value === "--" ? `${ui.invalidValue}: --` : undefined;
    return [prompt, option, ...menuOptions(true)];
  }
}

/** The host limits a notification to three actions. Each gets its own literal
 * program and words; --with appends a shared suffix to every action.
 * @param {number} remaining @returns {Field[]} */
function actionFields(remaining) {
  /** An action word must not start another option group. */
  const fields = usageFields("<label> <program> [words...]");
  /** An omitted word never shifts a subsequent --action or --with. */
  const [, program, words] = fields;
  words.positional = false;
  words.validate = value => /^(?:--action|--exec|--with)$/.test(value) ? `${ui.invalidValue}: ${value}` : undefined;
  program.validate = (value, all) => words.validate(value, all) ??
    (/\s/.test(value) && !words.value ? `${ui.invalidValue}: <program> [words...]` : undefined);
  if (remaining > 1) {
    /** Additional actions are optional and have independent variadic arguments. */
    const [next] = usageFields("[--action]");
    next.branches = { "--action": actionFields(remaining - 1) };
    fields.push(next);
  }
  return fields;
}

/** @param {string} usage @returns {Field[] | undefined} */
export function notificationFields(usage) {
  /** Preserve the host's ordinary notification switches before the click handler. */
  const handler = " [--exec <program> [args...] | --action <label> <program> [words...]... [--with <args...>]]";
  if (!usage.endsWith(`<headline> [description]${handler}`)) return;
  /** --exec consumes all remaining tokens. --action instead permits a shared suffix. */
  const fields = usageFields(usage.slice(0, -handler.length));
  /** 需要单独设置整数范围的通知参数。 */
  for (const field of fields) {
    if (field.flag === "-r") field.integer = { min: 0 };
    if (field.flag === "-t") field.integer = {};
  }
  /** A literal `-50% off` is content, but these exact tokens would be consumed
   * by the host before it ever reached the selected handler. */
  const option = /^(?:-[guitrp]|--(?:print-id|sticky|transient)|--(?:glyph|urgency|app-name|icon|expire-time|image|replace-id)(?:=[\s\S]*)?)$/;
  /** The host starts interpreting handler flags only after the headline. */
  const description = fields.at(-1);
  description.positional = false;
  description.validate = value => option.test(value) || value === "--exec" || value === "--action" ? `${ui.invalidValue}: [description]` : undefined;
  fields.at(-2).validate = value => option.test(value) || value === "-h" || value === "--help" ? `${ui.invalidValue}: <headline>` : undefined;
  /** Only the selected handler contributes its flag and its operands. */
  const [mode, shared] = usageFields("[--exec|--action] [--with]");
  shared.branches = { "--with": usageFields("<args...>") };
  /** A single command line is not an argv vector. The host rejects it too. */
  const [program, args] = usageFields("<program> [args...]");
  program.validate = value => /\s/.test(value) && !args.value ? `${ui.invalidValue}: <program> [args...]` : undefined;
  mode.branches = { "--exec": [program, args], "--action": [...actionFields(3), shared] };
  fields.push(mode);
  return fields;
}
