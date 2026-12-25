// 列出各部件建筑的位置与朝向的机位：_parts.ts <culture> <pop> <capital 0/1> <正则> <种子…>
import '../src/packs/all'
const { generateHistory } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const { scaleOf } = await import('../src/settlement/scale')
const [culture, pop, cap, re, ...seeds] = process.argv.slice(2)
for (const seed of seeds) {
  const st = generateHistory({ ...DEFAULT_SETTLEMENT, seed, population: +pop, size: scaleOf(+pop).size, culture, capital: cap === '1' } as any).st
  const by: Record<string, any[]> = {}
  for (const b of st.buildings) if (b.part && new RegExp(re).test(b.part)) (by[b.part] ??= []).push(b)
  for (const [k, l] of Object.entries(by)) console.log(seed, k, l.length, l.slice(0, 4).map((b) => { const c = b.poly.reduce((s: number[], p: number[]) => [s[0] + p[0] / b.poly.length, s[1] + p[1] / b.poly.length], [0, 0]); return c.map((x: number) => Math.round(x)).join(',') + '/' + (b.ridge * 57.3).toFixed(0) }).join('  '))
}
