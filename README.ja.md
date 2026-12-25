<p align="center"><img src="docs/images/banner.jpg" alt="Cartographer" width="100%"></p>

<p align="center">単一のシードから架空の世界全体を生成する。プレート造山・侵食・気候・水系の推演により形成される大陸と、<br>大陸上の各集落の街区レベルの平面図。</p>

<p align="center"><b><a href="https://jannchie.github.io/cartographer/">オンラインデモ</a></b></p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">中文</a> · <b>日本語</b></p>

<p align="center">
  <a href="https://harl.jannchie.com/u/jannchie?project=cartographer"><img src="https://harl.jannchie.com/badge/jannchie/tokens.svg?project=cartographer&amp;range=all&amp;lang=ja" alt="Harness トークン" /></a>
  <a href="https://harl.jannchie.com/u/jannchie?project=cartographer"><img src="https://harl.jannchie.com/badge/jannchie/cost.svg?project=cartographer&amp;range=all&amp;lang=ja" alt="Harness 費用" /></a>
  <a href="https://harl.jannchie.com/u/jannchie?project=cartographer"><img src="https://harl.jannchie.com/badge/jannchie/hours.svg?project=cartographer&amp;range=all&amp;lang=ja" alt="Harness 時間" /></a>
</p>

Cartographer はプレートの衝突、河川侵食、モンスーン降水、河川網の形成を順に模擬し、成因と整合する大陸地形を生成して、紙の地図または 3D ジオラマとして描画する。世界地図上の町を選択すると、その街区図が生成される。街路は地形に沿って配置され、城壁・宮殿・寺社・市場・港湾・田畑は当該文明の形式に従って配置される。

小説、テーブルトーク RPG、ゲーム設定資料の地図作成を用途とする。同一のシードからは常に同一の世界が生成される。町の規模は連続的に調整でき、拡大の過程で既存の建物は位置を保つ。地図は PNG および SVG で出力できる。全パラメータは URL に保持されるため、共有したリンクから同一の地図を再現できる。

```bash
pnpm install
pnpm dev        # http://localhost:5190 を開く
```

## 世界

<p align="center"><img src="docs/images/ja/world-3d.webp" alt="3D ジオラマ：雲、陰影起伏、地名" width="100%"></p>

地形は以下の工程を順に経て生成される。

- **プレートと造山**：プレートを歪めたボロノイ領域で表現する。収束境界では山脈と島弧が隆起し、発散境界では地溝帯と中央海嶺が形成される。海底には大陸棚、海溝、ホットスポット由来の火山島列を含む。
- **侵食**：粗い格子上で河川流水力則に基づき構造隆起と河川下刻を反復計算して樹枝状の谷を形成し、全解像度で雨滴侵食と熱風化を加える。
- **気候と水系**：気温は緯度・標高・大陸度から算出する。水蒸気は風系によって輸送され、風上斜面は多雨、風下側は雨陰となる。流向は Priority-Flood 法で求め、水収支に基づき流出湖・内陸湖・塩湖を形成する。
- **植生帯と命名**：Whittaker の気温・降水図式に基づき植生帯を区分する。世界ごとに固有の架空言語を生成し、大陸・海・山脈・湖・都市を命名する。名称は中・英・日の三言語で対応する。
- **伯領・文化・国**：町を置いたあと、陸地を約 3,000 km² の伯領（『クルセイダーキングス』程度の粒度）に分割する。各伯領は領都から地形コストで広がり、境界は稜線と河川に沿う。文化は伯領の隣接グラフ上に広がり、山脈と海で隔てられる。文化ごとに命名様式と町の形式が異なる。国は伯領をまとめて構成し、文化の境界を越える拡張はコストが高い。文化ごとに制度があり、国の数と大きさ、国内の中間区画の分け方を決める。封建制（伯領・公爵領）では国が多く大小の差が大きく、公爵領は大きな町を中心にまとまる。郡県制（県・州）では一つの統一王朝が中心部を占め、州は大きさがそろい、境界は稜線と大河に沿う。律令制（郡・令制国）では国が稜線で区切られ、おおむね盆地や平野ひとつが一国となる。紙の地図では国または文化ごとに陸地を塗り分け、基本単位・中間区画・国の三段階の境界を描く。

新しい世界はソースを選んで作成する：ランダム生成（地形スタイル付き）、白紙のスケッチ、地球の海陸、実地球、中国の地域図。サイドパネルは生成の段階に沿って地形・自然・人文の 3 タブに分かれる。新しい世界は自然地理のみを生成し、地形と気候が決まったあとに人文タブで町・政区・交通を追加する。人文タブでは紙の地図に政区を表示する。地形タブにはスケッチ計画（大陸を囲み、山脈の走向を描く）と地形ブラシ、自然タブには気温・降水ブラシ、大陸の区分、地理区域の編集がある。編集後に気候と水系が再計算される。ライブラリへの保存は世界の全データを保存し、地形の確定は別の操作として行う。確定後の地形はシードに依存しない。

3D ジオラマはリアルタイムの影、ボリュームクラウド、水面反射、昼夜の循環、自動巡覧カメラ、フィルム調のカラーグレーディングに対応する。

ホログラム表示は、同じ世界を投影台上の発光するワイヤーフレームとして描画する。陸地は縁の光る地塊として持ち上げられ、海岸線は二重線で描かれ、主要都市と高峰には引出線と標高の寸法線が付く。周囲には経緯度の目盛、地形の側面輪郭を示すワイヤーフレームの立面、上方に浮かぶ格子状の上面が配置される。陸塊にカーソルを重ねるか選択すると、面積、最高点、中心座標が表示される。視点または選択が変化したときにのみ再描画し、静止時は GPU を使用しない。

<p align="center"><img src="docs/images/ja/world-holo.webp" alt="ホログラム表示：発光する陸塊、引出線の注記、ワイヤーフレームの立面" width="100%"></p>

ホログラム表示の配色は 4 種類である：

| タクティカル | 警戒 | レーダー | 極地 |
| :-: | :-: | :-: | :-: |
| <img src="docs/images/ja/holo-tactical.webp" width="200"> | <img src="docs/images/ja/holo-crimson.webp" width="200"> | <img src="docs/images/ja/holo-phosphor.webp" width="200"> | <img src="docs/images/ja/holo-arctic.webp" width="200"> |

紙の地図は 6 種類のスタイルを備え、いずれも注記配置の調整、縮尺、図郭を含む。閲覧時は図郭が固定され、ズームは地図の内容にのみ作用する。

| 自然地理 | ファンタジー羊皮紙 | 海図 |
| :-: | :-: | :-: |
| <img src="docs/images/ja/world-physical.webp" width="260"> | <img src="docs/images/ja/world-fantasy.webp" width="260"> | <img src="docs/images/ja/world-nautical.webp" width="260"> |
| **テイワット** | **水墨** | **等高線** |
| <img src="docs/images/ja/world-teyvat.webp" width="260"> | <img src="docs/images/ja/world-ink.webp" width="260"> | <img src="docs/images/ja/world-topo.webp" width="260"> |

このほか政区図向けのスタイルが 2 種類ある：**政区地図帳**（淡い国の塗り分け、白い伯領界、国境内側の濃い帯）と**戦略図**（陰影起伏の上に紋章色、太い国境）。どのスタイルでも政区スイッチで国または文化ごとに塗り分けられ、境界線と配色はスタイルに合わせて変わる：羊皮紙では点線の国境、水墨では朱筆、地形図では赤紫の一点鎖線。

**古輿図**は中国の伝統的な輿図にならい、青緑の筆架山、鱗文の海、縦書きの題簽で描く。海図では、斜面に沿う短線で山を表すケバも表示できる。

### 観測データに基づくテンプレート

手続き生成の世界のほかに、観測データに基づくテンプレートが二つある。

- **地球**：全球、解像度 5′ または 15′。標高は NOAA ETOPO 2022、気候は WorldClim 2.1、バイオームは RESOLVE Ecoregions 2017、海岸線・湖沼・河川・地名は Natural Earth による。
- **中国**：ランベルト正角円錐図法（標準緯線 25° N・47° N）の地域図、解像度 1′。省級・地級の行政区画は DataV.GeoAtlas による。中国以外の地域は地形のみを表示する。国境と係争地域は中華人民共和国の公式見解に従う。

元データはリポジトリに含まれない。別途ダウンロードし、次のコマンドで変換する。各データセットの入手先は対応するスクリプトの冒頭に記載している。

```bash
pnpm tsx scripts/earth-real.ts <元データのディレクトリ>   # public/earth/ を生成
pnpm china <元データのディレクトリ>                        # public/china/ を生成
```

## 集落

人口スライダーにより、同一の町を数十人の集落から数万人の都市まで連続的に拡大できる。拡大の過程はアニメーションとして再生することもできる。地形は世界座標で定義されるため、町の拡大に伴って山地・河川・海岸の位置が変わることはない。

| 120 人 | 1,500 人 |
| :-: | :-: |
| <img src="docs/images/ja/growth-120.webp" width="420"> | <img src="docs/images/ja/growth-1500.webp" width="420"> |
| **6,000 人** | **24,000 人** |
| <img src="docs/images/ja/growth-6000.webp" width="420"> | <img src="docs/images/ja/growth-24000.webp" width="420"> |

4 つの文明はそれぞれ固有の都市形態・建築類型・命名体系を持ち、地名は三言語で対応する。

| 西洋 · 有機的に育った港町 | 中華 · 坊制の都城 |
| :-: | :-: |
| <img src="docs/images/ja/settlement-western.webp" width="420"> | <img src="docs/images/ja/settlement-eastern.webp" width="420"> |
| **和風 · 城下町** | **イスラーム · メディナ** |
| <img src="docs/images/ja/settlement-wa.webp" width="420"> | <img src="docs/images/ja/settlement-islamic.webp" width="420"> |
| **西洋 · ローマのカストルム** | **西洋 · 中世のバスティード** |
| <img src="docs/images/ja/settlement-castrum.webp" width="420"> | <img src="docs/images/ja/settlement-bastide.webp" width="420"> |

- **西洋**：有機的な街路、城と幕壁、大聖堂、広場、三圃制の条田。計画都市の形式としてローマのカストルムと中世のバスティードを備える。
- **中華**：南面する方形の城、坊と十字街、東西の市、北に位置する宮城、四合院。墓所は城外の斜面に分布する。
- **和風**：城下町（天守、武家地、町人地、寺町、枡形）、または平安京に倣った条坊制（大内裏、一坊十六町、羅城門）。
- **イスラーム**：中心に大モスクとスーク、袋小路に面した中庭住宅、ハンマームと隊商宿、中軸線上に中庭を連ねる宮殿。

### 街路網

街区の向きはテンソル場で決まる。等高線、幹線道路、河岸と海岸線、市街中心の周回方向、緩やかに変化する基準方向を倍角で重み付けして合成する。主・副の二方向に等間隔の流線を引く。街区スケールの流線が街区を区切り、市街地ではさらに街路スケール（約 50 m、密度に応じて増減）の流線を引いて街路・小路とする。街区は街路に沿って分割され、家屋は街路に面して並ぶ。これにより街路は斜面、道路、水辺に沿って湾曲する。街路の通らない街区境界には路面を設けず、塀幅の細い隙間のみを残す。市街地の街区は、まず街路に面した各辺に沿って一定の奥行きの帯を切り出し、それを街路に直交する方向で間口の揃った宅地に分ける（Vanegas ら 2012 の区画分割に倣う）。家屋は妻側を街路に向けて連なり、角地は二面で街路に接し、帯の内側は裏庭となる。イスラーム都市では通り抜けの街路を疎らにし、副方向の流線を交差点で切って袋小路とする。袋小路は片側の交差点からのみ街区に入り、一部は途中で分岐する。各集落はシード、文明、地形から主となるモチーフを一つ選び、パネルで指定することもできる：同心（環状街路と放射状の横道）、背骨（大通りから魚骨状に延びる小路）、河沿い、段丘（等高線沿い）、漂移。市街地は到達しやすさの順に拡大する。隣接する街区間の移動コストに勾配と渡河を含めるため、緩やかな谷と幹線沿いが先に市街化する。

### ランドマーク

宮殿・寺社・聖堂・城・モスク・公園は「骨格ルール＋要素プール」の組み合わせで生成する。各伝統の構成原理（中軸上に連なる中庭、伽藍配置、聖堂の身廊と翼廊、池泉回遊式庭園など）により骨格を定め、シードに従って要素プールから構成要素を選択する。同一文明内でも宮城が重複することはまれであり、町の拡大後も既存のランドマークは形状を保つ。

| 宮城 | 大聖堂と回廊 | 千本鳥居 |
| :-: | :-: | :-: |
| <img src="docs/images/common/landmark-palace.webp" width="280"> | <img src="docs/images/common/landmark-cathedral.webp" width="280"> | <img src="docs/images/common/landmark-senbon.webp" width="280"> |
| **海上鳥居** | **丘の上の修道院** | **文人庭園** |
| <img src="docs/images/common/landmark-umi.webp" width="280"> | <img src="docs/images/common/landmark-abbey.webp" width="280"> | <img src="docs/images/common/park-eastern.webp" width="280"> |
| **枯山水** | **整形式花壇** | **チャハール・バーグ** |
| <img src="docs/images/common/park-wa.webp" width="280"> | <img src="docs/images/common/park-western.webp" width="280"> | <img src="docs/images/common/park-islamic.webp" width="280"> |

- **規模**：路傍の祠や教区教会から、街区全体を占める寺院、複数の街区にまたがる大社や同心円城郭まで 4 段階に区分される。小規模なものは市街地と郊外に分布し、大規模なものは少ない。
- **名所**：千本鳥居、海上鳥居、長い石段を伴う奥宮、山寺、修道院、岩山の城などは、地形条件を満たす場合に限り低い確率で出現する。
- **配置の整合性**：すべての城門に道路が接続し、橋は河道に対して直交する。城壁の内側は菜園、外側は畑とし、墓所は城外の斜面に置かれる。

### スキンと表示

いずれの町も 8 種類のスキンで描画できる。

| 羊皮紙 | 彩色 | 銅版画 | 青図 |
| :-: | :-: | :-: | :-: |
| <img src="docs/images/ja/skin-parchment.webp" width="200"> | <img src="docs/images/ja/skin-color.webp" width="200"> | <img src="docs/images/ja/skin-ink.webp" width="200"> | <img src="docs/images/ja/skin-blueprint.webp" width="200"> |
| **切絵図** | **ノリ図** | **方志輿図** | **測量図** |
| <img src="docs/images/ja/skin-kiriezu.webp" width="200"> | <img src="docs/images/ja/skin-nolli.webp" width="200"> | <img src="docs/images/ja/skin-fangzhi.webp" width="200"> | <img src="docs/images/ja/skin-survey.webp" width="200"> |

区画表示では街区を用途別に彩色し、用途ごとの面積比を示す。

<p align="center"><img src="docs/images/ja/zoning.webp" alt="区画表示" width="80%"></p>

- **ホバー情報**：カーソル位置にある要素の詳細情報を表示する。例：「町家 · 1 階 · 1 戸 · 7 人 · 大工」「畑 · 小麦・ライ麦・燕麦（三圃制）」「九曲橋」。
- **職業統計**：戸主の職業ごとに人口と戸数を集計し、各分類を展開して細かな職業を確認できる。家族（未成年者を含む）は戸に従って数え、徒弟と手代は戸主の職業に、奉公人は別に数える。一戸の人数は住宅の床面積と職業によって変わり、大きな屋敷では二、三十人に達する。職業の分類は文明ごとに異なり、中華は士農工商、和風は武士と農工商、西洋は聖職者・貴族・商人・職人・農民、イスラームはウラマー・官吏・商人・職人・農民とする。
- **世界地図との同期**：「世界の地点」で町を選択すると、名称・規模・河川の流入方向・海岸・山地・気候が世界地図上の対応地点と同期する。
- **ランダム化**：シードのみを変更して他の設定を保持する方式と、現在の地形を固定して町のみを再生成する方式を選択できる。

## オフライン描画

Node 環境で直接描画でき、パラメータ調整や一括出力に用いる。

```bash
pnpm atlas:png aurelia physical,ink out/                          # 世界の紙地図
pnpm settlement:png edo city color out/ culture=wa plan=jokamachi  # 集落図。key=value でパラメータを上書き
pnpm showcase                                                      # この README の画像を再生成（中・英・日）
```

このほか `preview:png`（植生帯のプレビューと生成工程ごとの所要時間）と `shade:png`（地形の陰影起伏のみを含む基図）を備える。

## 動画

`video/` にはホログラム表示を用いたプログラム制作の動画を収める。各動画は一つのページで、画面の内容はフレーム番号のみで決まる。`pnpm video <名前> <出力.mp4>` で Chrome 上でフレームごとに描画し、ffmpeg で 3840 × 2160 の動画に符号化する。最初の動画『中国高速道路網 1988–2025』は、全国の高速道路網が年ごとに区間単位で開通していく過程を、公式統計の総延長とあわせて示す。データの準備・プレビュー・録画の手順は [video/README.md](video/README.md) を参照。

## ライセンス

コードは [MIT](LICENSE) ライセンスで公開する。スクリプトが生成するデータは元データのライセンスに従う。出典は各スクリプトと [video/README.md](video/README.md) に記載している。

[![harl models](https://harl.jannchie.com/card/jannchie/models.svg?project=cartographer&range=all&lang=ja)](https://harl.jannchie.com/u/jannchie?project=cartographer)
