import { usageFields } from "./usage.js";
import { ui } from "./locale.js";
import { t } from "../i18n.js";
import { agentFields } from "./agent-controls.js";
import { menuFields, notificationFields } from "./message-controls.js";

/** @typedef {import("./index.js").Field} Field */

/** All core launch fields become mandatory once a user opts out of interactive setup.
 * @param {Field[]} fields @param {number} count @returns {Field[]} */
function launcher(fields, count) {
  /** @returns {boolean} */
  const started = () => fields.some(field => field.value);
  /** 联动必填的前缀字段下标。 */
  for (let i = 0; i < count; i++) fields[i].requireWhen = started;
  return fields;
}

/** A selector may advertise a placeholder such as MINUTES alongside literal
 * actions. Only the edited operand should reach argv for that branch.
 * @param {string} label @param {Record<string, Field[]>} branches @param {string} [placeholder]
 * @returns {Field} */
function action(label, branches, placeholder) {
  return { kind: "choice", label, value: "", required: label.startsWith("<"), choices: Object.keys(branches), branches,
    encode: value => value === placeholder ? [] : [value] };
}

/** Signed volume changes and brightness percentages each form one argv token.
 * @param {string} slot @param {boolean} volume @returns {Field} */
function adjustment(slot, volume) {
  /** Every adjustment mode shares the same number, even after changing direction. */
  const [amount] = usageFields(volume ? "<N>" : "<0-100>");
  if (volume) amount.integer = { min: 0 };
  amount.label = () => volume ? t("音量变化量", "Volume change") : t("亮度百分比", "Brightness (%)");
  /** The host uses brackets for query-by-omission on newer brightness commands. */
  const choices = slot.slice(1, -1).split("|");
  /** @type {Field} */
  const mode = { kind: "choice", choices, value: !volume && slot.startsWith("<") ? choices[0] : "",
    required: slot.startsWith("<"), label: () => volume ? t("音量调节", "Volume") : t("亮度调节", "Brightness"), branches: {},
    choiceLabels: volume
      ? { raise: ["调高", "Raise"], lower: ["调低", "Lower"], "mute-toggle": ["切换静音", "Toggle mute"],
          "+N": ["调高指定数值", "Raise by amount"], "-N": ["调低指定数值", "Lower by amount"] }
      : { "+N%": ["增加百分比", "Increase by percentage"], "N%-": ["降低百分比", "Decrease by percentage"],
          "N%": ["设置百分比", "Set percentage"], off: ["关闭", "Off"], on: ["开启", "On"] },
    encode: value => value.includes("N") ? [] : [value] };
  /** 只有包含 N 的模式才展开数值输入框。 */
  for (const choice of choices) {
    if (choice.includes("N")) mode.branches[choice] = [amount];
  }
  amount.encode = value => [mode.value.replace("N", value)];
  return mode;
}

/** Known constraints supplement the host grammar only for matching declarations.
 * @param {import("./index.js").Command} command @returns {Field[]} */
export function commandFields({ route, args }) {
  /** Use route-specific semantics only while the host advertises the audited slots. */
  const usage = args?.trim() ?? "";
  if (route.startsWith("omarchy agent ") || route === "omarchy default agent") {
    /** Account and look commands have native conventions beyond their grammar. */
    const agent = agentFields(route, usage);
    if (agent) return agent;
  }
  if (route === "omarchy menu" || route.startsWith("omarchy menu ")) {
    /** Walker and the native picker advertise different downstream arguments. */
    const menu = menuFields(route, usage);
    if (menu) return menu;
  }
  if (route === "omarchy notification send") return notificationFields(usage) ?? usageFields(usage);
  if (route === "omarchy kernel" && usage === "[get|list|set <kernel>]") {
    return [action("[get|list|set]", { get: [], list: [], set: usageFields("<kernel>") })];
  }
  if (route === "omarchy language" && usage === "[<code>|list|locale [<code>]|seed <code>]") {
    return [action("[code|list|locale|seed]", {
      code: usageFields("<code>"), list: [], locale: usageFields("[<code>]"), seed: usageFields("<code>"),
    }, "code")];
  }
  if (route === "omarchy snapshot" && usage === "<create|list|boot NUMBER|restore [NUMBER|backup|--cancel]>") {
    /** Boot always takes a number; restore also accepts a picker, backup or cancel. */
    const [boot, restore] = usageFields("<NUMBER> <NUMBER>");
    boot.integer = restore.integer = { min: 0 };
    return [action("<create|list|boot|restore>", {
      create: [], list: [], boot: [boot],
      restore: [action("[NUMBER|backup|--cancel]", { NUMBER: [restore], backup: [], "--cancel": [] }, "NUMBER")],
    })];
  }
  if (route === "omarchy sudo passwordless" && usage === "[MINUTES|permanent|--active|--disable]") {
    /** The current host caps temporary grants at one day. */
    const [minutes] = usageFields("<MINUTES>");
    minutes.integer = { min: 1, max: 1440 };
    return [action(usage, { MINUTES: [minutes], permanent: [], "--active": [], "--disable": [] }, "MINUTES")];
  }
  if (route === "omarchy launch or focus" && usage === "<window-pattern> [<launch-command>|-- <command> [args...]]") {
    /** The legacy launch string is one token; the -- form is a literal argv vector. */
    const [pattern, launch] = usageFields("<window-pattern> <launch-command>");
    launch.validate = value => value === "--" ? `${ui.invalidValue}: --` : undefined;
    return [pattern, action("[launch-command|--]", {
      "launch-command": [launch], "--": usageFields("<command> [args...]"),
    }, "launch-command")];
  }
  if (route === "omarchy games retro install" && usage === "[core path-to-game]") {
    return launcher(usageFields("[core] [path-to-game]"), 2);
  }
  if (route === "omarchy transcode" && usage === "[--path path] [input] [format] [resolution]") {
    /** Empty positional values invoke the host picker at that position. */
    const fields = usageFields(usage);
    /** The media type comes from the host, not from a guessed filename extension. */
    const [, input, format, resolution] = fields;
    input.path = input.pad = format.pad = true;
    format.kind = resolution.kind = "choice";
    format.choices = ["jpg", "png", "mp4", "gif"];
    resolution.choices = ["high", "medium", "low", "4k", "1080p", "720p"];
    resolution.validate = value => {
      if (!format.value || !value) return;
      /** Picture and video formats have disjoint resolution sets. */
      const picture = format.value === "jpg" || format.value === "png";
      if (picture !== /^(high|medium|low)$/.test(value)) return `${ui.invalidChoice}: ${format.value} / ${value}`;
    };
    return fields;
  }
  if (route === "omarchy webapp install" && /^\[name url icon(?:-url-or-name)? \[custom-exec\] \[mime-types\]\]$/.test(usage)) {
    /** MIME types always occupy argv position five, even without a custom command. */
    const icon = usage.includes("icon-url-or-name") ? "icon-url-or-name" : "icon";
    /** The new launcher normalizes bare domains to https and rejects other schemes. */
    const fields = usageFields(`[name] [url] [${icon}] [custom-exec] [mime-types]`);
    if (icon !== "icon") {
      fields[0].validate = value => value.includes("/") ? `${ui.invalidValue}: [name]` : undefined;
      fields[1].validate = value => /\s|^(?!https?:\/\/)[a-z][a-z0-9+.-]*:/i.test(value) ? `${ui.invalidValue}: [url]` : undefined;
    }
    fields[3].pad = true;
    return launcher(fields, 3);
  }
  if (route === "omarchy tui install" && /^\[name command window-style icon-url(?:-or-name)?\]$/.test(usage)) {
    /** A full group suppresses the interactive launcher wizard. */
    const fields = usageFields(`[name] [command] [float|tile] [${usage.includes("-or-name") ? "icon-url-or-name" : "icon-url"}]`);
    if (usage.includes("-or-name")) fields[0].validate = value => /\/|^\.\.?$/.test(value) ? `${ui.invalidValue}: [name]` : undefined;
    return launcher(fields, 4);
  }
  if (route === "omarchy hyprland window pop" && usage === "[width height x y]") {
    /** Width and height each have a default; x and y are only honored together. */
    const [width, height, x, y] = usageFields("[width] [height] [x] [y]");
    width.pad = height.pad = true;
    width.integer.min = height.integer.min = 1;
    x.integer = y.integer = {};
    y.requireWhen = () => Boolean(x.value);
    return [width, height, x, y];
  }
  if (/^omarchy brightness display(?: apple| ddc)?$/.test(route)) {
    /** Keep leading monitor and OSD controls exactly as the host advertises them. */
    const step = /(?:^| )([<\[]\+N%\|N%-\|N%(?:\|off\|on)?[>\]])$/.exec(usage);
    if (step) return [...usageFields(usage.slice(0, step.index)), adjustment(step[1], false)];
  }
  if (route === "omarchy audio output volume" && usage === "<raise|lower|mute-toggle|+N|-N>") {
    return [adjustment(usage, true)];
  }
  if (route === "omarchy reminder" && usage === "<minutes> [message] | -i|--interactive | show [-j|--json] | clear") {
    /** Long aliases are equivalent to -i/-j; --json only applies to show. */
    const schedule = usageFields("<minutes> [message]");
    schedule[0].integer = { min: 1 };
    return [action("<minutes|--interactive|show|clear>", {
      minutes: schedule, "--interactive": [], show: usageFields("[--json]"), clear: [],
    }, "minutes")];
  }
  if (route === "omarchy reminder" && usage === "<minutes> [message] | show | clear") {
    /** Only the scheduling branch has operands. The placeholder itself is not a token. */
    const [action, minutes, message] = usageFields("<minutes|show|clear> <minutes> [message]");
    action.value = "minutes";
    action.encode = value => value === "minutes" ? [] : [value];
    minutes.integer.min = 1;
    minutes.active = message.active = () => action.value === "minutes";
    return [action, minutes, message];
  }
  /** @type {Field[]} */
  const fields = usageFields(usage);
  if (route === "omarchy upgrade to quattro") {
    /** Dev packages exist on the rc and edge package repos only. */
    const dev = fields.find(field => field.flag === "--dev" && field.kind === "switch");
    /** Make no assumption about channels on hosts that advertise different options. */
    const channel = fields.find(field => field.flag === "--channel" && field.choices?.includes("stable"));
    if (dev && channel) channel.validate = value => dev.value && value === "stable" ? ui.devConflict : undefined;
  }
  if (route === "omarchy drive info" && usage === "<drive>") fields[0].path = true;
  if (route === "omarchy hook" && usage === "[name] [args...]" ||
      route === "omarchy hook install" && usage === "<type> <file>") {
    fields[0].required = true;
    fields[0].validate = value => /\/|^\.\.?$/.test(value) ? `${ui.invalidValue}: ${fields[0].label}` : undefined;
  }
  if (route === "omarchy share" && usage === "<clipboard|file|folder> [path...]") {
    fields[1].active = () => fields[0].value !== "clipboard";
  }
  if (route === "omarchy windows vm" && usage === "<install|remove|launch|stop|status> [options]") {
    /** The only documented option applies to launch, not install/remove/status. */
    const [keepAlive] = usageFields("[--keep-alive]");
    keepAlive.active = () => fields[0].value === "launch";
    fields[1] = keepAlive;
  }
  if (route === "omarchy plymouth set" || route === "omarchy plymouth preview") {
    /** 按声明匹配需要补充约束的参数。 */
    for (const field of fields) {
      if (field.label === "<background-hex>" || field.label === "<text-hex>") {
        field.validate = value => /^#?[\da-f]{6}$/i.test(value) ? undefined : `${ui.invalidValue}: #RRGGBB`;
      }
    }
  }
  if (route === "omarchy sudo passwordless" && usage === "[MINUTES]") fields[0].integer.min = 0;
  if (/^omarchy dev benchmark(?: cli| theme switcher)?$/.test(route) && fields[0]?.label === "[--repeat=<count>]") fields[0].integer.min = 1;
  if (route === "omarchy bluetooth device" && usage === "[pair|connect|disconnect|forget] <address>") {
    fields[0].required = true;
    fields[1].validate = value => /^(?:[\da-f]{2}:){5}[\da-f]{2}$/i.test(value) ? undefined : `${ui.invalidValue}: <address>`;
  }
  if (route === "omarchy display text size" && usage === "[size|reset]") {
    fields[0].validate = value => value && value !== "reset" && (!/^\d+$/.test(value) || +value < 9 || +value > 20)
      ? `${ui.invalidValue}: 9–20 / reset` : undefined;
  }
  if (route === "omarchy hyprland monitor scaling" && usage === "[--monitor NAME] [up|down|SCALE]") {
    fields[1].validate = value => value && !/^(up|down)$/.test(value) && (!/^\d+(\.\d+)?$/.test(value) || +value < 1 || +value > 4)
      ? `${ui.invalidValue}: up / down / 1–4` : undefined;
  }
  if (route === "omarchy hyprland monitor resolution" && usage === "[--monitor NAME] [WIDTHxHEIGHT[@RATE]]") {
    fields[1].validate = value => value && !/^\d+x\d+(@\d+(\.\d+)?)?$/.test(value)
      ? `${ui.invalidValue}: WIDTHxHEIGHT[@RATE]` : undefined;
  }
  if (route === "omarchy powerprofiles set" && usage === "[autodetect|ac|battery] [power-saver|balanced|performance]") {
    /** An omitted source still needs an explicit slot before the requested profile. */
    fields[0].positional = false;
    fields[1].encode = value => fields[0].value ? [value] : ["autodetect", value];
  }
  if ((route === "omarchy plugin remove" || route === "omarchy plugin update") && usage === "[id] [--yes]") {
    fields[0].validate = value => value && (!/^[a-z0-9][a-z0-9._-]*$/i.test(value) || value.includes(".."))
      ? `${ui.invalidValue}: [id]` : undefined;
  }
  if (route === "omarchy setup hostname" && usage === "[<name>]") {
    fields[0].validate = value => value && !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(value) ? `${ui.invalidValue}: <name>` : undefined;
  }
  if (route === "omarchy setup security sshd" && usage === "[--key=<public-key>] [--gh-keys <github-username>]") {
    fields[1].validate = value => {
      if (value && fields[0].value) return `${ui.invalidChoice}: --key / --gh-keys`;
      if (value && !/^[a-z0-9]([a-z0-9-]{0,37}[a-z0-9])?$/i.test(value)) return `${ui.invalidValue}: --gh-keys`;
    };
  }
  if (route === "omarchy launch screensaver" && usage === "[force] [options]" ||
      route === "omarchy audio sink availability" && usage === "[sources]") {
    fields[0].kind = "switch";
    fields[0].flag = route === "omarchy launch screensaver" ? "force" : "sources";
    fields[0].positional = false;
  }
  if (route === "omarchy update analyze logs" && usage === "[start byte]") {
    return [{ kind: "text", label: usage, integer: { min: 0 }, required: false, value: "" }];
  }
  if (route === "omarchy show done" && usage === "[exit-code]") fields[0].integer = {};
  if (route === "omarchy launch terminal" && fields[0]?.label === "[--pid=<terminal-pid>]") fields[0].integer = { min: 1 };
  if (route === "omarchy crash mute" && usage === "[--] [<program>] [on|off|toggle]") {
    fields[1].path = true;
    fields[1].validate = value => value && /(?:^|\/)\.{0,2}$/.test(value) ? `${ui.invalidValue}: <program>` : undefined;
  }
  if (route === "omarchy transcode ascii") {
    /** 按声明匹配需要补充约束的参数。 */
    for (const field of fields) {
      if (field.label === "[--width <columns>]" || field.label === "[--height <rows>]") field.integer.min = 1;
    }
  }
  return fields;
}
