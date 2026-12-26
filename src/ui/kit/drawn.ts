import type { Icon as IconDef } from '@jannchie/icons'
import { h, type FunctionalComponent } from 'vue'
import Icon from './Icon.vue'

const made = new WeakMap<IconDef<string>, FunctionalComponent>()

/** 把一枚图标包成组件，交给组件库的 icon 属性；同一枚图标总是同一个组件，写在模板里也不会每次渲染都重建 */
export function drawn(icon: IconDef<string>): FunctionalComponent {
  let c = made.get(icon)
  if (!c) made.set(icon, (c = () => h(Icon, { icon })))
  return c
}
