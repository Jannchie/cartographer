import '../src/packs/all'
const { generateHistory } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
for (const [culture, seeds] of [['wa', ['azure','kyo','nara','thornwick','umi','miya','isle','hama','coast','minato']], ['western', ['azure','kyo','nara']]] as any)
  for (const seed of seeds) for (const population of [6000, 20000]) for (const coast of [undefined]) {
    const { st } = generateHistory({ ...DEFAULT_SETTLEMENT, seed, population, culture } as any)
    const o: string[] = []
    for (const b of st.buildings) { const k = b.part?.startsWith('umi.haiden') ? 'umi' : b.part === 'goten' ? 'goten' : (b as any).mark?.kind === 'arena' ? 'arena' : (b as any).mark?.kind === 'barracks' && culture === 'western' ? 'barracks' : /gate.sanmon/.test(b.part ?? '') ? 'sanmon' : ''; if (k && !o.some((x) => x.startsWith(k))) o.push(`${k}@${b.poly[0].map((v) => v.toFixed(0))}`) }
    if (o.length) console.log(culture, seed, population, o.join(' '))
  }
