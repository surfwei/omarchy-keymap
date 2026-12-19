/** Binding commands go through a one-line Lua field; reject control characters before quoting. */
function checkText(value) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) {
    throw new TypeError('Use a single line without control characters.');
  }
}

/** Shell keywords are syntax, not executable names, at the start of a command. */
const keywords = new Set('if then else elif fi do done case esac while until for in function select time coproc'.split(' '));

/** Join literal argv without expanding variables, substitutions, globs or empty words. @param {string[]} argv */
export function shellJoin(argv) {
  return argv.map((word, index) => {
    checkText(word);
    if (/^[a-zA-Z0-9_@%+:,./=-]+$/.test(word) && (index || (!word.includes('=') && !keywords.has(word)))) return word;
    return "'" + word.replaceAll("'", "'\\''") + "'";
  }).join(' ');
}

/** Read only from a terminal, accepting just an explicit y or Y. The command stays data in $1. */
const prompt = '[ -t 0 ] && printf "%s\\nRun this command? [y/N] " "$1" >&2 && IFS= read -r reply || exit 1; case "$reply" in y|Y) ;; *) exit 1 ;; esac; ';
/** Run in a child shell so even an explicit exit or exec cannot skip the hold prompt. */
const hold = 'sh -c -- "$1"; status=$?; printf "\\nPress Enter to close. " >&2; IFS= read -r reply; exit "$status"';

/** Build a binding, never execute it. @param {string} command @param {'direct'|'terminal'|'hold'} mode @param {boolean} confirm */
export function runCommand(command, mode = 'direct', confirm = false) {
  checkText(command);
  if (!command.trim()) throw new TypeError('Enter a command.');
  if (!['direct', 'terminal', 'hold'].includes(mode)) throw new TypeError('Unknown execution mode.');
  if (mode === 'direct' && !confirm) return command;
  /** Keep the terminal's stdin connected for interactive commands and password prompts. */
  const launcher = ['xdg-terminal-exec', '--', 'sh', '-c'];
  if (!confirm && mode === 'terminal') return shellJoin([...launcher, '--', command]);
  /** Only constant script text is parsed before confirmation. */
  const script = (confirm ? prompt : '') + (mode === 'hold' ? hold : 'exec sh -c -- "$1"');
  return shellJoin([...launcher, script, 'sh', command]);
}

/** Hyprland 0.57 takes a Lua dispatcher expression as one CLI argument. */
function action(zh, en, dispatcher, category = 'Windows') {
  return {zh, en, command: shellJoin(['hyprctl', 'dispatch', `hl.dsp.${dispatcher}`]), category};
}

/** Window, focus and workspace actions following Omarchy's default tiling.lua bindings. */
export const hyprland = [
  action('关闭窗口', 'Close window', 'window.close()'),
  action('切换浮动和平铺', 'Toggle floating', 'window.float({ action = "toggle" })'),
  action('切换全屏', 'Toggle fullscreen', 'window.fullscreen({ mode = "fullscreen", action = "toggle" })'),
  action('切换最大化', 'Toggle maximized', 'window.fullscreen({ mode = "maximized", action = "toggle" })'),
  action('切换窗口分组', 'Toggle window group', 'group.toggle()'),
  action('组内下一个窗口', 'Next window in group', 'group.next()'),
  action('组内上一个窗口', 'Previous window in group', 'group.prev()'),
  action('聚焦下一个窗口', 'Focus next window', 'window.cycle_next()'),
  action('聚焦上一个窗口', 'Focus previous window', 'window.cycle_next({ next = false })'),
  action('聚焦下一台显示器', 'Focus next monitor', 'focus({ monitor = "+1" })'),
  action('聚焦上一台显示器', 'Focus previous monitor', 'focus({ monitor = "-1" })')
];
for (const [zh, en] of [['左','left'], ['右','right'], ['上','up'], ['下','down']]) {
  hyprland.push(action(`向${zh}聚焦`, `Focus ${en}`, `focus({ direction = "${en}" })`),
    action(`向${zh}交换窗口`, `Swap window ${en}`, `window.swap({ direction = "${en[0]}" })`));
}
hyprland.push(
  action('下一个工作区', 'Next workspace', 'focus({ workspace = "m+1" })', 'Workspaces'),
  action('上一个工作区', 'Previous workspace', 'focus({ workspace = "m-1" })', 'Workspaces'),
  action('返回先前工作区', 'Return to former workspace', 'focus({ workspace = "previous_per_monitor" })', 'Workspaces'),
  action('切换暂存区', 'Toggle scratchpad', 'workspace.toggle_special("scratchpad")', 'Workspaces'),
  action('移入暂存区', 'Move window to scratchpad', 'window.move({ workspace = "special:scratchpad", follow = false })', 'Workspaces')
);
for (let i = 1; i <= 10; i++) {
  hyprland.push(action(`切换到工作区 ${i}`, `Switch to workspace ${i}`, `focus({ workspace = ${i} })`, 'Workspaces'),
    action(`移动窗口到工作区 ${i}`, `Move window to workspace ${i}`, `window.move({ workspace = ${i} })`, 'Workspaces'));
}

