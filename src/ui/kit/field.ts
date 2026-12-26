import { inject, provide, type InjectionKey } from 'vue'

const KEY: InjectionKey<() => string> = Symbol('field-label')

/** 字段行把自己的名称交给里面的控件，控件用它作读屏名称 */
export const provideFieldLabel = (label: () => string) => provide(KEY, label)
export const useFieldLabel = () => inject(KEY, () => '')
