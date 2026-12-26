# 系统架构

中文版 | [English](ARCHITECTURE.md)

**Citydle** = 一个纯静态 Web 应用 + 一条离线数据管线。没有服务端代码、没有数据库、没有 API 路由——旧版架构文档(SQLite、6 个 API、Leaflet、限流反作弊)描述的是已删除的旧玩法,已作废。

---

## 1. 总览

```
┌────────────────── 构建期 / 离线 ──────────────────────────┐
│  fetch-cities.mjs      Overpass/OSM → public/cities/*.json│
│  validate-cities.mjs   机器校验门(段连续性、边界)        │
│  compute-morphology.mjs 网格度 + 水系分类                 │
│  make-prototype.mjs    独立可玩 demo                      │
└───────────────────────────────────────────────────────────┘
                              │  提交进 git
                              ▼
┌────────────────────── 运行期(CDN)─────────────────────────┐
│  Next.js 全静态应用                                        │
│   /              → Game.tsx(客户端组件)                  │
│   /cities/*.json → 静态城市数据(按天懒加载)              │
│  localStorage    → 当日成绩(防重玩)、统计、streak        │
└───────────────────────────────────────────────────────────┘
```

| 决策 | 理由 |
|------|------|
| 全静态、零后端 | 每日选题在客户端确定性计算;MVP 没有需要服务端持久化的东西 |
| 城市数据放 `public/cities/` | 每局加载一座城市的 JSON，压缩前平均约 250 KB |
| Canvas 渲染、不用地图库 | 游戏展示的是精选几何,不是可交互地图;Leaflet 已移除 |
| 只用 localStorage | streak/统计是个人数据;MVP 无账号 |

## 2. 数据管线(仓库根目录 `*.mjs`)

`fetch-cities.mjs` —— 从 Overpass(4 镜像竞速 + 退避重试)拉取每城路网、水系、海岸线。关键不变量:

- **每根线都是真实的路**:每条 OSM way 保存为独立段,同名街道绝不首尾拼接(拼接会画出现实不存在的直线)。
- **保留道路等级**:highway → tier 1(干道)/ 2(次干)/ 3(毛细),线索按层渲染。
- **几何有界**:按 bbox 外扩 10% 裁切,出入框处取真实线段与边界的交点。
- **刷新保护**。镜像响应必须包含有效路网且没有错误提示。抓取失败的城市保留原文件，写入成功后从磁盘上的全部城市重建 `index.json`。

`validate-cities.mjs` —— 每次拉取后必跑的校验门:段连续性(间距阈值抓假连线)、边界、tier 合法性、计数、索引完整性。有错 exit 1。

`compute-morphology.mjs` —— 每城街道方向秩序度 φ(Boeing 2019;`src/lib/citydle/orientation.mjs`,按长度加权、箱中心对齐正方向;与 OSMnx 同 bbox 对照误差 ≤ 0.035)→ `grid` 网格度 0–1,加水系分类(coast/river/inland)→ `public/cities/morphology.json`,驱动干扰项相似度。

multipolygon relation 形式的水体(如悉尼港)通过 bbox 过滤的成员 way 拉取,按 way id 去重。

## 3. 游戏运行时(`src/`)

```
src/lib/citydle/
├── types.ts      城市数据 / 索引 / 形态类型
├── daily.ts      UTC 期数;种子 PRNG(mulberry32);
│                 答案 = 按轮洗牌(一轮城市库内不重题);
│                 候选 = 3 个形态最近 + 2 个种子随机
├── clues.ts      6 层真实线索;干道 <30km 时从低层级补足(只选取,不编造)
├── render.ts     Canvas 渲染;按精选 bbox 取景;羊皮纸+暖金
├── storage.ts    localStorage:当日成绩、统计、streak、语言
├── i18n.ts       约 20 条界面文案,中英(国家名来自 index.json)
├── continents.mjs  国家 → 大洲,线索 6 用(原型和盲测页共用)
├── orientation.mjs 街道方向秩序度 φ(compute-morphology.mjs 用)
└── playtest.mjs  盲测分组、成绩码、结果汇总

src/components/citydle/
├── Game.tsx         单屏游戏:拉索引+形态+城市数据,
│                    6 选 1 淘汰、方块分享、彩带、倒计时、首访引导;
│                    全设备流体自适应(竖屏单栏 / 横屏≥640px 双栏,clamp 缩放)
└── Game.module.css  沧桑制图师美学
```

**确定性**:所有随机都以期数为种子——全球玩家同一天看到同一答案、同一组候选、同一顺序。纪元:`daily.ts` 的 `EPOCH_UTC`。

**规则**:6 层线索(骨架 → +水系 → +次干 → +全路网 → +街名 → +所在大洲,映射在 `continents.mjs`)。选错会淘汰该候选**并**消耗一条线索;第 L 层猜中 = L/6;错 5 次或线索耗尽 = 失败(X/6)。

**防重玩**:当日成绩存 localStorage,刷新直接显示结算页。每日答完可进**练习模式**无限随机刷题(排除当日答案防剧透,不动每日成绩与 streak)。(服务端判题/真反作弊明确不在 MVP 范围——答案客户端可推导,和早期 Wordle 一样。)

## 4. 测试与 CI

- `src/lib/citydle/__tests__/` 中的 Vitest 测试覆盖期数计算、确定性选题、候选公平性、线索分层、方向秩序度 φ、盲测分组和成绩码、本地成绩恢复以及模拟的 Overpass 响应。
- CI 使用仓库中的城市库，依次执行 `npm run lint`、`node validate-cities.mjs`、`npm test` 和 `npm run build`。
- 视觉抽查:`node inspect-cities.mjs` 渲染全城市总览;`node make-prototype.mjs` 生成独立 demo。
- 使用近期的 Node.js 22.x 版本运行 `render-clues.mjs` 和 `playtest/make-playtest.mjs`。两者复用游戏渲染器，分别输出各城的 6 层线索图和盲测页。

## 5. 部署

使用 Vercel 的 Next.js 预设，或通过 `npm start` 启动默认生产构建。仅支持静态文件的主机需要另行配置静态导出。游戏无需环境变量或数据库。
