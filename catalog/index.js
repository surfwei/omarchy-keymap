import { lstatSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";
import labels from "./labels-zh.json";
import samples from "./examples-4.6.1.json";

/**
 * @typedef {{route: string, summary: string, args?: string, examples?: string[],
 *   aliases?: string[], routes?: string[], filename_route?: string, requires_sudo?: boolean}} Metadata
 * @typedef {Metadata & {group: string, name: string, hidden?: boolean}} HostCommand
 * @typedef {{route: string, group: string, name: string, summary: string, args: string,
 *   aliases: string[], examples: string[], requires_sudo: boolean, zh: string,
 *   category: string, hidden: boolean, invocation: string}} Command
 */

/** @type {Map<string, string>} CLI group → Chinese category. */
const categories = new Map();
/** @type {[string, string]} Category and the groups it owns. */
for (const [category, groups] of [
  ["桌面外观", "theme capture font bar branding dock hyprland icons menu osd shell tray plymouth screensaver swayosd"],
  ["应用与启动", "default launch games webapp chromium plugin tui windows notification reminder weather"],
  ["文件与网络", "file clipboard dns network share tailscale upload wifi"],
  ["硬件设备", "bluetooth brightness device disk display drive hw monitor n1x rollcall"],
  ["影音与输入", "audio camera dictation input transcode voxtype ascii"],
  ["电源管理", "battery hibernation power powerprofiles sleep ac"],
  ["开发与助手", "agent dev git hook mise models nvim openclaw npx"],
  ["软件维护", "install pkg reinstall remove refresh restart"],
  ["更新与备份", "channel migrate snapshot update upgrade version branch"],
  ["系统与安全", "boot kernel lifecycle realtime security state sudo system toggle"],
  ["系统设置", "apply done i18n language locale provision region setup config first tz"],
  ["诊断与状态", "cmd crash debug runs show"],
]) {
  /** @type {string} Stable CLI group name. */
  for (const group of groups.split(" ")) categories.set(group, category);
}

/** Old spellings are search aliases only if their public replacements exist. */
const replacements = new Map([
  ["omarchy hw apple silicon", "omarchy hw aarch64 apple"],
  ["omarchy hw n1x", "omarchy hw aarch64 n1x"],
  ["omarchy launch nautilus", "omarchy launch files"],
  ["omarchy launch nautilus cwd", "omarchy launch files cwd"],
  ["omarchy toggle hybrid gpu", "omarchy device gpu hybrid"],
  ["omarchy toggle touchpad", "omarchy device touchpad"],
  ["omarchy toggle touchscreen", "omarchy device touchscreen"],
  ["omarchy update user notify", "omarchy migrate notify"],
]);

/** @returns {string | null} Only a genuinely absent installation permits offline fallback. */
function discover() {
  /** Executable selected by the host's PATH. */
  const cli = Bun.which("omarchy");
  if (cli) return cli;
  /** @type {string} Search directory; Bun.which skips non-executable files. */
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    /** Candidate file or broken installation symlink. */
    const path = join(dir, "omarchy");
    /** Read the link itself so a dangling link is not mistaken for absence. */
    const entry = lstatSync(path, { throwIfNoEntry: false });
    if (entry?.isFile() || entry?.isSymbolicLink()) {
      throw new Error(`LOCAL · 无法执行 omarchy，请检查链接和执行权限：${path}`);
    }
  }
  return null;
}

/** @param {unknown} value @returns {value is string[] | undefined} */
function optionalStrings(value) {
  return value === undefined || (Array.isArray(value)
    && value.every(/** @param {unknown} item */ item => typeof item === "string"));
}

/** @param {HostCommand} record @returns {boolean} */
function validCommand(record) {
  if (!record || typeof record !== "object") return false;
  /** Older hosts omit optional fields, but must identify the same canonical route. */
  const { route, group, name, summary, args = "", examples, aliases, routes,
    requires_sudo = false, hidden = false, filename_route = route } = record;
  return typeof group === "string" && /^[^-\s]\S*$/.test(group)
    && typeof name === "string" && (!name || /^[^-\s]\S*(?: [^-\s]\S*)*$/.test(name))
    && route === (name ? `omarchy ${group} ${name}` : `omarchy ${group}`)
    && typeof summary === "string" && typeof args === "string"
    && typeof requires_sudo === "boolean" && typeof hidden === "boolean"
    && typeof filename_route === "string" && optionalStrings(examples) && optionalStrings(aliases) && optionalStrings(routes);
}

/** The only process this module starts is the fixed, read-only discovery query.
 * @param {string} cli @param {boolean} advanced @returns {Promise<HostCommand[]>} */
async function readLocal(cli, advanced) {
  /** Older installations may only understand the public query. */
  const args = advanced ? ["commands", "--all", "--json"] : ["commands", "--json"];
  /** Supply the packaged path for non-login sessions without changing the server environment. */
  const env = !process.env.OMARCHY_PATH && cli === "/usr/bin/omarchy"
    && statSync("/usr/share/omarchy/themes", { throwIfNoEntry: false })?.isDirectory()
    ? { ...process.env, OMARCHY_PATH: "/usr/share/omarchy" } : process.env;
  /** Discovery must never take over the terminal. */
  const child = Bun.spawn([cli, ...args], { env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  /** Drain both output streams concurrently, including on nonzero exit. */
  const [stdout, stderr, status] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  if (status !== 0) {
    throw new Error(`LOCAL · omarchy ${args.join(" ")} 退出码 ${child.signalCode || status}：${stderr || stdout}`);
  }
  /** @type {{ok?: boolean, commands?: HostCommand[], error?: string}} Host envelope. */
  let catalog;
  try {
    catalog = JSON.parse(stdout);
  } catch (cause) {
    throw new Error(`LOCAL · omarchy 命令目录不是有效的 JSON：${cause.message}`, { cause });
  }
  if (catalog?.ok !== true || !Array.isArray(catalog.commands)) {
    /** Preserve the host's explanation if it rejected the request. */
    const reason = typeof catalog?.error === "string" ? catalog.error : "需要 { ok: true, commands: […] }";
    throw new Error(`LOCAL · Omarchy 命令目录格式无效：${reason}`);
  }
  /** @type {[number, HostCommand]} Invalid hidden entries also indicate a broken catalog. */
  for (const [index, record] of catalog.commands.entries()) {
    if (!validCommand(record)) throw new Error(`LOCAL · Omarchy 命令目录格式无效：commands[${index}]`);
  }
  return catalog.commands;
}

/** Build preview data only. Never interpret example text as arguments or inherit execution flags.
 * @param {Metadata} record @param {string} group
 * @param {Map<string, string>} [hiddenLabels] Script labels for hidden rows only.
 * @returns {Command} */
function commandFor(record, group, hiddenLabels) {
  /** The snapshot uses the group name for a group-only command; the host uses an empty name. */
  const { route, summary, args = "", requires_sudo = false, filename_route } = record;
  /** Derive the display name from the canonical route in both formats. */
  const name = route.slice(`omarchy ${group} `.length) || group;
  /** All advertised spellings point to one canonical row. */
  const aliases = new Set(record.routes);
  if (filename_route) aliases.add(filename_route);
  /** @type {string} Host or snapshot alias. */
  for (const alias of record.aliases ?? []) aliases.add(alias);
  /** Filename spelling for hidden script search and translated descriptions. */
  const script = hiddenLabels && (filename_route || route).replaceAll(" ", "-");
  if (script) aliases.add(script);
  aliases.delete(route);
  /** On 4.6.1 the menu parent shadows its region picker; only use the advertised workaround. */
  const invocation = route === "omarchy menu region" && aliases.has("omarchy menu region formats")
    ? "omarchy menu region formats" : route;
  /** Do not suggest obsolete operands when the installed argument contract has changed. */
  const sample = samples[route];
  /** Host examples win; the final fallback is display text, not a help request. */
  const examples = record.examples?.length ? record.examples : sample?.args === args ? sample.examples
    : [args ? `${invocation} --help` : invocation];
  return {
    route, group, name, summary, args, aliases: [...aliases], examples, requires_sudo,
    zh: labels[route] ?? hiddenLabels?.get(script) ?? name, category: categories.get(group) ?? "其他",
    hidden: !!hiddenLabels, invocation,
  };
}

/** Load local metadata or the independent Omarchy 4.6.1-1 reference. Hidden rows are browse-only.
 * @param {{demo?: boolean, advanced?: boolean}} [options]
 * @returns {Promise<{mode: 'LOCAL' | 'DEMO', commands: Command[], groupLabels: Record<string, string>}>} */
export async function loadCatalog({ demo = false, advanced = false } = {}) {
  /** Explicit demo mode skips even PATH inspection. */
  const cli = demo ? null : discover();
  /** @type {Map<string, Command>} Canonical public routes take priority over aliases and hidden duplicates. */
  const commands = new Map();
  /** @type {HostCommand[]} Only host-provided rows are eligible in local mode. */
  const hidden = [];
  if (cli) {
    /** @type {HostCommand} Validated host row. */
    for (const record of await readLocal(cli, advanced)) {
      if (record.hidden) {
        if (advanced) hidden.push(record);
      } else if (!commands.has(record.route)) {
        commands.set(record.route, commandFor(record, record.group));
      }
    }
  } else {
    /** Public snapshot stays out of local discovery. */
    const { default: snapshot } = await import("./demo-4.6.1-1.json");
    /** @type {{name: string, commands: Metadata[]}} Grouped offline rows. */
    for (const group of snapshot) {
      /** @type {Metadata} Public reference record. */
      for (const record of group.commands) commands.set(record.route, commandFor(record, group.name));
    }
  }
  /** @type {[string, string]} Retired script and the current canonical command. */
  for (const [alias, target] of replacements) {
    /** @type {Command | undefined} A local installation may have neither or both spellings. */
    const command = commands.get(target);
    if (command && !commands.has(alias) && !command.aliases.includes(alias)) command.aliases.push(alias);
  }
  if (advanced) {
    /** Hidden metadata is a translation reference only when a CLI is installed. */
    const { default: snapshot } = await import("./hidden-4.6.1.json");
    /** Match renamed hidden commands by their original script spelling. */
    const byScript = new Map();
    /** @type {{route: string, zh: string}} Bilingual reference row. */
    for (const item of snapshot) byScript.set(item.route.replaceAll(" ", "-"), item.zh);
    /** @type {Metadata} Hidden script metadata, never a runnable action. */
    for (const record of cli ? hidden : snapshot) {
      /** Canonical identity remains distinct from the filename spelling. */
      const { route } = record;
      /** Only an existing public destination can supersede this hidden script. */
      const replacement = replacements.get(route);
      if (commands.has(route) || (replacement && commands.get(replacement)?.hidden === false)) continue;
      /** First route word after the CLI is the group even when the name is empty. */
      const group = route.split(" ", 2)[1];
      commands.set(route, commandFor(record, group, byScript));
    }
  }
  if (!commands.size) throw new Error("LOCAL · Omarchy 命令目录没有可显示的命令");
  /** @type {Record<string, string>} Keep translated group search separate from actual CLI aliases. */
  const groupLabels = Object.create(null);
  /** @type {Command} Include only group labels relevant to this catalog. */
  for (const { group } of commands.values()) groupLabels[group] ??= Object.hasOwn(labels, group) ? labels[group] : group;
  return { mode: cli ? "LOCAL" : "DEMO", commands: [...commands.values()], groupLabels };
}
