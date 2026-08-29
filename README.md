# 影取 · X Video Downloader

粘贴 [X](https://x.com) / Twitter 公开帖子链接，解析视频清晰度并下载到本地。

## 功能

- 支持 `x.com`、`twitter.com` 帖子链接，也可只贴数字 ID
- 自动列出 MP4 清晰度（1080p / 720p / 360p 等）和文件大小
- 页内预览，选清晰度后下载
- 最近解析记录保存在浏览器本地

仅可获取**公开**帖子中的视频与 GIF。请尊重创作者版权，下载内容仅供个人保存。

## 本地运行

```bash
npm install
npm run dev
```

然后打开终端提示的本地地址。生产构建：

```bash
npm run build
npm run preview
```

## 技术栈

React 19 · TanStack Start · Tailwind CSS v4
