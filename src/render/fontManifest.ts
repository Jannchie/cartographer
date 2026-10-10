// 由 scripts/subset-fonts.ts 生成，不要手改。
// 字体文件在 public/fonts/；template 是真实数据模板的增量子集（与固定层同名，按 TEMPLATE_RANGES 的 unicode-range 注册）。

/** cjk：中日文字体（按字表裁剪、有模板层）；template：所属的真实数据模板 */
export type FontFaceSpec = { family: string; file: string; weight: string; style?: string; stretch?: string; cjk?: boolean; template?: string }

export const FONT_FACES: FontFaceSpec[] = [
  { family: 'Noto Serif SC', file: 'noto-serif-sc-400.woff2', weight: '400', cjk: true },
  { family: 'Noto Serif SC', file: 'noto-serif-sc-400-china.woff2', weight: '400', cjk: true, template: 'china' },
  { family: 'Noto Serif SC', file: 'noto-serif-sc-400-earth.woff2', weight: '400', cjk: true, template: 'earth' },
  { family: 'Noto Serif SC', file: 'noto-serif-sc-600.woff2', weight: '600', cjk: true },
  { family: 'Noto Serif SC', file: 'noto-serif-sc-600-china.woff2', weight: '600', cjk: true, template: 'china' },
  { family: 'Noto Serif SC', file: 'noto-serif-sc-600-earth.woff2', weight: '600', cjk: true, template: 'earth' },
  { family: 'Noto Sans SC', file: 'noto-sans-sc-400.woff2', weight: '400', cjk: true },
  { family: 'Noto Sans SC', file: 'noto-sans-sc-400-china.woff2', weight: '400', cjk: true, template: 'china' },
  { family: 'Noto Sans SC', file: 'noto-sans-sc-400-earth.woff2', weight: '400', cjk: true, template: 'earth' },
  { family: 'Noto Sans SC', file: 'noto-sans-sc-600.woff2', weight: '600', cjk: true },
  { family: 'Noto Sans SC', file: 'noto-sans-sc-600-china.woff2', weight: '600', cjk: true, template: 'china' },
  { family: 'Noto Sans SC', file: 'noto-sans-sc-600-earth.woff2', weight: '600', cjk: true, template: 'earth' },
  { family: 'Noto Serif JP', file: 'noto-serif-jp-400.woff2', weight: '400', cjk: true },
  { family: 'Noto Serif JP', file: 'noto-serif-jp-400-china.woff2', weight: '400', cjk: true, template: 'china' },
  { family: 'Noto Serif JP', file: 'noto-serif-jp-400-earth.woff2', weight: '400', cjk: true, template: 'earth' },
  { family: 'Noto Serif JP', file: 'noto-serif-jp-600.woff2', weight: '600', cjk: true },
  { family: 'Noto Serif JP', file: 'noto-serif-jp-600-china.woff2', weight: '600', cjk: true, template: 'china' },
  { family: 'Noto Serif JP', file: 'noto-serif-jp-600-earth.woff2', weight: '600', cjk: true, template: 'earth' },
  { family: 'Noto Sans JP', file: 'noto-sans-jp-400.woff2', weight: '400', cjk: true },
  { family: 'Noto Sans JP', file: 'noto-sans-jp-400-china.woff2', weight: '400', cjk: true, template: 'china' },
  { family: 'Noto Sans JP', file: 'noto-sans-jp-400-earth.woff2', weight: '400', cjk: true, template: 'earth' },
  { family: 'Noto Sans JP', file: 'noto-sans-jp-600.woff2', weight: '600', cjk: true },
  { family: 'Noto Sans JP', file: 'noto-sans-jp-600-china.woff2', weight: '600', cjk: true, template: 'china' },
  { family: 'Noto Sans JP', file: 'noto-sans-jp-600-earth.woff2', weight: '600', cjk: true, template: 'earth' },
  { family: 'Ma Shan Zheng', file: 'ma-shan-zheng.woff2', weight: '400', cjk: true },
  { family: 'Ma Shan Zheng', file: 'ma-shan-zheng-china.woff2', weight: '400', cjk: true, template: 'china' },
  { family: 'Ma Shan Zheng', file: 'ma-shan-zheng-earth.woff2', weight: '400', cjk: true, template: 'earth' },
  { family: 'Cormorant Garamond', file: 'cormorant-garamond-400.woff2', weight: '400' },
  { family: 'Cormorant Garamond', file: 'cormorant-garamond-500.woff2', weight: '500' },
  { family: 'Cormorant Garamond', file: 'cormorant-garamond-600.woff2', weight: '600' },
  { family: 'Cormorant Garamond', file: 'cormorant-garamond-700.woff2', weight: '700' },
  { family: 'Cormorant Garamond', file: 'cormorant-garamond-400-italic.woff2', weight: '400', style: 'italic' },
  { family: 'Cormorant Garamond', file: 'cormorant-garamond-500-italic.woff2', weight: '500', style: 'italic' },
  { family: 'Cormorant Garamond', file: 'cormorant-garamond-600-italic.woff2', weight: '600', style: 'italic' },
  { family: 'IM Fell English', file: 'im-fell-english.woff2', weight: '400' },
  { family: 'IM Fell English', file: 'im-fell-english-italic.woff2', weight: '400', style: 'italic' },
  { family: 'IM Fell English SC', file: 'im-fell-english-sc.woff2', weight: '400' },
  { family: 'Source Sans 3', file: 'source-sans-3-400.woff2', weight: '400' },
  { family: 'Source Sans 3', file: 'source-sans-3-600.woff2', weight: '600' },
  { family: 'Source Sans 3', file: 'source-sans-3-700.woff2', weight: '700' },
  { family: 'Source Sans 3', file: 'source-sans-3-400-italic.woff2', weight: '400', style: 'italic' },
  { family: 'Archivo', file: 'archivo.woff2', weight: '100 900', stretch: '62% 125%' },
]

/** 各模板增量子集的 unicode-range */
export const TEMPLATE_RANGES: Record<string, string> = {
  china: 'U+4EB3,U+4ECF,U+4F96,U+510B,U+5442,U+5733,U+58E9,U+5A41,U+5D11,U+5D17,U+5DBD,U+5DCC,U+5EC8,U+5F35,U+6176,U+62CF,U+63B2,U+64AB,U+694A,U+6960-6961,U+6B3D,U+6CF8,U+6F2F,U+6FEE,U+6FF0,U+700B,U+7018,U+723E,U+746A,U+7562,U+758A,U+7C9B,U+7D39,U+7D8F,U+7DBF,U+839E,U+856A,U+85A9,U+8607,U+862D,U+8862,U+8987,U+8A31,U+8C9D,U+8CC0,U+8CD3,U+8D1B,U+9054,U+9077,U+907C,U+9081,U+912D,U+9132,U+932B,U+939A,U+965D,U+96B4,U+9806,U+9952,U+99D0,U+9D28,U+9D8F,U+9E97',
  earth: 'U+4F8F,U+4FFE,U+53FB,U+5442,U+5A41,U+5CC7,U+5D11,U+5D19,U+5DE3,U+5DFD,U+64AB,U+67FB,U+696F,U+6A3A,U+6C76,U+6C96,U+6CB1,U+6D54,U+6E44,U+6E9D,U+6EC6,U+6F5F,U+6F6F,U+73C0,U+7459,U+757F,U+7620,U+77F6,U+7962,U+79B0,U+7B75,U+7E04,U+8046,U+832F,U+8AF8,U+8BB7,U+8CAF,U+907C,U+90F5,U+9122,U+9131,U+932F,U+93E1,U+9621,U+977C,U+9791,U+9CA8',
}
