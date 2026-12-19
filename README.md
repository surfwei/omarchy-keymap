# omarchy-keymap

在浏览器里编辑 Omarchy 和 Hyprland 的键位与快捷键，先试按，再应用到本机桌面。

你可以交换两个按键的位置，为轻按、长按和双击分配不同操作，也可以把常用命令收藏为预设。编辑器会列出被新快捷键覆盖的系统操作，方便你为它们安排新的组合键。

## 目录

- [安装](#安装)
- [使用](#使用)
  - [离线预览](#离线预览)
  - [接入 Hyprland](#接入-hyprland)
  - [备份与恢复](#备份与恢复)
- [命令行选项](#命令行选项)
- [维护者](#维护者)
- [参与贡献](#参与贡献)
- [许可证](#许可证)

## 安装

需要 `sh`、`realpath` 和 [Bun](https://bun.sh/) 1.2.3 或更高版本。npm 负责安装，运行时仍需能在终端执行 `bun`。

```sh
npm install -g omarchy-keymap
omarchy-keymap --version
```

## 使用

### 离线预览

不需要安装 Omarchy，也不会修改系统键位：

```sh
omarchy-keymap --demo
```

打开终端打印的本地地址（默认 `http://127.0.0.1:8787/`）。按 `Ctrl+C` 停止服务。

例如，想用 Caps 层移动光标：

1. 在「自定义」中选择 **Caps** 层，查看 `H`、`J`、`K`、`L` 对应的方向键。
2. 选择一个键，在「操作库」中更换操作，或设置要发送的目标组合键。
3. 在「待迁移」中检查被覆盖的系统快捷键，再到「试按」验证结果。

预览模式下，刷新页面会重置绑定。想保留方案，请先导出配置。

### 接入 Hyprland

**接入后会使用美式键盘布局，并将 Caps Lock 改为层键，不再用它切换大小写。** 请先备份现有的 Hyprland 配置。

需要运行 Omarchy 的 Linux 桌面、支持 Lua 配置的 Hyprland，以及 `hyprctl`、`xkbcli`、C 编译器 `cc` 和 Wayland 开发头文件。以桌面用户身份执行：

```sh
omarchy-keymap --init
```

这一步在 `~/.config/omarchy-keymap/` 初始化配置，不会自动修改 Hyprland。按终端输出的命令安装 Lua 桥接脚本、编译退格键辅助程序，再将以下两行分别放在现有默认快捷键定义的前后：

```lua
local apply_keymap = dofile(os.getenv('HOME') .. '/.local/share/omarchy-keymap/desktop.lua')
-- 保留现有的默认快捷键定义或加载语句
apply_keymap()
```

重新加载 Hyprland，确认没有配置错误，再启动编辑器：

```sh
hyprctl reload
hyprctl configerrors
omarchy-keymap --live
```

页面显示「本机 · Hyprland」后，点击「应用」并确认，整份草稿才会写入桌面配置。本机模式固定使用 `127.0.0.1:8787`；如果预览服务占用了该端口，请先停止预览。

### 备份与恢复

在「自定义」中点击「导出配置」保存 JSON 文件。恢复时选择「导入配置」，检查键位和自定义命令，再确认应用。只导入你信任的配置：快捷键可以执行命令。

要停用桌面集成，移除上面添加的两行 Lua 代码并重新加载 Hyprland。卸载 npm 包不会撤销手动修改的桌面配置。

## 命令行选项

不带参数运行 `omarchy-keymap` 时，如果桥接脚本已生成默认绑定清单，就进入本机模式；否则进入预览模式。

| 选项 | 用途 |
| --- | --- |
| `--demo` | 只使用内置的 Omarchy 4.6.1-1 命令目录，不查询本机 |
| `--preview` | 预览键位，优先读取本机 Omarchy 命令目录，未安装时使用内置目录 |
| `--init` | 初始化桌面配置并打印接入步骤 |
| `--live` | 编辑已接入的 Hyprland 桌面 |
| `--open` | 用 Omarchy 的浏览器启动器打开本机编辑器 |
| `-h`、`--help` | 查看帮助 |
| `-v`、`--version` | 查看版本 |

## 维护者

[@surfwei](https://github.com/surfwei)

## 参与贡献

欢迎[报告问题](https://github.com/surfwei/omarchy-keymap/issues)或提交 Pull Request。报告快捷键问题时，请注明运行模式、按键组合、预期行为和实际结果。不要附上 `~/.config/omarchy-keymap/token`。

本地开发需要 Bun 和 pnpm：

```sh
git clone https://github.com/surfwei/omarchy-keymap.git
cd omarchy-keymap
pnpm install --frozen-lockfile
pnpm test
pnpm demo
```

## 许可证

[MIT](LICENSE) © 2026 surfwei
