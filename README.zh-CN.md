<p align="center"><img src="docs/images/banner.jpg" alt="Cartographer" width="100%"></p>

<p align="center">由单个种子生成完整的虚构世界：经板块造山、侵蚀、气候与水系推演形成的大陆，<br>以及大陆上各城镇的街区级平面图。</p>

<p align="center"><b><a href="https://jannchie.github.io/cartographer/">在线演示</a></b></p>

<p align="center"><a href="README.md">English</a> · <b>中文</b> · <a href="README.ja.md">日本語</a></p>

<p align="center">
  <a href="https://harl.jannchie.com/u/jannchie?project=cartographer"><img src="https://harl.jannchie.com/badge/jannchie/tokens.svg?project=cartographer&amp;range=all&amp;lang=zh-CN" alt="Harness Tokens" /></a>
  <a href="https://harl.jannchie.com/u/jannchie?project=cartographer"><img src="https://harl.jannchie.com/badge/jannchie/cost.svg?project=cartographer&amp;range=all&amp;lang=zh-CN" alt="Harness 费用" /></a>
  <a href="https://harl.jannchie.com/u/jannchie?project=cartographer"><img src="https://harl.jannchie.com/badge/jannchie/hours.svg?project=cartographer&amp;range=all&amp;lang=zh-CN" alt="Harness 时长" /></a>
</p>

Cartographer 依次模拟板块碰撞、流水侵蚀、季风降水与河网汇流，生成成因可解释的大陆地形，并以纸质地图或 3D 沙盘呈现。选择世界地图上的任一城镇即可生成其街区平面图：街巷依地形布设，城墙、宫殿、寺社、市集、港口与农田按所属文明的形制配置。

适用于小说、桌面角色扮演游戏与游戏设定的地图制作。相同种子始终生成相同的世界；城镇规模可连续调节，扩张过程中既有建筑保持不变。地图可导出为 PNG 与 SVG，全部参数保存在 URL 中，共享链接即可复现同一张地图。

```bash
pnpm install
pnpm dev        # 打开 http://localhost:5190
```

## 世界

<p align="center"><img src="docs/images/zh/world-3d.webp" alt="3D 沙盘：云层、晕渲与地名" width="100%"></p>

地形按以下流程逐级生成：

- **板块与造山**：扭曲 Voronoi 模拟板块。汇聚边界隆起山脉和岛弧，离散边界拉出裂谷和洋中脊；海底有陆架、海沟和热点火山岛链。
- **侵蚀**：在粗网格上以流水功率定律迭代求解构造抬升与河流下切，形成树枝状谷地；再于全分辨率下叠加雨滴侵蚀与热力风化。
- **气候与水系**：气温由纬度、海拔与大陆度决定；水汽随风带输送，迎风坡降水充沛，背风坡形成雨影区。流向由 Priority-Flood 算法求得，并依水量平衡生成外流湖、内流湖与盐沼。
- **群系与命名**：依据 Whittaker 气温-降水图划分生物群系。每个世界生成一种独立的虚构语言，用于命名大陆、海洋、山脉、湖泊与城市，并提供中、英、日三种写法。
- **伯爵领、文化与国家**：放置城镇后，陆地按地形划分为约 3000 km² 的伯爵领（粒度参照《十字军之王》），各领自治所按地形代价扩张，领界顺着山脊与河流。文化在伯爵领的邻接图上扩张，被山脉与海洋隔开，每种文化有自己的命名风格与城镇形制。国家由整块伯爵领拼成，跨文化扩张的代价更高。每种文化有自己的制度，决定国家的多寡与大小，以及国内的中层政区：分封制（伯爵领、公爵领）国家多而大小悬殊，公爵领围绕大城；郡县制（县、州）由一个大一统王朝占据核心，州的大小均衡，界线顺着山脊与大河；令制（郡、令制国）的国以山脊为界，大致一片盆地或平原一国。纸图可按国家或文化给陆地着色，并画出基本单位、中层政区与国家三级界线。

新建世界时选择来源：随机生成（附地形风格）、空白草图、地球海陆、真实地球或中国区域图。侧栏按生成阶段分为地形、自然与人文三页。新世界只生成自然地理；地形与气候确定后，在人文页添加城镇、政区与交通，人文页同时以纸图显示政区。地形页提供草图规划（圈出大陆、画出山脉走向）与地形笔刷，自然页提供气温与降水笔刷、大洲划分与地理区域编辑，编辑完成后重新推演气候与水系。保存到世界库时存储整个世界的数据；定稿地形为单独操作，定稿后地形与种子无关。

3D 沙盘支持实时阴影、体积云、水面反射、昼夜循环、自动巡览运镜与胶片调色。

全息沙盘以投影台上的发光线框呈现同一世界：地形抬升为带亮边的地块，海岸为双线，主要城市与高峰以引线和高程尺寸线标注，四周附有经纬度刻度、线框立面上的地形侧视轮廓与浮于上方的顶面网格。悬停或点选陆块可查看其面积、最高点与中心坐标。仅在视角或选择变化时重绘，画面静止时不占用 GPU。

<p align="center"><img src="docs/images/zh/world-holo.webp" alt="全息沙盘：发光地块、引线标注与线框立面" width="100%"></p>

全息沙盘提供四种配色：

| 战术 | 警戒 | 雷达 | 极地 |
| :-: | :-: | :-: | :-: |
| <img src="docs/images/zh/holo-tactical.webp" width="200"> | <img src="docs/images/zh/holo-crimson.webp" width="200"> | <img src="docs/images/zh/holo-phosphor.webp" width="200"> | <img src="docs/images/zh/holo-arctic.webp" width="200"> |

纸质地图提供六种风格，均包含注记避让、比例尺与图框。浏览时图框固定，缩放仅作用于地图内容：

| 自然地理 | 奇幻羊皮 | 航海图 |
| :-: | :-: | :-: |
| <img src="docs/images/zh/world-physical.webp" width="260"> | <img src="docs/images/zh/world-fantasy.webp" width="260"> | <img src="docs/images/zh/world-nautical.webp" width="260"> |
| **提瓦特** | **水墨** | **等高线** |
| <img src="docs/images/zh/world-teyvat.webp" width="260"> | <img src="docs/images/zh/world-ink.webp" width="260"> | <img src="docs/images/zh/world-topo.webp" width="260"> |

另有两种专为政区图设计的风格：**政区地图集**（柔和的国家色块、白色伯爵领界、国界内侧加深的色带）与**战略图**（纹章色压在晕渲地形上，粗国界）。任何风格下都可打开政区开关，按国家或文化着色，界线与配色随风格变化：羊皮纸上是圆点国界，水墨中是朱笔，等高线图上是品红点划线。

**古舆图**仿中国传统舆图：青绿设色的笔架山、满铺的鱼鳞水纹、竖排题签。航海图可打开晕滃线，用顺坡的短线表现山体。

### 基于观测数据的模板

除程序生成的世界外，另有两个基于观测数据的模板：

- **地球**：全球，5′ 或 15′ 分辨率。高程取自 NOAA ETOPO 2022，气候取自 WorldClim 2.1，生物群系取自 RESOLVE Ecoregions 2017，海岸线、湖泊、河流与地名取自 Natural Earth。
- **中国**：兰伯特等角圆锥投影（标准纬线 25° N 与 47° N）的区域图，1′ 分辨率，省级与地级行政区划取自 DataV.GeoAtlas。中国以外的区域仅显示地形。国界与争议地区按中华人民共和国官方立场处理。

原始数据不随仓库分发，需另行下载后以下列命令转换；各数据集的下载地址列于对应脚本的开头。

```bash
pnpm tsx scripts/earth-real.ts <原始数据目录>   # 生成 public/earth/
pnpm china <原始数据目录>                        # 生成 public/china/
```

## 聚落

人口滑块可将同一城镇从数十人的村落连续扩展至数万人的城市，也可播放扩张动画。地形以世界坐标定义，城镇扩张时山地、河流与海岸位置保持不变。

| 120 人 | 1,500 人 |
| :-: | :-: |
| <img src="docs/images/zh/growth-120.webp" width="420"> | <img src="docs/images/zh/growth-1500.webp" width="420"> |
| **6,000 人** | **24,000 人** |
| <img src="docs/images/zh/growth-6000.webp" width="420"> | <img src="docs/images/zh/growth-24000.webp" width="420"> |

四种文明各具独立的城市形制、建筑类型与地名体系，三种语言的地名一一对应：

| 西式 · 有机生长的港城 | 东方 · 里坊制都城 |
| :-: | :-: |
| <img src="docs/images/zh/settlement-western.webp" width="420"> | <img src="docs/images/zh/settlement-eastern.webp" width="420"> |
| **和风 · 城下町** | **伊斯兰 · 麦地那** |
| <img src="docs/images/zh/settlement-wa.webp" width="420"> | <img src="docs/images/zh/settlement-islamic.webp" width="420"> |
| **西式 · 罗马营寨城** | **西式 · 中世纪方格新城** |
| <img src="docs/images/zh/settlement-castrum.webp" width="420"> | <img src="docs/images/zh/settlement-bastide.webp" width="420"> |

- **西式**：有机街巷、城堡与幕墙、大教堂、广场、三圃制条田；另有罗马营寨城与中世纪方格新城两种规划形制。
- **东方**：坐北朝南的方城、里坊与十字街、东西两市、宫城坐北居中、四合院；坟地散布在城外的坡地上。
- **和风**：城下町（天守、武家地、町人地、寺町、枡形），或仿平安京的条坊制（大内里、十六町、罗城门）。
- **伊斯兰**：大清真寺与集市居于城市中心，内院住宅沿尽端巷分布，配有浴场与商队客栈，王宫沿中轴线串联院落。

### 街网

街坊的走向由一张张量场决定：等高线、干道、河岸与海岸、城心的环向和缓慢漂移的底向按倍角加权叠加。沿主、副两个方向描出等距流线：片区尺度的流线围成片区，城区内再按街道尺度（约 50 米，随密度档疏密）描一遍作为街巷，街坊沿街切分，房屋沿街排列，因此街巷顺坡、顺路、顺水弯曲。片区边界上没有街道经过时，只保留院墙宽度的细缝，不再留出路面。城镇街坊先沿每条临街边切出一条带状进深，再垂直于街道分成面宽相近的宅地（参照 Vanegas 等 2012 的地块划分），房屋山墙朝街连成排，街角宅地两面临街，条带以内为后院。伊斯兰城市的穿城街道较疏，副方向的流线在路口处截断为尽端巷，只从一侧路口伸入街坊，部分在中途分叉。每座城按种子、文明与地形取一种主导母题，也可在面板中指定：同心（环街与放射的横街）、脊街（大街两侧的鱼骨巷）、顺河、梯台（顺等高线）、散漫。城区按可达性向外生长：沿片区邻接计算的通行代价计入坡度与过河，平缓谷地与大路沿线先成为城区。

### 地标

宫殿、寺院、教堂、城堡、清真寺与公园由「骨架规则 + 元素池」组合生成：先依各传统的构图原则确定布局（中轴对称的院落序列、伽蓝配置、教堂的中殿与耳堂、池泉回游式园林等），再由种子从元素池中选取构件。同一文明下的宫城极少雷同，城镇扩张时既有地标保持原状。

| 宫城 | 大教堂与回廊院 | 千本鸟居 |
| :-: | :-: | :-: |
| <img src="docs/images/common/landmark-palace.webp" width="280"> | <img src="docs/images/common/landmark-cathedral.webp" width="280"> | <img src="docs/images/common/landmark-senbon.webp" width="280"> |
| **海上鸟居** | **山上修道院** | **文人园林** |
| <img src="docs/images/common/landmark-umi.webp" width="280"> | <img src="docs/images/common/landmark-abbey.webp" width="280"> | <img src="docs/images/common/park-eastern.webp" width="280"> |
| **枯山水** | **规则式花坛园** | **四分园** |
| <img src="docs/images/common/park-wa.webp" width="280"> | <img src="docs/images/common/park-western.webp" width="280"> | <img src="docs/images/common/park-islamic.webp" width="280"> |

- **尺度**：地标分为四级，从路旁小祠、堂区教堂，到占据整个片区的寺院，再到跨越多个片区的大社与同心圆城堡。小型地标散布于街坊与乡间，大型地标较为稀少。
- **名所**：千本鸟居、海上鸟居、奥宫石阶、山寺、修道院与岩上城堡等名所，仅在地形条件满足时以较低概率出现。
- **布局合理性**：每座城门均有道路连通，桥梁垂直跨越河道，城墙以内为菜园、以外为大田，墓地位于城外坡地。

### 皮肤与视图

同一城镇可切换八种地图皮肤：

| 羊皮纸 | 彩绘 | 版画 | 蓝图 |
| :-: | :-: | :-: | :-: |
| <img src="docs/images/zh/skin-parchment.webp" width="200"> | <img src="docs/images/zh/skin-color.webp" width="200"> | <img src="docs/images/zh/skin-ink.webp" width="200"> | <img src="docs/images/zh/skin-blueprint.webp" width="200"> |
| **切绘图** | **图底铜版** | **方志舆图** | **测绘图** |
| <img src="docs/images/zh/skin-kiriezu.webp" width="200"> | <img src="docs/images/zh/skin-nolli.webp" width="200"> | <img src="docs/images/zh/skin-fangzhi.webp" width="200"> | <img src="docs/images/zh/skin-survey.webp" width="200"> |

区划视图按用地性质为片区着色，并列出各类用地的面积占比：

<p align="center"><img src="docs/images/zh/zoning.webp" alt="区划视图" width="80%"></p>

- **悬停说明**：根据鼠标停留位置显示对应要素的详细信息，例如「町家 · 1 层 · 1 户 · 7 人 · 木匠」「大田 · 小麦、黑麦、燕麦（三圃轮作）」「九曲桥」。
- **职业统计**：按户主的职业统计各类的人口与户数，可展开查看细分职业。家庭成员（含未成年人）随户计入，学徒与伙计计入户主的行业，仆役单独计入。每户人数随住宅面积与职业变化，大宅可达二三十人。职业分类因文明而异：东方为士农工商，和风为武士与农工商，西式为教士、贵族、商人、工匠与农民，伊斯兰为乌理玛、官宦、商人、工匠与农民。
- **与世界地图同步**：在「世界地点」中选择城镇后，其名称、规模、河流来向、海岸、山地与气候与世界地图上的对应地点同步。
- **随机化**：可仅更换种子并保留其余配置，也可固定当前地形、仅重新生成城镇。

## 离线渲染

可在 Node 环境中直接渲染，用于参数调试与批量输出：

```bash
pnpm atlas:png aurelia physical,ink out/                          # 世界纸图
pnpm settlement:png edo city color out/ culture=wa plan=jokamachi  # 聚落地图，key=value 覆盖参数
pnpm showcase                                                      # 重新生成本文的配图（中英日三套）
```

另有 `preview:png`（生物群系预览及各生成阶段耗时）与 `shade:png`（仅含地形晕渲的底图）。

## 视频

`video/` 收录基于全息视图的程序化视频。每个视频是一个页面，画面内容只取决于帧号；`pnpm video <名称> <输出.mp4>` 在 Chrome 中逐帧渲染，并以 ffmpeg 编码为 3840 × 2160 的视频。第一部视频《中国高速公路网 1988–2025》按年份呈现全国高速公路网的逐段建成，并同步显示官方统计里程。数据准备、预览与录制方法见 [video/README.md](video/README.md)。

## 许可证

代码以 [MIT](LICENSE) 许可证发布。脚本生成的数据沿用其来源的许可，来源列于各脚本与 [video/README.md](video/README.md)。

[![harl models](https://harl.jannchie.com/card/jannchie/models.svg?project=cartographer&range=all&lang=zh-CN)](https://harl.jannchie.com/u/jannchie?project=cartographer)
