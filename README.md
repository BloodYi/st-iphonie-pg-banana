# ST-iPhonie · PG Banana 补丁

为 [ST-iPhonie](https://github.com/hey8v0/ST-iPhonie) 增加 **PG Banana 独立生图连接**。手动画图、正文配图和角色参考图使用同一套 Gemini 原生接口。NovelAI、普通 GPT 生图和 ComfyUI 的原有请求不变。

**这是本地补丁，不是能直接粘贴到酒馆「安装扩展」的地址。** 本仓库不含原版插件、用户网关地址或 API 密钥。安装器只处理你指定的原版插件目录，不需要联网、管理员权限、npm install 或额外依赖。

## 先安装原版，再应用补丁

1. 准备已安装的 ST-iPhonie **1.1.20**。本次适配的上游提交是 [f3d09055](https://github.com/hey8v0/ST-iPhonie/tree/f3d09055ddb429fc6f93a7e4f0dca3fb97188efb)。其他版本或改过目标文件的副本会被拒绝，避免覆盖本地修改。
2. 在运行酒馆的电脑或 VPS 上下载本仓库 ZIP 并解压，或用 Git 克隆。进入补丁目录，使用 Node.js **18 或更高版本**。将下方路径换成**包含原版 manifest.json 的文件夹**。建议先关闭正在使用的酒馆页面。
3. 先检查再安装：

```sh
node install.mjs --check "/path/to/ST-iPhonie"
node install.mjs "/path/to/ST-iPhonie"
```

Windows PowerShell 示例（以实际安装位置为准）：

```powershell
node .\install.mjs --check "D:\SillyTavern\public\scripts\extensions\third-party\ST-iPhonie"
node .\install.mjs "D:\SillyTavern\public\scripts\extensions\third-party\ST-iPhonie"
```

酒馆按账号安装的扩展也可能在 `data/<账号>/extensions/ST-iPhonie`。安装后强制刷新页面（Windows：Ctrl + F5）。重复执行同一版安装命令不会重复打补丁。

## 在手机界面配置

1. 打开小手机 **引擎 → 图像 → GPT 生图 → PG Banana · 独立连接**。首次点击创建新连接，不复制旧 GPT 地址或密钥；以后点击切回已有的 PG 连接。
2. 先填 **PG 接口地址**，例如 `https://pg.example.com`，点空白处保存。原插件显示的 `/v1` 后缀正常。支持固定路径前缀、`/v1`、`/v1beta`，不要带问号、凭据或具体 API 路径。
3. 填有图片模型权限的 **PG 密钥**，点空白处保存。只允许文字模型的旧 Luker 密钥不能用来生图，请改用已授权图片模型的 API Key，勿把令牌贴到聊天或仓库。
4. 点 **读取** 查看当前密钥可用的图片模型。默认 `pg:gemini-nano-banana-2.1`，也可选择有权限的 `gemini-nano-banana-3` 等 ID。这里的 `pg:` 是插件内部路由标记，不会发给网关。读取发起一次 GET，不调用生图。
5. 点 **改用它画 → 打开绘图**，先用一张简单图片测试。正文配图仍遵循原版设置，按需开启自动配图。PG 与 GPT **共用「每张先问」**，关闭可能自动产生费用。画幅为 1:1、2:3 或 3:2，实际分辨率由模型决定。

## 故障排查与隐私

- **401 / 403 或列表没有图片模型**：确认是该 PG 站点的 API Key，且允许调用目标模型。不要在浏览器填后台管理口令。更换网关前，请先在右上角「⋯」清除这组密钥。
- **404 / 跨域失败**：地址填站点根地址，不要填聊天接口或完整模型路径。浏览器直连，需要 PG 允许酒馆页面的来源、Authorization 和 Content-Type。公网使用 HTTPS；只有本机回环地址可用 HTTP。不要关闭浏览器安全设置。
- **数据流向**：请求只发送到所填 PG。凭据由原插件分连接管理，受原版浏览器存储、同步与诊断设置影响。绘图会发送画面描述和所选参考图，不向第三方图片 URL 发起二次下载。确认当前网关可信后再填密钥。
- **计费**：每张图一次 POST，超时、拒绝、参考图失败不会自动切到另一接口或补发。超时并不意味着服务端没计费，请先检查记录。一次选择多张仍会按张调用。
- **接口**：`GET /v1/models` 和 `POST /v1beta/models/<ID>:generateContent`，使用 Bearer。支持 Gemini 的 inlineData / inline_data，返回 PNG、JPEG 或 WebP。上限为 14 张参考图，个别模型限制更低。

## 卸载和更新

先在引擎里切回其他连接；如果不再使用 PG，删除其连接或清除密钥。执行：

```sh
node install.mjs --uninstall "/path/to/ST-iPhonie"
```

安装器校验三个原文件的 SHA-256，使用同路径的 `.pg-banana.bak` 保存备份，新增 `core/pg-banana.js`、`ui/pg-panel.js`，并在 `core/image-engines.js`、`ui/engines.js`、`ui/draw.js` 注册入口。卸载时验证内容再恢复，不覆盖安装后的手工改动，不清理浏览器数据。更新原版或补丁前请先用**原先安装时同一版本**的安装器卸载，再确认新版兼容性。

## 离线回归

```sh
node --test pg-banana.test.mjs
```

测试使用模拟响应，不访问真实网关，不需要密钥。
