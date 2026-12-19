import { isQuery } from "./queries.js";

/** Omarchy 3.8.5 and 4.6.1-1: also cover prompts and indirect authentication not marked requires_sudo. */
const interactive = new Set([
  "omarchy drive password", "omarchy drive select", "omarchy launch docker tui",
  "omarchy pkg install", "omarchy pkg aur install", "omarchy pkg remove",
  "omarchy remove preinstalls", "omarchy screensaver", "omarchy setup dns", "omarchy show done",
  "omarchy sudo reset", "omarchy tz select", "omarchy update confirm", "omarchy update restart",
  "omarchy brightness display apple", "omarchy install browser", "omarchy install dropbox",
  "omarchy install gaming geforce now", "omarchy install gaming retroarch", "omarchy install helix",
  "omarchy install vscode", "omarchy install zed", "omarchy pkg aur add", "omarchy update aur pkgs",
  "omarchy update branch", "omarchy update git",
  "omarchy dev link", "omarchy dev unlink", "omarchy dev pkg test", "omarchy menu timezone",
  "omarchy setup hostname", "omarchy setup keyboard", "omarchy openclaw onboard", "omarchy restart audio",
  "omarchy install editor emacs", "omarchy install editor helix", "omarchy install editor vscode",
  "omarchy install editor zed", "omarchy install gaming geforce-now", "omarchy remove gaming battlenet",
]);

/** Match the reviewed argv against the host scripts' prompt guards, not their usage strings.
 * @param {{route:string,args:string,requires_sudo:boolean}} command @param {string[]} args */
function needsTerminal(command, args) {
  if (command.route === "omarchy debug") return !args.includes("--no-sudo") || !args.includes("--print");
  if (command.requires_sudo || interactive.has(command.route)) return true;
  /** Some prompts depend on flag order, not just presence. */
  const [first, second] = args;
  switch (command.route) {
    case "omarchy agent": return args.includes("--inline");
    case "omarchy agent prompt": return first === "--inline";
    case "omarchy agent instructions": return first === "--edit";
    case "omarchy agent account add": return first !== "--check";
    // Even with confirmation skipped, Copilot signs out inside its own terminal session.
    case "omarchy agent account remove":
      return !(first === "--yes" || (first === "--agent" && second === "--yes")) || args.includes("copilot");
    case "omarchy launch editor": return first === "--inline" || first === "--terminal";
    case "omarchy launch openclaw": return first === "--tui";
    case "omarchy launch about": return first === "--render";
    case "omarchy default agent":
    case "omarchy default browser":
    case "omarchy default editor":
    case "omarchy default terminal": return first === "--install";
    case "omarchy dev add migration": return !args.includes("--no-edit");
    case "omarchy migrate": return command.args !== "[--pending]" || (first !== "--pending" && first !== "--check");
    case "omarchy setup git": return !args.length;
    case "omarchy dns": return args.length > 0;
    case "omarchy audio tuning": return first === "on" || first === "off";
    case "omarchy camera": return first === "watch";
    // Without a TTY the Wi-Fi CLI cannot use getpass for protected networks.
    case "omarchy network wifi": return args.find(arg => arg !== "--json") === "connect";
    case "omarchy models":
      return (first === "use" && !args.includes("--detach")) || first === "pair" || first === "hold"
        || (first === "link" && second === "setup")
        || (first === "share" && !!second && !second.startsWith("-") && !args.includes("--off"));
    case "omarchy plugin clone": return args.includes("--edit");
    case "omarchy plugin add":
    case "omarchy plugin remove":
    case "omarchy plugin update":
      return (!args.includes("--yes") && !args.includes("-y"))
        || (command.route !== "omarchy plugin update" && !args.some(arg => arg && !arg.startsWith("-")));
    case "omarchy games vibes install":
    case "omarchy icons install":
    case "omarchy theme install":
    case "omarchy theme remove": return !args[0];
    case "omarchy tui remove":
    case "omarchy webapp remove": return args.length === 0;
    case "omarchy tui install": return args.length !== 4;
    case "omarchy webapp install": return args.length < 3;
    case "omarchy share": return args.length === 1 && args[0] !== "clipboard";
    // A brightness adjustment can delegate to the Apple display helper, which runs sudo.
    case "omarchy brightness display": {
      /** First argument after the display options. */
      let index = 0;
      while (args[index] === "--no-osd" || args[index] === "--monitor") index += args[index] === "--monitor" ? 2 : 1;
      return args[index] !== "on" && args[index] !== "off";
    }
    default: return false;
  }
}

/** Power/session changes and destructive verbs are route tokens, not substrings
 * of user input such as a theme called "Remove". Skipping a host prompt with
 * --yes never opts out of the shortcut's own confirmation.
 * @param {{route:string,args:string,requires_sudo:boolean}} command @param {string[]} args */
function needsConfirmation({ route, requires_sudo }, args) {
  if (route === "omarchy debug" && args.includes("--no-sudo")) return false;
  if (requires_sudo || / (?:sudo|install|reinstall|uninstall|remove|wipe|erase|delete|purge|prune|logout|reboot|shutdown|poweroff|hibernate)(?: |$)/.test(route)) return true;
  if (/ (?:close[ -]all|factory[ -]reset|power off)$/.test(route)) return true;
  /** Only check verbs on routes that parse them as operations. */
  const [verb] = args;
  switch (route) {
    case "omarchy system":
    case "omarchy power": return ["off", "logout", "reboot", "firmware", "shutdown", "poweroff", "suspend", "hibernate"].includes(verb);
    case "omarchy plugin add":
    case "omarchy pkg add":
    case "omarchy pkg aur add":
    case "omarchy pkg drop":
    case "omarchy suspend":
    case "omarchy update restart":
    case "omarchy dev link":
    case "omarchy dev unlink":
    case "omarchy network password": return true;
    case "omarchy bluetooth":
    case "omarchy bluetooth device":
    case "omarchy network wifi":
    case "omarchy network ethernet":
    case "omarchy models": return ["forget", "remove", "password"].includes(verb);
    case "omarchy menu plugin": return verb === "remove";
    case "omarchy windows vm": return verb === "install" || verb === "remove";
    case "omarchy snapshot": return verb === "restore" || verb === "boot";
    case "omarchy boot switch": return verb === "install" || verb === "revert";
    case "omarchy default agent":
    case "omarchy default browser":
    case "omarchy default editor":
    case "omarchy default terminal": return verb === "--install";
    default: return false;
  }
}

/** Decide how a shortcut should run, without invoking anything.
 * @param {{route:string,args:string,requires_sudo:boolean}} command @param {string[]} [args]
 * @returns {{mode: "terminal" | "hold" | "direct", confirm: boolean}} */
export function policy(command, args = []) {
  /** Interactive prompts and sudo must have a TTY even on a report route. */
  const mode = needsTerminal(command, args) ? "terminal" : isQuery(command, args) ? "hold" : "direct";
  return { mode, confirm: needsConfirmation(command, args) };
}
