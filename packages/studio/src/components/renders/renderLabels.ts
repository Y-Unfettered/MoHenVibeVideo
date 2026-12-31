export type RenderLocale = "en" | "zh";

export interface RenderLabels {
  format: string;
  resolution: string;
  frameRate: string;
  quality: string;
  auto: string;
  notShape: (dims: string) => string;
  aboutFormats: string;
  qualityDraft: string;
  qualityStandard: string;
  qualityHigh: string;
  gpu: string;
  gifLoop: string;
  export: string;
  rendering: string;
  exportTitleMissingFfmpeg: string;
  lastRender: (eta: string) => string;
  dismissError: string;
  retry: string;
  noRenders: string;
  renderCount: (n: number) => string;
  hideFinished: string;
  hideFinishedTip: string;
  cancel: string;
  deleteConfirm: string;
  keep: string;
  download: string;
  downloadWhenDone: string;
  deleteFile: string;
  openInTab: (name: string) => string;
  downloadName: (name: string) => string;
  deleteName: (name: string) => string;
  cancelled: string;
  progress: (pct: number) => string;
  justNow: string;
  minutesAgo: (n: number) => string;
  hoursAgo: (n: number) => string;
  ffmpegNotFound: string;
  ffmpegRequired: string;
  copy: string;
  copied: string;
  checking: string;
  recheck: string;
  otherInstall: string;
  stillNotFound: string;
  formatDesc: Record<"mp4" | "webm" | "mov" | "gif", string>;
}

const EN: RenderLabels = {
  format: "Format",
  resolution: "Resolution",
  frameRate: "Frame rate",
  quality: "Quality",
  auto: "Auto",
  notShape: (dims) => `(not the shape of ${dims})`,
  aboutFormats: "About video formats",
  qualityDraft: "Draft",
  qualityStandard: "Standard",
  qualityHigh: "High Quality",
  gpu: "Use GPU encoding",
  gifLoop: "GIF loop count (0 = forever, max 65535)",
  export: "Export",
  rendering: "Rendering…",
  exportTitleMissingFfmpeg: "Install FFmpeg to export. See the note above.",
  lastRender: (eta) => `Last render took ${eta}`,
  dismissError: "Dismiss error",
  retry: "Retry",
  noRenders: "No renders yet",
  renderCount: (n) => `${n} render${n === 1 ? "" : "s"}`,
  hideFinished: "Hide finished",
  hideFinishedTip: "Hide finished renders from this list (files stay on disk)",
  cancel: "Cancel",
  deleteConfirm: "Delete?",
  keep: "Keep",
  download: "Download",
  downloadWhenDone: "Available when the render finishes",
  deleteFile: "Delete render file",
  openInTab: (name) => `Open ${name} in a new tab`,
  downloadName: (name) => `Download ${name}`,
  deleteName: (name) => `Delete ${name}`,
  cancelled: "Cancelled",
  progress: (pct) => `Render progress: ${pct}%`,
  justNow: "just now",
  minutesAgo: (n) => `${n}m ago`,
  hoursAgo: (n) => `${n}h ago`,
  ffmpegNotFound: "FFmpeg not found",
  ffmpegRequired: "FFmpeg is required to encode video.",
  copy: "Copy",
  copied: "Copied",
  checking: "Checking…",
  recheck: "Recheck",
  otherInstall: "Other install options",
  stillNotFound: "Still not found",
  formatDesc: {
    gif: "Animated image for docs and chat. No audio; up to 30 fps.",
    mp4: "Best for general use. Smallest file, universal playback.",
    mov: "Transparent video. Works in Final Cut Pro, DaVinci Resolve, and most video editors. Large files.",
    webm: "Transparent video for web. Smaller than MOV but limited editor support.",
  },
};

const ZH: RenderLabels = {
  format: "格式",
  resolution: "分辨率",
  frameRate: "帧率",
  quality: "质量",
  auto: "自动",
  notShape: (dims) => `（与 ${dims} 画幅不一致）`,
  aboutFormats: "关于视频格式",
  qualityDraft: "草稿",
  qualityStandard: "标准",
  qualityHigh: "高质量",
  gpu: "使用 GPU 编码",
  gifLoop: "GIF 循环次数（0 = 无限循环，最大 65535）",
  export: "导出",
  rendering: "渲染中…",
  exportTitleMissingFfmpeg: "请先安装 FFmpeg 再导出，见上方说明。",
  lastRender: (eta) => `上次渲染用时 ${eta}`,
  dismissError: "关闭错误提示",
  retry: "重试",
  noRenders: "暂无渲染记录",
  renderCount: (n) => `共 ${n} 个渲染任务`,
  hideFinished: "隐藏已完成",
  hideFinishedTip: "从列表隐藏已完成的渲染（文件仍保留在磁盘）",
  cancel: "取消",
  deleteConfirm: "确认删除？",
  keep: "保留",
  download: "下载",
  downloadWhenDone: "渲染完成后可下载",
  deleteFile: "删除渲染文件",
  openInTab: (name) => `在新标签页打开 ${name}`,
  downloadName: (name) => `下载 ${name}`,
  deleteName: (name) => `删除 ${name}`,
  cancelled: "已取消",
  progress: (pct) => `渲染进度：${pct}%`,
  justNow: "刚刚",
  minutesAgo: (n) => `${n} 分钟前`,
  hoursAgo: (n) => `${n} 小时前`,
  ffmpegNotFound: "未找到 FFmpeg",
  ffmpegRequired: "编码视频需要 FFmpeg。",
  copy: "复制",
  copied: "已复制",
  checking: "检查中…",
  recheck: "重新检查",
  otherInstall: "其他安装方式",
  stillNotFound: "仍未找到",
  formatDesc: {
    gif: "适合文档与聊天的动图。无音频，最高 30 帧/秒。",
    mp4: "通用首选。文件最小，播放兼容性最好。",
    mov: "透明视频。适用于 Final Cut Pro、DaVinci Resolve 等剪辑软件，文件较大。",
    webm: "网页用透明视频。比 MOV 小，但编辑器支持有限。",
  },
};

export function renderLabels(locale: RenderLocale = "en"): RenderLabels {
  return locale === "zh" ? ZH : EN;
}
