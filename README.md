# IDEA 源码跳转 · Open source lines in IntelliJ IDEA

在 DeepSeek Harness（DSH）聊天里右键带行号的可点击文件引用，选择 **在 IntelliJ IDEA 中打开 · L行号**（菜单项前是 IntelliJ IDEA 自己的图标）。普通左键仍打开 DSH 预览；纯文本路径不会自动变成链接。

## 安装与使用

1. 在 Windows 上打开 DSH 的 **插件 → 添加插件**，输入 `git+https://github.com/lijian-fighting/dsh-idea-line.git#v1.0.4`，也可以下载对应版本后选择本地目录。已安装旧版 `@local/dsh-idea-line` 的用户，先停用旧版，再启用正式版，避免重复注册。安装插件不等于添加 DSH 工作区。当前声明的 DSH 兼容版本为 `>=0.2.2-rc.5 <0.3.0-0 || >=0.3.0-rc.2 <0.4.0-0`（0.2.2-rc.5 与 0.3.0-rc.2 均已验证）。
2. 确认 `idea64.exe` 在 DSH 进程的 `PATH` 中。调整 `PATH` 后，完全退出并重开 DSH。
3. 在聊天里右键一个带起始行号的文件引用，选择 **在 IntelliJ IDEA 中打开**。例如，引用 `C:\code\app\src\Main.java` 的第 73 行时，菜单会显示 `L73`。

## 路径与隐私

- 仅支持 DSH 与 IntelliJ IDEA 同机运行的 Windows 环境。现有的本机盘符绝对路径无需注册为工作区；相对路径必须解析到当前会话目录内。UNC 路径及设备路径不受支持。
- 插件仅在点击菜单时通过 DSH 本机接口传递会话 ID、路径和行号，再启动 IDEA 启动器。不读取或上传源码内容、不修改源码、不向 Agent 注册工具。
- 「已向 IntelliJ IDEA 发送跳转请求」表示启动器已启动，不代表已确认 IDEA 的实际光标位置。排查时可运行 `idea64.exe --line 73 "C:\path\to\source.js"`，再查看 IDEA 的光标行号。

## English

Right-click a clickable source reference with a line number in a DSH chat and choose **Open in IntelliJ IDEA · L<number>**. A normal click still opens the DSH preview. Plain-text paths do not gain a context-menu action.

Install the checkout using **Plugins → Add plugin** in DSH. Run DSH and IntelliJ IDEA on the same Windows machine and add `idea64.exe` to the DSH process's `PATH`. An existing absolute drive-letter path does not require workspace registration. Relative paths must resolve inside the current session directory; UNC and device paths are unsupported.

The action sends the session ID, file path, and line to a local DSH endpoint only when clicked. It does not read or upload source contents, modify files, or register agent tools. A success notification confirms the launcher started, not the editor's final caret position.

## 本地验证 / Local checks

```powershell
node --test --test-isolation=none plugin.test.js
npm pack --dry-run
```
