// 更新日志：GitHub Release 说明的来源（scripts/release-notes.ts 从这里生成）。
// 最新的版本放最前面；第一条的 version 必须与 package.json 一致，三种语言的条数一致（发布说明脚本检查，构建时也会跑一遍）。
import type { Lang } from './i18n'

export interface Release {
  version: string
  /** YYYY-MM-DD */
  date: string
  notes: Record<Lang, string[]>
}

export const CHANGELOG: Release[] = [
  {
    version: '0.8.0',
    date: '2026-12-30',
    notes: {
      zh: [
        '聚落沙盘的房屋会变旧：建得越早，墙皮剥落、缺瓦、补瓦、青苔与水痕越明显，拖动时间轴时随之变化；程度由「沙盘」页的「风化」调节',
        '少数老房子会在某一时刻倒塌，留下残墙、断椽与碎石；部分屋脊下垂，院墙与城垛偶有缺口',
        '院落里的菜畦、豆架、木杆与陈设摆放得不再整齐划一',
        '修正：近处的立体瓦片与远处画出的瓦片错位',
      ],
      ja: [
        '集落ジオラマの建物が古びるようになりました：古い建物ほど、壁の剥がれ、瓦の欠けや補修、苔、水の跡が目立ち、タイムラインを動かすと変化します。強さは「ジオラマ」ページの「風化」で調整できます',
        '古い家の一部はある時点で倒れ、崩れた壁、折れた垂木、石くずが残ります。棟がたわんだ屋根や、塀・城壁の欠けも見られます',
        '庭の畝、豆の支柱、杭や道具の並びにばらつきが出るようになりました',
        '修正：近くの立体の瓦と遠くの描かれた瓦の位置がずれる問題',
      ],
      en: [
        'Buildings in the town diorama now age: the older they are, the more plaster peels, tiles go missing or get patched, and moss and water stains gather, changing as you move the timeline. Weathering on the Sandbox page sets how strong it is',
        'A few old houses fall down at some point and leave broken walls, snapped rafters and rubble. Some roof ridges sag, and yard walls and battlements have occasional gaps',
        'Vegetable beds, bean poles, posts and yard furnishings are no longer lined up perfectly',
        'Fixed: raised tiles near the camera did not line up with the painted tiles farther away',
      ],
    },
  },
  {
    version: '0.7.0',
    date: '2026-12-28',
    notes: {
      zh: [
        '聚落沙盘新增「画风」：写实、彩绘（墨线与水彩）、线稿（白纸黑线、影子排线），在「沙盘」页切换',
        '世界沙盘与聚落沙盘的光照重做：天光随时刻变化，墙面、屋瓦、木石、地面有细微的凹凸，物体贴地处有接触阴影，水面映出周围的景物',
        '镜头移动时画面更稳定，边缘闪烁减少，并带有轻微的运动模糊；「低」画质关闭反射、接触阴影与运动模糊',
        '界面控件重做：滑杆、下拉、分段选择、标签页与对话框的键盘与触屏操作更一致',
        '修正：在以百分比显示的滑杆上输入 65 得到 100%',
      ],
      ja: [
        '集落ジオラマに「画風」を追加しました：写実、彩色（墨線と水彩）、線画（白い紙に黒い線、影はハッチング）を「ジオラマ」ページで切り替えられます',
        '世界ジオラマと集落ジオラマの照明を作り直しました：空の光が時刻とともに変わり、壁・瓦・木・石・地面に細かな凹凸が付き、物が地面に接する部分に影が落ち、水面に周囲の景色が映ります',
        'カメラの移動中も画面が安定し、輪郭のちらつきを抑えました。わずかなモーションブラーも加わります。画質「低」では反射・接触影・モーションブラーを無効にします',
        '操作部品を作り直しました：スライダー、ドロップダウン、セグメント選択、タブ、ダイアログのキーボード操作とタッチ操作が統一されました',
        '修正：パーセント表示のスライダーに 65 と入力すると 100% になる問題',
      ],
      en: [
        'Added drawing styles to the town diorama: realistic, painted (ink lines and watercolor) and line art (black lines on white paper with hatched shadows), switchable on the Sandbox page',
        'Rebuilt lighting in the world and town dioramas: skylight follows the time of day, walls, tiles, wood, stone and ground have fine relief, objects cast contact shadows where they meet the ground, and water reflects its surroundings',
        'Steadier image while the camera moves: edges shimmer less, with a slight motion blur. The Low quality setting turns off reflections, contact shadows and motion blur',
        'Rebuilt interface controls: sliders, dropdowns, segmented controls, tabs and dialogs behave consistently with keyboard and touch',
        'Fixed: typing 65 into a slider shown in percent gave 100%',
      ],
    },
  },
  {
    version: '0.6.0',
    date: '2026-12-26',
    notes: {
      zh: ['聚落沙盘的树木重做：树冠由一簇簇枝叶组成，不再是光滑的团块；阔叶、针叶、竹柳的狭叶与樱枫、灌木的小叶各有形状，花果点缀在叶间'],
      ja: ['集落ジオラマの樹木を作り直しました：樹冠は滑らかな塊ではなく枝葉の束で構成され、広葉、針葉、竹や柳の細い葉、桜・楓や低木の小さな葉がそれぞれの形を持ち、花や実が葉の間に付きます'],
      en: ['Rebuilt trees in the town diorama: crowns are made of leaf sprays instead of smooth lumps, with distinct shapes for broadleaf, needle, narrow bamboo and willow, and small cherry, maple and shrub leaves, and flowers and fruit set among them'],
    },
  },
  {
    version: '0.5.0',
    date: '2026-12-25',
    notes: {
      zh: [
        '聚落沙盘的房屋更丰富：同一文明的城镇按气候有各自的地方样式；一户人家可以是曲尺形宅院、双脊深宅、三合院、曲家或错落的平顶，檐口高低不一；近看有瓦垄、椽头、窗台与窗扇',
        '院落有了陈设：菜畦、柴垛、水井、影壁、荷花缸、石灯笼、枯山水、水池与花圃等，随文明而不同',
        '寺观、神社、清真寺与城墙塔楼有了各自的形制与等级：东方寺院配门殿、藏经楼与两侧耳房，神社与佛寺不再混用同一种殿堂',
        '沙盘地面长出草、庄稼与灌丛，牧场里有立体的牛羊',
        '屋檐、院墙与草木不再伸进相邻的房屋；院墙在门殿处断开',
        '纸图：新增「古舆图」风格，以笔架形的山与鱼鳞纹的海绘制；地形晕渲与地形图的等高线更有立体感；航海图可以打开晕滃线',
        '地名排版重做：避开海岸与边界，河名沿河书写，中日文按地形竖排，长的国名分成两行',
        '字体改为随应用提供，不再从 Google Fonts 加载；导出的 SVG 内嵌所用的字体',
        '性能：生成世界后更快看到结果，编辑地形与气候后只更新变化的部分',
        '同一个种子的城镇与旧版本略有不同：寺院、窄长宅地与教堂墓地的布局有调整，东方、和式城镇有更多两层的房屋',
        '修正：人口少于 30 的聚落没有房屋；缩小时山脉名称的字挤在一起；地标附近的建筑被当作地标的一部分',
      ],
      ja: [
        '集落ジオラマの家屋が多彩になりました：同じ文明の町でも気候に応じた地方様式を持ちます。曲がり家、二つの棟が並ぶ奥行きの深い家、三合院、段違いの平屋根などがあり、軒の高さも一軒ごとに異なります。近づくと瓦の列、垂木、窓台、窓の雨戸が見えます',
        '庭にしつらえを加えました：畑、薪の山、井戸、影壁、水がめ、石灯籠、枯山水、池、花壇などが文明ごとに異なります',
        '寺院・神社・モスク・城壁の塔に固有の形式と格を与えました：東方の寺院には門殿・経蔵・脇部屋が付き、神社と寺院が同じ形の建物で描かれることはなくなりました',
        'ジオラマの地面に草・作物・低木が生え、牧場には立体の牛や羊がいます',
        '軒・塀・草木が隣の家に食い込まなくなりました。塀は門殿の位置で途切れます',
        '紙地図：筆架形の山と魚鱗模様の海で描く「古輿図」スタイルを追加しました。地形の陰影と地形図の等高線がより立体的になりました。海図ではケバを表示できます',
        '地名の配置を作り直しました：海岸や国境を避け、川の名は流れに沿い、日本語・中国語は地形に応じてたて書きになり、長い国名は二行に分かれます',
        'フォントをアプリに同梱し、Google Fonts からの読み込みをやめました。書き出した SVG には使用したフォントを埋め込みます',
        'パフォーマンス：世界の生成後に結果が早く表示され、地形や気候の編集後は変化した部分だけを更新します',
        '同じシードの町は以前のバージョンと少し異なります：寺院・細長い敷地・教会墓地の配置を調整し、東方と和風の町に二階建ての家が増えました',
        '修正：人口 30 人未満の集落に家屋がなかった問題、縮小時に山脈名の文字が重なる問題、ランドマーク付近の建物がその一部として扱われる問題を直しました',
      ],
      en: [
        'More varied houses in the town diorama: towns of one culture follow regional styles set by climate; homes can be L-shaped, double-ridged, three-sided courtyards or stepped flat roofs, with eaves at different heights; tile rows, rafters, sills and shutters appear up close',
        'Furnished yards: vegetable beds, woodpiles, wells, screen walls, lotus jars, stone lanterns, dry gardens, pools and flower beds, different for each culture',
        'Temples, shrines, mosques and wall towers have their own forms and ranks: Eastern temples gain gate halls, libraries and side rooms, and shrines no longer share a hall type with Buddhist temples',
        'Grass, crops and scrub grow on the diorama ground, and pastures hold modelled livestock',
        'Eaves, yard walls and plants no longer run into neighbouring houses; courtyard walls open at their gate halls',
        'Paper maps: a new Old Chinese map style with brush-rest mountains and fish-scale seas; relief shading and topographic contours read with more depth; the nautical chart can show hachures',
        'Reworked label placement: names keep clear of coasts and borders, river names follow the channel, Chinese and Japanese names turn vertical where the shape calls for it, and long realm names break into two lines',
        'Fonts ship with the app instead of loading from Google Fonts, and exported SVGs embed the fonts they use',
        'Performance: a generated world appears sooner, and terrain and climate edits update only what changed',
        'Towns differ slightly from earlier versions for the same seed: temple, narrow-lot and churchyard layouts are adjusted, and Eastern and Japanese towns have more two-storey houses',
        'Fixes: settlements under 30 people had no houses; letters of range names piled up when zoomed out; buildings near a landmark were treated as part of it',
      ],
    },
  },
  {
    version: '0.4.0',
    date: '2026-12-25',
    notes: {
      zh: [
        '重做世界沙盘与聚落沙盘：近看有立体的树木、房屋与城墙，两个沙盘都有近处的投影；光照、天色、水面与桌面反光重新调整，从正上方到贴近地面的各个角度都能看清',
        '各视图统一了操作：角落里有指北、缩放、全景与全屏按钮和快捷键列表；沙盘支持双击飞到所指处；在世界地图上点选城镇会打开卡片，可以直接进入该城镇',
        '编辑更安心：地形与区域编辑可以撤销和重做；世界有未保存的改动时，新建、打开其他世界或离开页面前会先确认；换过种子后可以退回之前的世界',
        '新增城镇查找；可以复制当前世界或聚落的链接；导出图片改用更省内存的方式',
        '触屏：地形编辑与村落生长支持双指平移和缩放，点按可查看要素信息；上下滑动面板时不再误改滑块；各面板适应窄屏',
        '道路：路口以圆角相接，多余的线头、错开的接头与重叠的路段大幅减少，道路穿过城墙处基本都有城门。同一个种子生成的城镇因此与旧版本略有不同',
        '纸图：调整纸张质感与线条粗细，放大后的地名不再被图边截断或压住比例尺',
        '性能：沙盘按设备的绘制速度自动调整画质，手动选过的画质不会被更改；拖动聚落时间轴时重绘更快',
        '修正：生成途中再次生成时进度显示错误；保存期间的改动被当作已保存；从正上方看聚落沙盘时建筑消失；显卡上下文丢失后沙盘无法恢复；人口为零时仍画出磨坊、墓地与农田',
      ],
      ja: [
        '世界と集落のジオラマを作り直しました：近づくと立体の樹木・家屋・城壁が現れ、どちらのジオラマでも近景に影が落ちます。光、空の色、水面、台の映り込みも調整し、真上から地面すれすれまでどの角度からも見やすくなりました',
        '各ビューの操作を統一しました：隅に方位・ズーム・全景・全画面のボタンとショートカット一覧があります。ジオラマはダブルクリックでその場所へ飛べます。世界地図で町を選ぶとカードが開き、そのまま町に入れます',
        '編集が安全になりました：地形と区域の編集を元に戻す・やり直すことができます。世界に未保存の変更があるときは、新規作成、別の世界を開く操作、ページを離れる操作の前に確認します。シードを変えたあとで前の世界に戻せます',
        '町の検索を追加しました。表示中の世界や集落のリンクをコピーできます。画像の書き出しに使うメモリも減りました',
        'タッチ操作：地形編集と村づくりで二本指の移動とズームに対応し、タップで要素の情報を表示します。パネルを上下にスクロールしてもスライダーの値が変わらなくなりました。各パネルは狭い画面にも収まります',
        '道路：交差点が丸みのある角でつながり、余分な切れ端、ずれた接続、重なった区間が大幅に減りました。道が城壁を通る場所にはほぼすべて城門が開きます。このため、同じシードの町は以前のバージョンと少し異なります',
        '紙地図：紙の質感と線の太さを調整しました。拡大表示した地名が図の端で切れたり、縮尺に重なったりしなくなりました',
        'パフォーマンス：ジオラマの画質を端末の描画速度に合わせて自動で調整します。手動で選んだ画質は変わりません。集落のタイムラインを動かしたときの再描画も速くなりました',
        '修正：生成中に再び生成すると進行表示が誤っていた問題、保存中の変更が保存済みとして扱われていた問題、集落ジオラマを真上から見ると建物が消える問題、グラフィックスコンテキストの喪失後にジオラマが復帰しない問題、人口がゼロでも水車小屋・墓地・農地が描かれていた問題を直しました',
      ],
      en: [
        'Reworked world and town dioramas: trees, houses and walls stand up in 3D when you come close, and both dioramas cast shadows at close range; light, sky, water and tabletop reflections are retuned so the scene reads from straight above down to ground level',
        'The same controls in every view: compass, zoom, overview and full-screen buttons in the corner, plus a shortcut list; double-click a diorama to fly to that spot; selecting a town on the world map opens a card that leads into the town',
        'Safer editing: undo and redo for terrain and region edits; a confirmation before creating or opening another world or leaving the page when the world has unsaved changes; return to the previous world after changing the seed',
        'Search for towns; copy a link to the world or settlement on screen; image export uses less memory',
        'Touch: two fingers pan and zoom in the terrain editor and the village builder, and a tap shows feature details; scrolling a panel no longer changes its sliders; panels fit narrow screens',
        'Roads: junctions join with rounded corners, with far fewer stray ends, near misses and overlapping stretches, and nearly every road through a wall now has a gate. Towns therefore differ slightly from earlier versions for the same seed',
        'Paper maps: refined paper texture and line weights; enlarged labels are no longer cut off at the edge or drawn over the scale bar',
        'Performance: diorama quality adapts to the drawing speed of the device, and a quality you picked is never changed; dragging the settlement timeline redraws faster',
        'Fixes: wrong progress when generating again during a generation; edits made during a save counted as saved; buildings vanishing from the town diorama when seen from straight above; dioramas not recovering after a lost graphics context; mills, graves and fields drawn at zero population',
      ],
    },
  },
  {
    version: '0.3.0',
    date: '2026-11-28',
    notes: {
      zh: [
        '新增「村落生长」模块：从一片空地起步，按生成器规划的成长史一步步长成聚落，可以设定目标人口；随时可以手动铺路（端点自动相接）、划分用地（划好即按用途填满）、摆放地块、修桥和改地形，聚落会围绕手动铺的路规划',
        '新增插件面板：世界观、纸图风格与聚落图主题都以插件提供，可以分别启用或停用；一个世界观包含命名风格、制度与城市规则',
        '新增世界观：「古典」之外另有「西洋」（西幻、史诗命名，分封制，西式城市，炎热干旱处建伊斯兰式城市）与「东亚」（东方、和风命名，郡县与令制）；新增「异世界」插件，包含片假名地名的人类王国，按地理分布的精灵、矮人、兽人，以及唯一的魔王领',
        '纸图上相邻生物群系的交界改为更宽、带扰动的过渡，不再是生硬的分界线',
        '地图查看器只重绘有变化的格子与细节层，平移和缩放时更流畅',
        '修正：同一个种子在不同浏览器里生成的世界不一致的几处计算；在聚落模块选取世界地点后进入世界地图，纸图显示为空白',
      ],
      ja: [
        '「村づくり」モジュールを追加しました：空き地から始まり、生成器が計画した成長の歴史に沿って一歩ずつ集落へと育ちます。目標人口を設定できます。いつでも道を敷く（端点は自動で接続）、用地を区切る（区切るとすぐ用途に応じて埋まる）、区画を置く、橋を架ける、地形を変えることができ、集落は手で敷いた道を軸に計画されます',
        'プラグインパネルを追加しました：世界観・紙地図のスタイル・集落図のテーマはプラグインとして提供され、個別に有効・無効を切り替えられます。一つの世界観は命名スタイル・制度・都市の規則をまとめたものです',
        '世界観を追加しました：「古典」に加えて「西洋」（ファンタジー・叙事詩の命名、封建制、西洋式の町、暑く乾いた土地ではイスラム式の町）と「東アジア」（中華風・和風の命名、郡県と令制）を選べます。「異世界」プラグインも追加しました。カタカナ地名の人間の王国、地理に応じて配されるエルフ・ドワーフ・獣人、ただ一つの魔王領を含みます',
        '紙地図で隣り合うバイオームの境界が、硬い境界線ではなく幅と揺らぎのある移行帯になりました',
        '地図ビューアは変化したセルと詳細レイヤーだけを再描画するようになり、パンとズームが滑らかになりました',
        '修正：同じシードでもブラウザによって生成される世界が異なっていた計算を直しました。集落モジュールで世界の地点を選んだあと世界地図に入ると紙地図が空白になる問題を直しました',
      ],
      en: [
        'New Village builder module: start from empty land and grow a settlement step by step along the history the generator plans, with a target population; at any time lay roads (endpoints join automatically), zone land (a zone fills with its use as soon as it is drawn), place lots, build bridges and reshape terrain, and the settlement plans around the roads laid by hand',
        'New plugin panel: settings, map styles and town-map themes are provided as plugins that can be switched on and off individually; a setting bundles naming styles, polities and town rules',
        'New settings: besides Classical there is Western (Fantasy and Epic naming, feudal rule, Western towns, Islamic towns where the land is hot and dry) and East Asian (Eastern and Japanese naming, commandery and ritsuryō polities); a new Isekai plugin adds human kingdoms with katakana place names, elves, dwarves and beastfolk placed by geography, and a single Demon Realm',
        'Borders between neighbouring biomes on paper maps are now wider, irregular transitions instead of hard lines',
        'The map viewer repaints only the cells and detail layer that changed, so panning and zooming are smoother',
        'Fixes: several calculations that made the same seed produce different worlds in different browsers; the paper map showing blank after picking a world place in the settlement module and then opening the world map',
      ],
    },
  },
  {
    version: '0.2.0',
    date: '2026-11-24',
    notes: {
      zh: [
        '聚落沙盘的布局：城墙贴合建成区修筑，田地留在墙外；城心的民居沿街连排、共用山墙并留出后院；建筑、道路、城墙、树木之间不再互相穿插，也不再伸出沙盘边缘',
        '建筑按文明与部件建模：西式教堂有西塔与尖顶、中殿高侧窗、侧廊与后殿，东方殿堂有台基、斗拱、翼角与重檐，和式有天守、本殿与五重塔，伊斯兰清真寺有礼拜殿、穹顶、伊旺与宣礼塔；民居有老虎窗、木构架、临街铺面与烟囱',
        '城防与构筑物：城门有贯通的门洞，城墙有步道与女墙，塔楼按文明区分；石拱桥、木桥与神桥，栈桥与各文明的船；补上井、喷泉、雕像、风车、水车、灯塔、墓地与市集摊棚等小品',
        '植被：14 种树形，有树干与成团的树冠，按文明、气候与环境选取树种；另有灌木、芦苇、绿篱与葡萄园藤架；远近之间平滑切换细节，夜里树冠不再是纯黑的剪影',
        '地面与水：野地、田垄、果园、水田、石板街与广场铺装都有各自的质感；岸线精确，水面按深浅着色并反射天光，海边有涌浪；中景的地面清晰度提高',
        '光照与镜头：自动对焦到画面所指的表面，低角度时地平线以上是展厅背景而不是一片黑；三级阴影、环境光遮蔽与夜间的街灯和城门火把；镜头不会穿进建筑、地形与树冠；按 T 开始自动运镜',
        '首次进入沙盘时先显示整座城，建筑的细部稍后补上，不再长时间等待',
        '手机与窄屏：侧栏改为底部抽屉，地图支持双指缩放',
      ],
      ja: [
        '集落ジオラマの配置：城壁は市街地に沿って築かれ、農地は城壁の外に置かれるようになりました。中心部の民家は通りに沿って軒を連ね、妻壁を共有して裏庭を残します。建物・道路・城壁・樹木が互いにめり込んだり、ジオラマの縁からはみ出したりしなくなりました',
        '建物を文明と部位ごとにモデル化しました：西洋の教会は西塔と尖塔、身廊の高窓、側廊と後陣を備え、東洋の殿堂は基壇・斗栱・反り上がった軒先・重層の屋根を、和風は天守・本殿・五重塔を、イスラームのモスクは礼拝堂・ドーム・イーワーン・ミナレットを備えます。民家にはドーマー窓、木骨組、通りに面した店先、煙突があります',
        '城郭と構造物：城門は門道が通り抜け、城壁には歩廊と胸壁があり、塔は文明ごとに形が異なります。石造アーチ橋・木橋・神橋、桟橋と文明ごとの船を加え、井戸・噴水・彫像・風車・水車・灯台・墓地・市の露店などの小物も追加しました',
        '植生：幹と房状の樹冠を持つ 14 種類の樹形を、文明・気候・周囲の環境に応じて使い分けます。低木・葦・生垣・ブドウ棚も加わりました。遠近の詳細度は滑らかに切り替わり、夜の樹冠が真っ黒な影絵にならなくなりました',
        '地面と水：野原・畝・果樹園・水田・石畳の街路・広場の舗装がそれぞれの質感を持つようになりました。岸線は正確になり、水面は深さに応じて色づき空を映し、海辺には波が寄せます。中景の地面の解像感も上がりました',
        '照明とカメラ：画面で指した面に自動でピントが合い、低い視点では地平線の上が真っ黒ではなく展示室の背景になります。3 段階の影、環境遮蔽、夜の街灯と城門のかがり火を加えました。カメラは建物・地形・樹冠の中に入り込みません。T キーで自動カメラワークを開始します',
        '初めてジオラマを開いたときはまず街全体を表示し、建物の細部はあとから反映されるため、長く待たされなくなりました',
        'スマートフォンと狭い画面：サイドバーが下部のシートになり、地図をピンチで拡大縮小できるようになりました',
      ],
      en: [
        'Settlement diorama layout: city walls now follow the built-up town with farmland left outside; houses in the core form continuous street fronts with shared gable walls and back yards; buildings, roads, walls and trees no longer intersect each other or extend past the edge of the diorama',
        'Buildings modeled by culture and part: Western churches with a west tower and spire, clerestory nave, aisles and apse; East Asian halls with terraces, bracket sets, upturned eaves and double roofs; Japanese castle keeps, shrine halls and five-story pagodas; Islamic mosques with prayer halls, domes, iwans and minarets; houses with dormers, timber framing, shopfronts and chimneys',
        'Fortifications and structures: gates with passable archways, walls with wall-walks and parapets, and towers shaped by culture; stone arch, timber and sacred bridges, piers and boats for each culture; wells, fountains, statues, windmills, water wheels, lighthouses, cemeteries and market stalls',
        'Vegetation: 14 tree forms with trunks and clustered crowns, chosen by culture, climate and surroundings; shrubs, reeds, hedges and vineyard trellises; smooth transitions between levels of detail, and crowns no longer turn into black silhouettes at night',
        'Ground and water: meadows, furrowed fields, orchards, paddies, paved streets and plazas each have their own texture; shorelines are exact, water is tinted by depth and reflects the sky, and the coast has surf; the ground is sharper at mid range',
        'Lighting and camera: automatic focus on the surface under the pointer, and a gallery backdrop instead of black above the horizon at low angles; three shadow cascades, ambient occlusion, and street lamps and gate torches at night; the camera no longer passes into buildings, terrain or tree crowns; press T to start an automatic camera tour',
        'On first entering the diorama the whole town appears right away and building detail follows shortly after, instead of a long wait',
        'Phones and narrow screens: the sidebar becomes a bottom sheet, and maps support pinch zoom',
      ],
    },
  },
]
