import type { HotSource, HotSourcePreference, HotSourceResult } from './contracts.js'

export const TOPHUB_CATEGORIES = [
  { id: 1, name: '综合' },
  { id: 2, name: '科技' },
  { id: 3, name: '娱乐' },
  { id: 4, name: '社区' },
  { id: 5, name: '购物' },
  { id: 6, name: '财经' },
  { id: 7, name: '开发者' },
  { id: 8, name: '大学' },
  { id: 9, name: '政务' },
  { id: 10, name: '博客专栏' },
  { id: 11, name: '微信公众号' },
  { id: 12, name: '电子报' },
  { id: 13, name: '设计' },
  { id: 0, name: '其他' },
  { id: -1, name: '小工具' }
] as const

export interface TopHubBoard {
  hashid: string
  name: string
  display: string
  domain?: string
  logo?: string
  categoryId?: number
}

export interface TopHubDirectory {
  boards: TopHubBoard[]
  nextPage: number | null
  fetchedAt?: string
}

export interface TopHubState {
  preferences: HotSourcePreference[]
  configured: boolean
  directory: TopHubDirectory
  sources: HotSource[]
  snapshots: HotSourceResult[]
}

export interface TopHubApi {
  state(): Promise<TopHubState>
  saveKey(key: string): Promise<void>
  clearKey(): Promise<void>
  syncPage(restart?: boolean): Promise<TopHubDirectory>
  add(hashid: string): Promise<HotSource>
  remove(sourceId: string): Promise<void>
  refreshOne(sourceId: string): Promise<HotSourceResult>
}
