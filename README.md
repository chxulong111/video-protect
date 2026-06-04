# @hydrooj/video-protect

Hydro 视频防盗链插件 — AES-256-CTR 加密传输 + 自定义播放器，防嗅探防下载。

## 功能

- **AES-256-CTR 加密传输**：视频数据在服务端加密后传给浏览器，嗅探器无法获取可播放的视频流
- **自定义播放器**：无下载按钮，仅播放/暂停、进度条、全屏
- **OSS 代理**：真实 OSS URL 永不暴露，前端只看到临时 Token
- **零侵入**：基于 Hydro `richmedia` 模块扩展，不修改任何原有文件
- **无痕卸载**：`hydrooj addon remove` 即可完全移除
- **进度显示**：浏览器端实时显示加载进度百分比

## 架构

```
浏览器                          服务器                         OSS
  │                              │                              │
  │  XHR GET /video-proxy?t=xxx  │                              │
  │─────────────────────────────→│                              │
  │                              │  GetObject(key)              │
  │                              │─────────────────────────────→│
  │                              │  视频流                       │
  │                              │←─────────────────────────────│
  │              [AES-256-CTR 加密]                              │
  │                              │                              │
  │  加密数据流 (显示进度%)        │                              │
  │←─────────────────────────────│                              │
  │                              │                              │
  │  [Web Crypto API 解密]       │                              │
  │  [Blob URL → <video> 播放]   │                              │
```

## 安装

```bash
# 从本地目录安装
cp -r video-protect ~/.hydro/addons/video-protect
hydrooj addon add /root/.hydro/addons/video-protect

# 重启
hydrooj restart
```

### S3 SDK 依赖配置

插件需要 `@aws-sdk/client-s3`。推荐通过 NODE_PATH 复用 Hydro 的全局依赖：

```bash
# 设置 NODE_PATH 环境变量（永久生效）
echo 'NODE_PATH=/usr/local/share/.config/yarn/global/node_modules' >> ~/.hydro/env

# 重启 Hydro
hydrooj restart
```

如果 NODE_PATH 不可用，也可手动复制依赖：

```bash
mkdir -p ~/.hydro/addons/video-protect/node_modules/@aws-sdk
cp -r /usr/local/share/.config/yarn/global/node_modules/@aws-sdk/* \
  ~/.hydro/addons/video-protect/node_modules/@aws-sdk/
cp -r /usr/local/share/.config/yarn/global/node_modules/@aws-crypto \
  ~/.hydro/addons/video-protect/node_modules/
cp -r /usr/local/share/.config/yarn/global/node_modules/@smithy \
  ~/.hydro/addons/video-protect/node_modules/
```

## 配置

进入 Hydro 管理后台 → 系统设置 → 视频保护 (Video Protect)：

| 配置项 | 说明 | 默认值 |
|--------|------|--------|
| `enabled` | 启用视频保护 | ✅ true |
| `ossEndpoint` | OSS 端点，如 `https://oss-cn-hangzhou.aliyuncs.com` | 空 |
| `ossBucket` | OSS Bucket 名称 | 空 |
| `ossAccessKey` | RAM 用户 AccessKey（建议仅授 GetObject 权限） | 空 |
| `ossSecretKey` | RAM 用户 SecretKey | 空 |
| `ossRegion` | OSS 地域 | `oss-cn-hangzhou` |

> **两种工作模式**：OSS 三项凭证（endpoint + accessKey + secretKey）**全部填写**时自动启用 AES 加密代理模式；未填写时降级为纯前端保护（仅自定义播放器）。

## 使用

在 Markdown 编辑器中：

```markdown
@[video](https://your-bucket.oss-cn-hangzhou.aliyuncs.com/path/video.mp4)
```

渲染后自动应用加密保护。

## 卸载

```bash
hydrooj addon remove /root/.hydro/addons/video-protect
hydrooj restart
# 可选：删除插件目录
rm -rf ~/.hydro/addons/video-protect
```

## 技术细节

| 项目 | 说明 |
|------|------|
| 加密算法 | AES-256-CTR（流式加密，不改变文件大小） |
| 密钥长度 | 256 bits（32 字节） |
| IV 长度 | 128 bits（16 字节），每次随机生成 |
| Token 有效期 | 10 分钟 |
| 浏览器解密 | Web Crypto API (`crypto.subtle`) |
| 服务端流式 | Node.js `PassThrough` + `createCipheriv` |
| 客户端加载 | XMLHttpRequest + onprogress 进度显示 |
| MIME 支持 | video/mp4, video/webm, video/ogg, video/x-matroska |

## 常见问题

**Q: 夸克等浏览器的嗅探器能检测到视频吗？**
A: 不能。嗅探器看到的网络流量是 AES 加密数据（`application/octet-stream`），无法直接播放。

**Q: 视频会占用服务器磁盘空间吗？**
A: 不会。视频通过流式管道从 OSS 经服务器加密后传给浏览器，全程在内存中处理，不写入磁盘。

**Q: Hydro 升级后插件还能用吗？**
A: 插件使用标准 API（richmedia 模块、Route、SystemSetting），与 onlyoffice 等官方插件相同的扩展方式。主版本升级时可能需要小幅调整。

**Q: 如何部署到其他服务器？**
A: 复制插件目录到 `~/.hydro/addons/`，确保 S3 SDK 可用（NODE_PATH 或手动复制依赖），在管理后台配置 OSS 凭证，重启即可。

**Q: 加密会增加多少延迟？**
A: AES-256-CTR 是流式加密，加密/解密速度极快（通常 >100MB/s），实际延迟主要取决于 OSS 下载速度和用户网络带宽。
