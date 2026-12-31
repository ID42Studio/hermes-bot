[English](README.md) · [Português (Brasil)](README.pt-BR.md) · [简体中文](README.zh-CN.md)

<p align="center">
  <img src="src-tauri/icons/icon.png" alt="Hermes Bot" width="88">
</p>

<h1 align="center">Hermes Bot</h1>

<p align="center"><strong>与你的 Bot 对话。</strong></p>

<p align="center">
  <a href="https://github.com/ID42Studio/hermes-bot/actions/workflows/ci.yml"><img src="https://github.com/ID42Studio/hermes-bot/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/ID42Studio/hermes-bot/releases/latest"><img src="https://img.shields.io/github/v/release/ID42Studio/hermes-bot?display_name=tag" alt="最新版本"></a>
  <a href="https://github.com/ID42Studio/hermes-bot/releases/latest"><img src="https://img.shields.io/badge/Linux%20%C2%B7%20Windows%20%C2%B7%20macOS%20%C2%B7%20Android-2a3cc7" alt="Linux、Windows、macOS 和 Android"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT 许可证"></a>
</p>

<p align="center">
  <img src="docs/readme/hero.png" alt="桌面端与 Hermes 的对话。侧边栏列出各个 Bot 和一个 Planning 房间。对话中有表格、代码，以及 Bot 编写的 HTML 预览。" width="960">
</p>

<p align="center"><em>桌面端对话，连接的是本地演示网关。应用顶栏就是窗口标题栏。</em></p>

一款安静的桌面和 Android 客户端，用于连接你已在运行的 [Hermes Agent](https://github.com/NousResearch/hermes-agent) 网关。一个对话，一个在 Bot 工作时会动的头像，还有一行说明它正在做什么的短句。其余功能都只需点一下。

## 目录

- [这是什么](#这是什么)
- [概念](#概念)
- [功能](#功能)
- [下载](#下载)
- [安装](#安装)
- [快速上手](#快速上手)
- [配置](#配置)
- [故障排查](#故障排查)
- [开发](#开发)
- [架构](#架构)
- [项目结构](#项目结构)
- [语言](#语言)
- [参与贡献](#参与贡献)
- [许可证](#许可证)

## 这是什么

Hermes Agent 是自托管的智能体。它的网关（Hermes Webapp）保存着各个 Bot 及其记忆和工具。Hermes Bot 是这个网关的客户端。智能体、模型和沙箱都留在服务器上。

安装版应用用网关的用户名和密码登录；也可以使用 Hermes Cloud：粘贴仪表盘地址，然后在系统浏览器中完成原生登录。随后，应用会申请一张一次性的 WebSocket 票据，并在 `/api/ws` 上使用 `hermes-gateway-v1` 协议通信。登录和签发票据都在 Rust 进程中进行，不带 `Origin` 请求头，因为 Webapp 会拒绝从 webview 的源写入的 Cookie。票据不会出现在 URL 或日志中。Cloud 会话在签发票据时会发送 `Authorization: Bearer`。

界面力求安静。你在一个连续的对话里与一个 Bot 交谈。回复进行期间，头像会跳动，并用几个字说明当前步骤（“思考中”、“正在写文件”、“正在处理”）。模型、技能、定时任务、文件和搜索可从顶栏或“编辑 Bot”中打开。

## 概念

应用中经常出现五个词，它们的含义各不相同。

| 词语                   | 含义                                                                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **主机**（Host）       | 你登录的 Hermes 安装：一个地址加用户名和密码，或者一个 Hermes Cloud 仪表盘。                                                                              |
| **网关**（Gateway）    | 该主机上的一个 Hermes Agent 网关。一台主机可以列出多个网关（在 Hermes Desktop 的 Settings > Gateways 中）。同一时间只打开一个，其余的通过主机的中继访问。 |
| **连接**（Connection） | 保存在此设备上的一台主机，有自己的登录信息。可以保存多个；切换连接时，应用会重启并连接到另一台主机。                                                      |
| **Bot**                | 当前网关上的一个 Hermes 配置（profile）：有自己的对话、人设、模型、技能、工具、连接器、登录信息和 MCP 服务器。                                            |
| **房间**（Room）       | 供二到六个 Bot 共用的对话，需要网关提供 `groups` 方法。                                                                                                   |

账户栏显示当前打开的连接或网关。账户菜单列出该主机的其他网关，以及其他已保存的连接。

## 功能

**对话中**

- 每个 Bot 配置有一个连续的对话，历史记录始终跟随该 Bot。
- 对话会自动跟随最新消息，直到你向上滚动。
- 房间，需要网关声明支持 `groups` 方法。房间是二到六个 Bot 共用的对话。在房间设置中可以添加和移除 Bot、邀请同一主机上其他网关的 Bot，并选择没有 @ 时由谁回答。
- 审批和澄清问题直接在对话中回答。密钥、已保存的登录、密码管理器解锁和验证码则在安全窗口中输入。
- 引用回复、文件附件和斜杠命令。
- 语音输入：点按麦克风并说话，网关自带的语音转文字会把内容填入消息框，供你在发送前检查。需要 Hermes Agent 提供 `/api/audio/transcribe`，并在网关上设置 STT 提供方。
- 朗读：点按回复下方的扬声器，用该 Bot 自己的声音朗读（`/api/audio/speak`，使用网关上设置的 TTS 提供方）。“免提对话”（波形按钮）会一直聆听到你停顿，发送你说的话，朗读回复，然后继续聆听。连续两轮没有说话，或点按 ×，即可结束。
- 回复进行期间，可以选择“引导回复”、“排队”或“停止并发送”。

**Bot 工作时**

- 程序生成的头像，在每台设备上形状相同，不含字母。Bot 忙碌时头像会动。
- 最新消息下方的状态行：头像加一句短语。这一行不属于对话记录。
- 八秒后，或进入第二个步骤时，短语变为“正在处理”。二十秒后会加上已用时间。“被你停止”在三秒后消失。

**打开更多功能时**

- 按对话设置模型、推理和快速模式。
- “编辑 Bot”，每个 Bot 各自设置：资料和颜色、工具（动作、每个动作使用的提供方，以及技能）、模型与人设，还有“访问”标签页，其中包含该 Bot 的连接器、已保存的登录、密钥和 MCP 服务器。已开启但缺少密钥的动作会给出提示，并可直接打开“密钥”。
- 侧边面板包含“动态”（正在进行的工作、可编辑的定时任务）、“资料库”（文件）和“记忆”；在“记忆”中可以查看、编辑和删除 Bot 记住的内容。过往对话也在这里，定时任务的运行记录收在一个默认折叠的分组中。
- 预览 Bot 生成的 PDF、HTML 和其他文件。HTML 从独立的源提供，因此其中的脚本可以运行。
- 在当前对话中搜索，以及“需要你处理”列表，汇集审批、问题、密钥请求和失败的定时任务。
- 系统通知，可在“设置”中关闭。
- 浅色、深色或跟随系统。支持英语、巴西葡萄牙语、西班牙语、法语、德语、俄语、日语、简体中文和繁体中文。
- 托盘图标（桌面端）：Bot 工作时显示最忙的那个 Bot 的头像，并提供“最近的 Bot”菜单，列出每个 Bot 的状态。
- “关于 Hermes Bot”是“设置”中的一个部分，显示应用版本、平台和网关版本，并可通过“复制详情”生成用于提交 issue 的报告。有新版本时，“设置”中的“关于”一行会提示。
- 桌面端自动更新。侧边栏的卡片会提示新版本，也可以在“设置 > 关于 Hermes Bot”中点击“检查更新”。在 Android 上，同一张卡片会下载新的 APK，由你确认安装。
- “设置 > 在 Hermes 中打开”会打开网关自己的网页，用于插件、消息渠道、安全策略、服务器设置和备份。

**网关与连接**

- 登录一次，即可看到主机上注册的所有网关。可在账户菜单和“设置”中切换。如果仍有回复在进行，应用会先询问。
- 回到某个网关时，会标出你打开其他网关期间有新动态的对话和房间。
- 可保存到其他主机的连接，每个连接有自己的登录信息。在“设置 > 账户与连接”中可以重命名、更改颜色、断开或移除。
- “设置 > 模型与网关”把提供方密钥和主模型保存在网关上。应用不保留该密钥。

**Bot 可以访问的内容**

- 连接器：Gmail、Google Calendar 和 Notion 等托管应用。登录会打开系统浏览器，账号保留在网关上。
- 密码与登录：由 Bot 替你登录网站。密码加密保存在网关上，绝不会发回应用。网关上的密码管理器（1Password、Bitwarden）可以解锁，也可以开启或关闭。
- 密钥：Bot 的动作所读取的 API 密钥（Brave Search、Browserbase、ElevenLabs 等），以及供它自己的脚本、技能和 MCP 服务器使用的自定义密钥。值会写入网关上该 Bot 的 `.env`，绝不会返回应用。
- MCP 服务器：本地（一条命令行）或远程（一个 URL，使用令牌或 OAuth）。保存时会测试服务器并列出其工具。

**快捷键**

| 按键                    | 操作                               |
| ----------------------- | ---------------------------------- |
| Ctrl 或 Cmd + K         | 前往 Bot、房间或网关               |
| Ctrl 或 Cmd + 1 到 9    | 打开前九个 Bot 中的一个            |
| Ctrl 或 Cmd + N         | 与当前 Bot 开始新对话              |
| Enter、Shift + Enter    | 发送、换行                         |
| Ctrl 或 Cmd + F         | 搜索当前对话                       |
| Ctrl 或 Cmd + Shift + T | 动态                               |
| Ctrl 或 Cmd + /         | 显示所有快捷键                     |
| Ctrl + Shift + 1 到 9   | 切换到已保存的连接或网关           |
| Escape                  | 关闭抽屉、侧边面板或最前面的对话框 |

### Bot 工作时

头像和短语就是全部的状态提示。发送按钮会变成停止按钮。

<p align="center">
  <img src="docs/readme/working.gif" alt="状态行动画：Bot 头像旁显示 Working on it（正在处理），发送按钮变为停止按钮。" width="960">
</p>

### 登录与设置

登录需要网关地址、用户名和密码。同一张卡片上的另一个选项是 Hermes Cloud：粘贴仪表盘地址，安装版应用会打开系统浏览器。语言和诊断日志位于“语言与诊断”下。“设置”打开后是一个简短的列表：通用、账户与连接、模型与网关、Bot 访问、在 Hermes 中打开，以及关于 Hermes Bot。密码（或 Cloud 的访问令牌和刷新令牌）保存在设备上。更改服务器或用户时会再次要求输入密码。Cloud 会话则提供“重新登录”。

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/readme/signin.png" alt="登录 Hermes：服务器地址、用户名、密码，以及折叠的“语言与诊断”部分。浏览器预览还提供“使用演示服务器”。" width="440">
      <br><em>登录。演示按钮只存在于浏览器预览中，安装版应用不会显示。</em>
    </td>
    <td width="50%" valign="top">
      <img src="docs/readme/settings.png" alt="“设置”列表：通用、账户与连接、模型与网关、Bot 访问、在 Hermes 中打开，以及关于 Hermes Bot。" width="440">
      <br><em>演示会话中的“设置”，因此服务器是本地预览。</em>
    </td>
  </tr>
</table>

Hermes Cloud 是该卡片上的另一个标签页。下图中的地址只是占位示例。

<img src="docs/readme/cloud-signin.png" alt="登录 Hermes，已选择 Hermes Cloud。仪表盘地址为 https://hermes.example.com，“语言与诊断”保持折叠。" width="440">

### Bot 可以访问什么

“编辑 Bot > 访问”汇集了一个 Bot 可以使用的一切：连接器、密码与登录、密钥和 MCP 服务器。每个 Hermes 配置各自独立保存，因此该标签页只作用于当前打开的 Bot。在这里所做的更改会立即发送到网关，无需另行保存。“设置”中的“Bot 访问”是通往同一标签页的快捷入口。

每一行都遵循同样的样式：名称加一个状态（绿色表示正常，琥珀色表示需要留意，红色表示失败，仅有边框表示关闭），行内最多一个操作，其余操作在 ⋯ 菜单中，“移除”始终排在最后。

<img src="docs/readme/access.png" alt="侧边面板中的“编辑 Bot”，位于“访问”标签页。连接器列出 Gmail（已连接）及一个工作账号、Google Calendar（需要登录）及“重新登录”按钮，以及 Slack（关闭）及“开启”按钮。" width="340">

### 在手机上

界面相同。顶栏保留 Bot 名称，Bot 列表从菜单打开，右侧的圆点表示连接状态。Android 会将界面绘制在系统状态栏和导航栏之间。

<table>
  <tr>
    <td width="33%" valign="top"><img src="docs/readme/mobile-light.png" alt="浅色模式下的手机布局，顶栏显示 Bot 名称，对话中有表格、代码和文件。" width="220"></td>
    <td width="33%" valign="top"><img src="docs/readme/mobile-dark.png" alt="同一手机布局的深色模式。" width="220"></td>
    <td width="33%" valign="top"><img src="docs/readme/mobile-drawer.png" alt="手机上的 Bot 列表，包含 Hermes、Pesquisa 和一个 Planning 房间。" width="220"></td>
  </tr>
</table>

任务、文件、房间和对话框的更多截图见 [`docs/screenshots/`](docs/screenshots/)。

## 下载

当前安装包在[最新版本](https://github.com/ID42Studio/hermes-bot/releases/latest)页面。文件命名格式为 `hermes-bot-<version>-<os>-<arch>`。

| 平台                            | 文件                                         |
| ------------------------------- | -------------------------------------------- |
| Linux，Debian 和 Ubuntu         | `hermes-bot-<version>-linux-amd64.deb`       |
| Linux，不使用包管理器           | `hermes-bot-<version>-linux-amd64.AppImage`  |
| Linux，Fedora 及其他 RPM 发行版 | `hermes-bot-<version>-linux-amd64.rpm`       |
| Windows 安装程序                | `hermes-bot-<version>-windows-x64-setup.exe` |
| Windows Installer 包            | `hermes-bot-<version>-windows-x64.msi`       |
| Android，arm64                  | `hermes-bot-<version>-android-arm64.apk`     |
| macOS，Apple 芯片               | `hermes-bot-<version>-macos-arm64.dmg`       |

macOS 磁盘映像会在其构建完成后附加到发布页。即使没有可用的 macOS 构建机，其他文件也不受影响。发布的构建在 Linux 上为 amd64，Windows 上为 x64，Android 上为 arm64，macOS 上为 Apple 芯片。

## 安装

**Debian 和 Ubuntu。** `apt` 会自动安装该软件包依赖的 WebKit 和 GTK 库：

```bash
sudo apt install ./hermes-bot-<version>-linux-amd64.deb
hermes-bot
```

也可以对同一文件使用 `sudo dpkg -i`，如果缺少库，再运行 `sudo apt-get install -f`。

**RPM。** 在 Fedora 上：

```bash
sudo dnf install ./hermes-bot-<version>-linux-amd64.rpm
```

**AppImage。** 先赋予可执行权限，然后运行：

```bash
chmod +x hermes-bot-<version>-linux-amd64.AppImage
./hermes-bot-<version>-linux-amd64.AppImage
```

如果因缺少 FUSE 2（`libfuse.so.2`）而退出，请安装 `libfuse2`（Ubuntu 24.04 上为 `libfuse2t64`），或使用 `--appimage-extract-and-run` 启动。

**Windows。** 运行 `.exe` 安装程序，或安装 `.msi`。这些构建没有代码签名，因此 SmartScreen 可能会要求你确认保留该文件。

**Android。** 将 APK 复制到手机并打开。请允许你用来打开该文件的应用（“文件”或 Chrome）安装应用。需要 Android 8 或更高版本，arm64。发布的 APK 使用发布密钥签名。之后用同一密钥签名的版本可以直接覆盖安装。如果手机上仍是用旧密钥签名的构建，则需要先卸载一次。请保持 APK 发布时的打包状态：解压后重新压缩会导致 Android 拒绝安装。如何创建密钥见 [docs/RELEASING.md](docs/RELEASING.md)。

**macOS。** 打开磁盘映像，将 Hermes Bot 拖到“应用程序”。该映像未签名也未公证，因此 Gatekeeper 会阻止首次打开。在 macOS 15 或更高版本上，先尝试打开一次，然后在“系统设置 > 隐私与安全性”中选择“仍要打开”。在较旧的 macOS 上，右键点按该应用，选择“打开”，然后再次选择“打开”。

**更新。** 桌面应用会自动查找新版本，并在侧边栏中提示。通过 `.deb` 或 `.rpm` 安装的应用在更新时会要求输入管理员密码。0.16.1 及更早的版本无法自行更新：请手动安装一次当前版本。在 Android 上，同一张卡片会打开新 APK 的下载，然后由你打开该文件进行安装。0.18.8 及更早的版本不会查找更新。

## 快速上手

你需要一个接受密码登录并支持 `hermes-gateway-v1` 的 Hermes Agent 网关。本仓库只提供客户端。下文的浏览器预览连接的是本地模拟网关。

1. 安装适合你平台的应用，然后打开 Hermes Bot。
2. 输入网关地址。必须是 `http` 或 `https`，URL 中不能包含用户名或密码。
3. 输入网关的用户名和密码，然后点击“登录”。
4. 密码保存在系统钥匙串中（桌面端在 `dev.hermes.bot` 下，每个已保存的连接对应一个 `conn:<id>` 条目；手机上则使用 Android Keystore）。下次启动时会自动登录。
5. 选择一个 Bot。每个 Bot 都有一个连续的对话。如果该网关提供房间，它们会出现在侧边栏中。

同一界面上的 Hermes Cloud 用于仪表盘地址。安装版应用会打开系统浏览器，完成网关的原生 PKCE 登录，并将访问令牌和刷新令牌保存在同一个钥匙串条目中。浏览器预览无法完成这一步。

服务器字段初始为空。`https://hermes.example.com` 只是占位示例，应用不会打开它。请输入你自己的网关地址。设备上已保存的地址会保留。

如果只想试用界面，请使用[开发](#开发)中的浏览器预览，并选择**使用演示服务器**（`demo` / `demo`）。该按钮只属于浏览器预览。

## 配置

| 内容               | 所在位置                                                                                                                                                                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 网关地址和用户     | 登录界面，或“设置 > 账户与连接”。“保存并重新连接”会要求输入密码。                                                                                                                                                                                     |
| 密码               | 系统钥匙串，每个已保存的连接一个条目。`HERMES_BOT_SECRET_BACKEND=file` 会将其保存在私有文件中（Unix 上权限为 `0600`，Windows 上的访问控制列表仅允许你的用户和 SYSTEM）。没有钥匙串时会使用该文件，“设置 > 账户与连接”会标出以这种方式保存的每个连接。 |
| 已保存的连接       | “设置 > 账户与连接”。应用数据目录中的 `connections.json` 列出这些连接，不含任何机密信息。                                                                                                                                                             |
| 正在使用的网关     | 账户菜单，或“设置 > 模型与网关”，或 Ctrl+Shift+1 到 9。列表保存在主机上；应用只记录上次打开的是哪一个。                                                                                                                                               |
| 提供方密钥、主模型 | “设置 > 模型与网关”。保存在网关上，而不是设备上。                                                                                                                                                                                                     |
| 连接器、登录、MCP  | “编辑 Bot > 访问”，每个 Bot 各自设置。保存在网关上。账号、密码和令牌绝不会返回应用。                                                                                                                                                                  |
| Hermes Cloud 令牌  | 与密码使用同一个钥匙串条目。“设置”会显示仪表盘地址和“重新登录”。                                                                                                                                                                                      |
| 语言               | 使用设备语言列表中应用支持的第一种语言，否则使用英语。可在“设置”中更改。该选择保存在设备上。                                                                                                                                                          |
| 外观               | 跟随系统、浅色或深色。                                                                                                                                                                                                                                |
| 通知               | “设置”。当打开的是另一个 Bot 或窗口在后台时，针对审批、问题和失败的定时任务发出通知。                                                                                                                                                                 |
| 诊断日志           | “设置”，或 `HERMES_BOT_DEBUG=1`。该文件记录方法名和错误代码，“设置”会显示其路径。                                                                                                                                                                     |

## 故障排查

下表使用应用中显示的原文。

| 消息或现象                                              | 检查内容                                                                                                                           |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 用户名或密码错误。                                      | 网关账户。Hermes Bot 使用的就是该登录信息。                                                                                        |
| 无法连接到服务器。                                      | URL 是否正确，以及此设备能否打开它。Tailscale 主机只在其所属的 tailnet 中响应。                                                    |
| 请输入 http 或 https 地址，URL 中不要包含用户名或密码。 | 只填写协议和主机。用户名和密码有各自的字段。                                                                                       |
| 网关不接受此连接协议。                                  | 服务器必须选择 `hermes-gateway-v1`。                                                                                               |
| 会话已过期，请重新登录。                                | 退出登录后重新登录。票据只能使用一次。                                                                                             |
| 无法打开此设备上的凭据存储。                            | 在桌面端设置 `HERMES_BOT_SECRET_BACKEND=file`，然后重新登录。                                                                      |
| 尝试次数过多。请稍候再试。                              | 网关的速率限制。请等待片刻后重试。                                                                                                 |
| macOS 提示无法打开该应用。                              | 磁盘映像未签名。请按[安装](#安装)中的步骤打开。                                                                                    |
| AppImage 没有反应，或提到 `libfuse.so.2`。              | 先执行 `chmod +x`，再参阅[安装](#安装)中关于 FUSE 的说明。                                                                         |
| Android 拒绝更新。                                      | 新 APK 的签名密钥必须与已安装的应用相同，并且必须保持打包状态。证书变更后需要卸载一次。见 [docs/RELEASING.md](docs/RELEASING.md)。 |
| “<名称> 没有响应”，并显示“重试”和“返回 <主机>”。        | 另一个网关已关闭，或主机无法访问它。主机的登录仍然有效。                                                                           |
| 此网关已关闭连接器。                                    | 在网关上的 Hermes 中开启（`hermes connectors`），或在那里登录 Nous 账号。                                                          |
| 此网关未提供“密码与登录”或连接器。                      | 更新网关上的 Hermes。该标签页会显示提示，而不是错误。                                                                              |
| 请求失败，而提示文字不足以判断原因。                    | 开启“记录诊断日志”，然后在“设置”显示的路径查看 `debug.log`。                                                                       |

## 开发

**前置条件**

- Node.js 22
- Rust 1.100.1，在 `rust-toolchain.toml` 中固定版本（含 `rustfmt` 和 `clippy`）
- Linux 桌面库：`libwebkit2gtk-4.1-dev`、`libgtk-3-dev`、`librsvg2-dev`、`libayatana-appindicator3-dev`、`patchelf`、`libssl-dev`、`build-essential`、`curl`。构建 `.rpm` 还需要 `rpm` 软件包。
- Android：Android SDK（`platforms;android-37.0`、`build-tools;35.0.0`）、NDK `27.2.12479018`、Java 21，以及 Rust 目标 `aarch64-linux-android`

```bash
npm install
npm test
npm run dev:mock
npm run dev
```

模拟网关监听 `http://127.0.0.1:8787`。Vite 监听 `http://127.0.0.1:1420`，并代理 `/auth` 和 `/api`。打开该页面，然后选择**使用演示服务器**。

与 CI 一致的检查：

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
cargo fmt --check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

**构建**

| 平台    | 命令                                                | 产物                                 |
| ------- | --------------------------------------------------- | ------------------------------------ |
| Linux   | `./scripts/build-linux.sh`                          | `.deb`；FUSE 打包可用时还有 AppImage |
| Linux   | `npm run tauri -- build --bundles deb,appimage,rpm` | 同上；已安装 `rpm` 工具时还有 `.rpm` |
| Windows | `npm run tauri -- build --bundles nsis,msi`         | 安装程序 `.exe` 和 `.msi`            |
| macOS   | `npm run tauri -- build --bundles app,dmg`          | `.app` 和 `.dmg`                     |
| Android | `./scripts/build-android.sh`                        | `artifacts/` 下的 arm64 APK          |

在已装有 SDK 的机器上构建 Android：

```bash
export ANDROID_HOME="$HOME/android-sdk"
export NDK_HOME="$ANDROID_HOME/ndk/27.2.12479018"
./scripts/build-android.sh
```

该脚本构建 arm64 APK。原生库和 `resources.arsc` 保持不压缩，并按 16 KB 对齐。请保持 APK 的打包状态。生成的副本为 `artifacts/hermes-bot-<version>-debug.apk`。

本地构建和拉取请求使用 Android SDK 自动生成的调试密钥（`~/.android/debug.keystore`）签名。本仓库不存放任何 keystore，这些构建也不需要签名机密。

版本号更新、标签、CI 上传的文件，以及 Android 和更新程序的签名密钥，见 [docs/RELEASING.md](docs/RELEASING.md)。

## 架构

```mermaid
flowchart LR
  ui[React 界面]
  shell[Tauri 外壳]
  secrets["钥匙串或 Android Keystore<br/>每个连接一个条目"]
  subgraph host["Hermes 主机，当前连接"]
    gateway[自身网关]
    relay["主机中继 /api/relay"]
    other[主机的其他网关]
  end
  ui --> shell
  shell --- secrets
  shell -->|"密码登录（无 Origin）或 Cloud bearer"| gateway
  shell -->|一次性 WebSocket 票据| gateway
  shell -->|WebSocket hermes-gateway-v1| gateway
  shell -->|relay_ticket| relay
  relay --> other
```

React 界面负责渲染对话。外壳负责必须留在 webview 之外的内容：密码或 Cloud 令牌、Cookie 存储、套接字、文件字节和 HTML 预览。它保存登录信息、执行登录、签发票据并维持套接字。密码登录使用 Cookie 存储。Cloud 登录使用所粘贴仪表盘上的原生 PKCE 端点，然后用 `Authorization: Bearer` 获取票据。拿到票据之后，两者都使用 `hermes-gateway-v1`。帧以事件的形式返回。Bot 生成的 HTML 从独立的 `hermes-preview:` 源显示，因此其中的脚本在该源的规则下运行。

每个已保存的连接都是一台独立的主机，有自己的钥匙串条目；切换连接时，应用会重启并连接到那台主机。在同一个连接内，主机的其他网关通过其中继访问，使用一次性的 `relay_ticket`。连接器账号、已保存的登录、提供方密钥和 MCP 令牌都保存在网关上，由其 `connectors.*`、`vault.*` 和 REST 方法管理；应用只显示它们的状态，外壳也只允许界面调用一份固定列表中的 `/api/` 路由。

浏览器预览中没有外壳。Vite 将页面代理到 `mock/` 中的模拟网关，后者实现了与测试所用相同的登录、票据和 `hermes-gateway-v1` 数据格式。

## 项目结构

| 路径                | 内容                                          |
| ------------------- | --------------------------------------------- |
| `src/`              | React 界面、协议客户端和 i18n 文案            |
| `src/i18n/`         | 英语源文案和八种译文                          |
| `src-tauri/`        | Tauri 外壳、钥匙串、网关连接、HTML 预览源     |
| `mock/`             | 供测试和浏览器预览使用的本地网关              |
| `scripts/`          | Linux 和 Android 构建、截图驱动程序、发布打包 |
| `docs/readme/`      | 本 README 中的截图                            |
| `docs/screenshots/` | 更多界面截图                                  |
| `docs/RELEASING.md` | 版本标签如何成为 GitHub Release               |

## 语言

界面文案位于 `src/i18n/en.ts`，它是源文案，也是后备语言。每种译文在各自的文件中有相同的键：巴西葡萄牙语（`pt-BR.ts`）、西班牙语（`es.ts`）、法语（`fr.ts`）、德语（`de.ts`）、俄语（`ru.ts`）、日语（`ja.ts`）、简体中文（`zh-CN.ts`）和繁体中文（`zh-TW.ts`）。应用以设备语言列表中它支持的第一种语言启动，否则使用英语；所有语言都可以在“设置”中选择。本 README 另有[英语版](README.md)和[葡萄牙语版](README.pt-BR.md)。

## 参与贡献

见 [CONTRIBUTING.md](CONTRIBUTING.md)。行为准则见 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。请按照 [SECURITY.md](SECURITY.md) 中的说明报告安全问题。

## 许可证

[MIT](LICENSE)。Copyright (c) 2026 ID42 Studio.
