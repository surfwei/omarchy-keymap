/** Reviewed standalone reads in Omarchy 4.6.1-1, plus the 3.8.5 version branch query.
 * Predicates can return 1 for a negative answer. Never infer safety from a group or suffix. */
const queries = new Set([
  "omarchy theme extras", "omarchy icons extras", "omarchy dev status", "omarchy monitor state",
  "omarchy runs browser", "omarchy pkg aur accessible", "omarchy update available", "omarchy show logo",
  "omarchy weather icon", "omarchy weather status", "omarchy network band", "omarchy launch versions",
  "omarchy version", "omarchy version branch", "omarchy version channel", "omarchy version pkgs",
  "omarchy channel current", "omarchy system stats", "omarchy region",
  "omarchy theme current", "omarchy theme list", "omarchy theme bg current",
  "omarchy icons current", "omarchy icons list", "omarchy font current", "omarchy font list", "omarchy games retro cores",
  "omarchy powerprofiles list", "omarchy power present", "omarchy battery present",
  "omarchy battery status", "omarchy hibernation available", "omarchy hibernation encrypted",
  "omarchy hyprland monitor focused", "omarchy hyprland monitor focused apple", "omarchy hyprland monitor laptop",
  "omarchy hyprland workspace layout current",
  "omarchy hw aarch64", "omarchy hw aarch64 apple", "omarchy hw aarch64 gb10", "omarchy hw aarch64 n1x",
  "omarchy hw aarch64 qualcomm", "omarchy hw asus expertbook b9406", "omarchy hw asus rog",
  "omarchy hw asus zenbook ux5406aa", "omarchy hw dell xps haptic touchpad", "omarchy hw dell xps oled",
  "omarchy hw display", "omarchy hw elgato camlink 4k", "omarchy hw external monitors", "omarchy hw facetimehd",
  "omarchy hw framework16", "omarchy hw hybrid gpu", "omarchy hw intel", "omarchy hw intel ptl",
  "omarchy hw intel sof", "omarchy hw laptop", "omarchy hw nvidia", "omarchy hw nvidia display",
  "omarchy hw nvidia gsp", "omarchy hw nvidia without gsp", "omarchy hw platform", "omarchy hw razer",
  "omarchy hw surface", "omarchy hw touchpad", "omarchy hw touchscreen", "omarchy hw vm",
  "omarchy hw vulkan", "omarchy hw x86",
]);

/** Readouts that take optional display flags or an explicit subject. */
const reports = new Set([
  "omarchy agent account list", "omarchy audio output sink", "omarchy audio sink availability",
  "omarchy debug idle", "omarchy drive info", "omarchy network password", "omarchy network status",
  "omarchy plugin list", "omarchy plugin validate", "omarchy theme dir", "omarchy update analyze logs",
]);

/** These setters print the current value without arguments in the reviewed version.
 * A missing or changed contract must go back through review, even for an empty argv. */
const getters = new Map([
  ["omarchy default agent", "[local|pi|omp|opencode|ori|claude|codex|grok|openclaw|agy|hermes|copilot|crush|cursor-agent|muse|kimi|qwen|dsh|mcode|freebuff|kilo|devin|amp]"],
  ["omarchy default browser", "[chromium|chrome|brave|brave-origin|edge|firefox|zen|ladybird]"],
  ["omarchy default dictation", "[backend]"],
  ["omarchy default editor", "[plain|code|cursor|zed|sublime_text|helix|vim|emacs|nvim]"],
  ["omarchy default terminal", "[alacritty|foot|ghostty|kitty]"],
  ["omarchy dns", "[Cloudflare|Google|AliDNS|DHCP|Custom]"],
  ["omarchy language", "[<code>|list|locale [<code>]|seed <code>]"],
  ["omarchy region formats", "[<code>|list|default]"],
  ["omarchy display text size", "[size|reset]"],
  ["omarchy font cjk", "[jp|kr|sc|tc|hk|default]"],
  ["omarchy battery limit", "status [--shell] | on | off | once | toggle"],
  ["omarchy hyprland corners", "[theme|sharp|rounded]"],
  ["omarchy hyprland window transparency", "[opaque|transparent|glassy]"],
  ["omarchy hyprland monitor resolution", "[--monitor NAME] [WIDTHxHEIGHT[@RATE]]"],
  ["omarchy hyprland monitor rotate", "[--monitor NAME] [0|90|180|270]"],
  ["omarchy hyprland monitor scaling", "[--monitor NAME] [up|down|SCALE]"],
  ["omarchy hyprland workspace layout default", "[dwindle|floating|scrolling]"],
]);

/** Literal names only, not paths, options, shell expressions or regular expressions.
 * @param {string} name */
function identifier(name) {
  return /^[a-zA-Z0-9_][a-zA-Z0-9_.+@-]*$/.test(name);
}

/** Recognize read-only argument combinations, not just a route name.
 * @param {{route:string,args:string}} command @param {string[]} args */
export function isQuery(command, args) {
  /** Only use getter-by-omission for recognized signatures. */
  const contract = getters.get(command.route);
  if (contract && contract !== command.args) return false;
  if (reports.has(command.route)) return true;
  // The dispatcher prints usage for bare battery limit, even though the
  // underlying script defaults to status. Only the explicit verb is a query.
  if (!args.length) return command.route !== "omarchy battery limit" && (!!contract || queries.has(command.route));
  /** Verb and operand for mixed getter/setter commands. */
  const [first, second] = args;
  switch (command.route) {
    case "omarchy debug": return args.includes("--print");
    case "omarchy agent account add": return first === "--check";
    case "omarchy agent resume": return first === "status" || first === "--active";
    case "omarchy audio tuning": return ["status", "match", "fronted-sink"].includes(first);
    case "omarchy camera tuning": return first === "status" || first === "match";
    case "omarchy camera":
    case "omarchy audio mv7plus": return first === "status" || (args.length === 1 && first !== "reset" && command.args?.includes(first + " ["));
    case "omarchy network wifi":
    case "omarchy network ethernet":
    case "omarchy bluetooth": return ["status", "list", "scan", "info", "password"].includes(first) || (first === "band" && (!second || second === "--json"));
    case "omarchy models": return ["list", "status", "logs", "network"].includes(first);
    case "omarchy reminder": return first === "show";
    case "omarchy dev font": return first === "list";
    case "omarchy capture screenrecording":
    case "omarchy screenrecording": return first === "--status";
    case "omarchy menu herdr keybindings":
    case "omarchy menu tmux keybindings": return first === "--print" || first === "-p";
    case "omarchy brightness display ddc": return args.length === 1;
    case "omarchy cmd present":
    case "omarchy cmd missing":
    case "omarchy pkg present":
    case "omarchy pkg missing": return args.every(identifier);
    case "omarchy hw match device tree": return args.every(name => /^[a-zA-Z0-9][a-zA-Z0-9,._-]*$/.test(name));
    case "omarchy hw match": return args.length === 1 && /^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/.test(first);
    case "omarchy toggle enabled":
    case "omarchy hyprland toggle enabled":
    case "omarchy hyprland toggle disabled":
    case "omarchy hyprland monitor focused apple": return args.length === 1 && identifier(first);
    case "omarchy hyprland monitor resolution":
    case "omarchy hyprland monitor rotate":
    case "omarchy hyprland monitor scaling": return args.length === 2 && first === "--monitor" && identifier(second);
    case "omarchy hyprland workspace layout current": return args.length === 1 && /^[1-9][0-9]*$/.test(first);
    case "omarchy language": return args.length === 1 ? first === "list" || first === "locale"
      : args.length === 2 && first === "locale" && identifier(second);
    case "omarchy region formats": return args.length === 1 && first === "list";
    case "omarchy battery limit": return first === "status" && (args.length === 1 || (args.length === 2 && second === "--shell"));
    case "omarchy battery status": return args.length === 1 && first === "--shell";
    case "omarchy system stats": return args.length === 1 && first === "--bar-widget";
    case "omarchy powerprofiles list": return args.length === 1 && first === "--active-state";
    case "omarchy theme list": return args.length === 1 && first === "--folders";
    case "omarchy icons current": return args.length === 1 && first === "--id";
    case "omarchy bluetooth power": return command.args === "<on|off|toggle|is-on>" && args.length === 1 && first === "is-on";
    case "omarchy rollcall": return !!command.args?.includes("[--list]") && args.length === 1 && first === "--list";
    // Older scripts can ignore unknown arguments and run the mutating default.
    case "omarchy migrate": return command.args === "[--pending]" && args.length === 1 && first === "--pending";
    case "omarchy theme bg intro": return command.args === "<enable|disable|toggle|status>" && args.length === 1 && first === "status";
    case "omarchy toggle idle": return command.args === "[toggle|stay-awake|allow-idle|status]"
      && args.length === 1 && (first === "status" || first === "--status");
    case "omarchy toggle nightlight": return command.args === "[--status]" && args.length === 1 && first === "--status";
    case "omarchy bar":
    case "omarchy dock":
      if (command.route === "omarchy bar" && first === "get") return true;
      return args.length === 1 && (first === "position" || first === "background" || (command.route === "omarchy dock" && first === "visibility"))
        && !!command.args?.includes(`${first} [`);
    default: return false;
  }
}
