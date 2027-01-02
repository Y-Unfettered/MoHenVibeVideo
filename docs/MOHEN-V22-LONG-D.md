# 用墨痕导演流程做一条静音也看得懂的科普片

先看 [30 秒审片视频](../mohen-demos/director/proof/review.mp4)，再看 [成片解码帧](../mohen-demos/director/proof/decoded.jpg)。试着回答三个问题。车向哪边开？树和山谁移得更快？车只走了一段路，为什么窗上的两个点移动距离不同？

## 给 Agent 的起手指令

> 先读 skills/hyperframes/SKILL.md，再读 mohen-demos/director/skills/mohen-director/SKILL.md。请把我的稿子拆成能通过静音画面验证的动作。先给一句观众结论、三个候选拍法和入选理由。沿用已有 STORYBOARD.md，按导演 Schema 交付 director.json。逐镜写出首帧、变化、结果和下镜接住什么。只使用获准素材。制作后给我原生检查结果、切点图和人工审片记录。无权访问的文件、没有执行的命令请明确标出。

可在能读仓库的 Agent 对话中直接使用。只能接收附件时，一起提供 [导演 Skill](../mohen-demos/director/skills/mohen-director/SKILL.md)、[七类资产约定](../mohen-demos/director/skills/mohen-director/assets.md)、[Schema](../mohen-demos/director/skills/mohen-director/director.schema.json) 和 [实例](../mohen-demos/director/parallax/director.json)。没有执行工具的 Agent 可完成策划，渲染须由具备本地 CLI 的环境完成。

## 改一个镜头

复制整个 [parallax 工程](../mohen-demos/director/parallax)，保留 assets 和 compositions 的相对位置。用 HyperFrames 打开副本。要改片名，在 index.html 的 title 变量和 compositions/return.html 的同名文本默认值同步修改。要改主树，编辑 assets/grove.svg 中位于 (1300,620) 的 pine 实例。替换外形时保留树尖锚点，免得标记悬空。

根时间线依次挂载 window、measure、rays、return。静态 SVG 是子合成内的图层。若 CLI 把未标时长的内层图片列为默认 3 秒，以场景挂载区间和局部动画时间为准。不要用它重新计算片长。更改近远比例时，还需同步调整位移尺、投影交点和分镜验收条件，计算见 [SPEC.md](../mohen-demos/director/parallax/SPEC.md)。

## 能力与分工

| 范围 | 可用内容 | 使用边界 |
| --- | --- | --- |
| 原有 | 官方分镜、子合成、GSAP 逐帧定位、目录搜索、素材库采用、CLI 检查与导出 | 继续使用官方 STORYBOARD.md 和原生工程格式。静音样例仅用自绘 SVG 与仓库已有运行库。 |
| 本次 | 文案拆解、七类资产约定、镜头 JSON、分镜一致性校验、可选静态原生源文件对应检查、样片和观察记录 | 手动或显式上下文调用。新 JSON 只描述导演意图，不驱动播放器，也不回写 Studio。 |
| 后续产品接线 | 把 Skill 放进各 Agent 的默认上下文，显示分镜与资产选择，改片后提示重新核对关联镜头 | 尚未接入。应由对应负责人处理权限、版本冲突、重新验证和存储。 |
| 验收配合 | 自动检查报告定位时间和元素，人工判断焦点、因果、比例和切点是否误导 | 将问题按镜号、时刻、看到的现象、预期动作、证据路径交付。没有增加检测服务或改动自动质检后端。 |

## 本地复验

在仓库根目录运行。示例使用已构建的 CLI，在新工作区先按仓库约定运行 bun install 和 bun run build。分镜检查单独需要 Python 3.10+ 与 jsonschema 4.18+，不影响视频播放。

```sh
cd mohen-demos/director
python validate.py
python -m unittest -v test_director
cd parallax
node ../../../packages/cli/dist/cli.js lint
node ../../../packages/cli/dist/cli.js check --json
node ../../../packages/cli/dist/cli.js snapshot --review
node ../../../packages/cli/dist/cli.js preview --background --no-open
node ../../../packages/cli/dist/cli.js render --quality delivery --workers 2 --no-browser-gpu -o ../parallax-1080p.mp4
ffprobe -v error -show_streams ../parallax-1080p.mp4
```

validate.py 可另接分镜 JSON 路径。当前版本适用于顺序、不重叠的单主镜头轨，转场写在镜头内部。素材键指向本地相对路径，文件名宜用中文、字母、数字、下划线和连字符。镜头时间为秒。跨镜连续性、素材存在性由脚本补查；提供工程目录时并核对根片长/帧率、子合成 HTML 挂载时码和静态 focus/motion 元素 ID。仅给分镜数据时不声称已检查实际源文件；动态生成的元素需另用真实运行时检查，静态校验不替代 native lint/check，更不能保证美学通过。详见 [静音验收与限制](../mohen-demos/director/parallax/REVIEW.md)。
