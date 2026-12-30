// Public CDN assets for the Desktop app showcase card and Catalog upsell (no binaries in repo).
const CARD_ASSET_BASE = "https://static.heygen.ai/hyperframes-oss/studio/desktop-card/v1";
const MOMENT_M1949_BASE = "https://static.heygen.ai/hyperframes-oss/desktop/moments/v6/M1949";

export const CARD_MEDIA = {
  editorFrame: `${CARD_ASSET_BASE}/editor-frame.jpg`,
  kimiRefVideo: `${CARD_ASSET_BASE}/kimi-ref.mp4`,
  kimiRefPoster: `${CARD_ASSET_BASE}/kimi-ref.jpg`,
  kimiResVideo: `${CARD_ASSET_BASE}/kimi-res.mp4`,
  arollRefVideo: `${CARD_ASSET_BASE}/aroll-ref.mp4`,
  arollRefPoster: `${CARD_ASSET_BASE}/aroll-ref.jpg`,
  arollResVideo: `${CARD_ASSET_BASE}/aroll-res.mp4`,
  arollResPoster: `${CARD_ASSET_BASE}/aroll-res.jpg`,
  momentM1949Video: `${MOMENT_M1949_BASE}/clip.mp4`,
  momentM1949Poster: `${MOMENT_M1949_BASE}/still.jpg`,
  syncRetroMac: `${CARD_ASSET_BASE}/sync-retro-mac.jpg`,
  syncCode2Video: `${CARD_ASSET_BASE}/sync-code2video.jpg`,
  syncStreamClips: `${CARD_ASSET_BASE}/sync-stream-clips.jpg`,
  projects: [
    {
      src: `${CARD_ASSET_BASE}/proj-0.webp`,
      title: "提升你的创作技能",
      meta: "创建于 11月3日 · 2小时前编辑",
    },
    {
      src: `${CARD_ASSET_BASE}/proj-1.webp`,
      title: "Fenario Launch Video",
      meta: "创建于 10月27日 · 20小时前编辑",
    },
    {
      src: `${CARD_ASSET_BASE}/proj-2.webp`,
      title: "HeyGen Website Launch Video",
      meta: "创建于 11月2日 · 2天前编辑",
    },
    {
      src: `${CARD_ASSET_BASE}/proj-3.webp`,
      title: "hf-studio-top5",
      meta: "创建于 10月30日 · 4天前编辑",
    },
    {
      src: `${CARD_ASSET_BASE}/proj-4.webp`,
      title: "computer-use-launch",
      meta: "创建于 10月30日 · 5天前编辑",
    },
    {
      src: `${CARD_ASSET_BASE}/proj-5.webp`,
      title: "未命名 17",
      meta: "创建于 10月30日 · 5天前编辑",
    },
  ],
  synced: [
    {
      src: `${CARD_ASSET_BASE}/sync-stream-clips.jpg`,
      title: "stream-clips-launch",
      meta: "已从预览同步",
    },
    {
      src: `${CARD_ASSET_BASE}/sync-code2video.jpg`,
      title: "code2video-arena-teaser",
      meta: "已从预览同步",
    },
    {
      src: `${CARD_ASSET_BASE}/sync-retro-mac.jpg`,
      title: "retro-mac-breakdown",
      meta: "已从预览同步",
    },
  ],
  library: [
    { src: `${CARD_ASSET_BASE}/tile-elevenlabs.webp`, title: "ElevenLabs", meta: "2400万次观看" },
    { src: `${CARD_ASSET_BASE}/tile-anvisha.webp`, title: "Anvisha", meta: "45万次观看" },
    { src: `${CARD_ASSET_BASE}/tile-relume.webp`, title: "Relume", meta: "75.7万次观看" },
    { src: `${CARD_ASSET_BASE}/tile-claudedevs.webp`, title: "ClaudeDevs", meta: "62.2万次观看" },
    {
      src: `${CARD_ASSET_BASE}/kimi-ref.jpg`,
      video: `${CARD_ASSET_BASE}/kimi-ref.mp4`,
      title: "Kimi K3 预告",
      meta: "@Kimi_Moonshot",
    },
    { src: `${CARD_ASSET_BASE}/tile-mirage.webp`, title: "Mirage", meta: "13.4万次观看" },
  ],
} as const;
