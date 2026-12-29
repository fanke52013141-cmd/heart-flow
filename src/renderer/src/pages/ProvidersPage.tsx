import { useLeaveGuard } from '../hooks/useLeaveGuard'
import { PageHeader } from '../components/PageHeader'
import { NumberInput } from '../components/NumberInput'
import { ModalBase } from '../components/ModalBase'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  CircleAlert,
  ChevronDown,
  Copy,
  ListPlus,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  X,
  Zap
} from 'lucide-react'
import type {
  ProviderModelKind,
  ProviderPreset,
  SaveProviderModelInput,
  ProviderSummary,
  SaveProviderInput,
  DreaminaLoginInfo,
  DreaminaStatus
} from '../../../shared/contracts'
import type { ToastState } from '../components/Toast'
import { useConfirm } from '../components/useConfirm'
import { FieldError, useFormErrors } from '../components/useFormErrors'
import type { RouteId } from '../components/Layout'
import { errorMessage, isSafeUrl } from '../lib'

interface ProvidersPageProps {
  providers: ProviderSummary[]
  onRefresh(): Promise<void>
  /** 从网关提示横幅跳来时携带的来源页面，配置成功后一键返回 */
  returnTo?: string
  onNavigate?(route: ProvidersPageReturnRoute): void
  showToast(toast: ToastState): void
}

type ProvidersPageReturnRoute = Extract<RouteId, 'accounts' | 'hotspots' | 'topics' | 'frameworks' | 'articles' | 'reviews' | 'layouts' | 'publishing' | 'materials' | 'prompts'>

/** 配置完成后 toast 上「继续去 XX」按钮的文案 */
const RETURN_TO_ACTION_LABEL: Partial<Record<ProvidersPageReturnRoute, string>> = {
  accounts: '继续去账号定位',
  hotspots: '继续去看热点',
  topics: '继续去生成选题',
  frameworks: '继续去做框架',
  articles: '继续去写文章',
  reviews: '继续去评审',
  layouts: '继续去排版',
  publishing: '继续去发布',
  materials: '继续去素材库',
  prompts: '继续去提示词'
}

const emptyForm = (): SaveProviderInput => ({
  displayName: '',
  protocol: 'openai-compatible',
  accessMode: 'api',
  baseUrl: '',
  defaultModel: '',
  enabled: true,
  isRelay: false,
  capabilities: {
    chat: true,
    jsonMode: true,
    streaming: false,
    vision: false,
    image: false
  },
  models: [newModel(true)],
  apiKey: ''
})

function newModel(isDefault = false, kind: ProviderModelKind = 'text'): SaveProviderModelInput {
  return {
    modelId: '',
    displayName: '',
    kind,
    reasoningVariants: [],
    isDefault,
    enabled: true
  }
}

const MODEL_KIND_LABELS: Record<ProviderModelKind, string> = { text: '文本', image: '生图', search: '搜索' }

/** 模型归一化类型：缺省视为文本（旧数据兼容） */
function modelKindOf(model: { kind?: ProviderModelKind }): ProviderModelKind {
  return model.kind === 'image' ? 'image' : model.kind === 'search' ? 'search' : 'text'
}

export function ProvidersPage({
  providers,
  onRefresh,
  returnTo,
  onNavigate,
  showToast
}: ProvidersPageProps): React.JSX.Element {
  const { confirm, ConfirmPortal } = useConfirm()
  const { validate, errorOf, clearError, clearAll, setErrorRef } = useFormErrors<{ displayName: string; baseUrl: string; apiKey: string }>()
  const [presets, setPresets] = useState<ProviderPreset[]>([])
  const [form, setForm] = useState<SaveProviderInput>(emptyForm)
  const [selectedId, setSelectedId] = useState<string>()
  const [topHubSelected, setTopHubSelected] = useState(false)
  const [topHubConfigured, setTopHubConfigured] = useState<boolean>()
  const [topHubKey, setTopHubKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [draftTesting, setDraftTesting] = useState(false)
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [catalogIds, setCatalogIds] = useState<string[]>()
  const modelList = useRef<HTMLDivElement>(null)
  const catalogTrigger = useRef<HTMLButtonElement>(null)
  const [draftStatus, setDraftStatus] = useState<{ ok: boolean; message: string }>()
  /** 模型请求参数的编辑草稿（按模型下标）；保存时才解析成对象，允许中途是半截 JSON */
  const [paramsDrafts, setParamsDrafts] = useState<Record<number, string>>({})
  /** 即梦 CLI：接入状态与 headless 登录（应用不接触 token，登录态由 CLI 持久化） */
  const isCli = !topHubSelected && form.accessMode === 'dreamina-cli'
  const [cliStatus, setCliStatus] = useState<DreaminaStatus | null>(null)
  const [cliChecking, setCliChecking] = useState(false)
  const [cliLoginInfo, setCliLoginInfo] = useState<DreaminaLoginInfo | null>(null)
  const [cliLoggingIn, setCliLoggingIn] = useState(false)

  const paramsTextFor = (index: number, model: SaveProviderModelInput): string => {
    if (paramsDrafts[index] !== undefined) return paramsDrafts[index]
    return model.params && Object.keys(model.params).length ? JSON.stringify(model.params, null, 2) : ''
  }

  // 表单基线：记录最近一次「载入/保存」的表单快照。密钥与模型配置填写成本高，
  // 切换供应商 / 选预设 / 新建空白前若未保存，必须先确认而不是静默丢弃
  const formBaseline = useRef(JSON.stringify(emptyForm()))
  const formDirty = topHubSelected ? Boolean(topHubKey.trim())
    : JSON.stringify(form) !== formBaseline.current || Object.keys(paramsDrafts).length > 0
  useLeaveGuard(formDirty, () => guardUnsavedForm('离开此页'))
  const guardUnsavedForm = async (action: string): Promise<boolean> => {
    if (saving || draftTesting || catalogLoading) return false
    if (!formDirty) return true
    return confirm({ title: '有未保存的修改', message: `当前连接的修改还没保存，${action}会丢弃这些修改。`, danger: true, confirmLabel: '丢弃并继续' })
  }

  useEffect(() => {
    void window.moliu.providers.presets().then(setPresets)
  }, [])

  useEffect(() => {
    if (!topHubSelected) return
    let closed = false
    void window.moliu.topHub.state().then(state => {
      if (!closed) setTopHubConfigured(current => current ?? state.configured)
    }).catch(error => {
      if (!closed) showToast({ type: 'error', message: errorMessage(error) })
    })
    return () => { closed = true }
  }, [topHubSelected, showToast])

  const refreshCliStatus = useCallback(async (): Promise<void> => {
    setCliChecking(true)
    try {
      setCliStatus(await window.moliu.dreamina.status())
    } catch (error) {
      showToast({ type: 'warning', message: `即梦 CLI 状态获取失败：${errorMessage(error)}` })
    } finally {
      setCliChecking(false)
    }
  }, [showToast])

  // 选中即梦供应商时自动检测；登录发起后每 2.5s 轮询直到拿到登录态
  useEffect(() => {
    if (isCli) void refreshCliStatus()
  }, [isCli, refreshCliStatus])
  useEffect(() => {
    if (!isCli || !cliLoginInfo || cliStatus?.loggedIn) return
    const timer = setInterval(() => {
      void window.moliu.dreamina.status().then(setCliStatus).catch(() => undefined)
    }, 2_500)
    return () => clearInterval(timer)
  }, [isCli, cliLoginInfo, cliStatus?.loggedIn])

  async function copyCliHelp(): Promise<void> {
    try {
      await navigator.clipboard.writeText(cliStatus?.message || '即梦暂无法连接。请检查本机即梦 CLI 是否已安装，然后重新打开模型配置检测。')
      showToast({ type: 'success', message: '已复制说明' })
    } catch (error) {
      showToast({ type: 'error', message: errorMessage(error) })
    }
  }

  async function startCliLogin(): Promise<void> {
    setCliLoggingIn(true)
    try {
      setCliLoginInfo(await window.moliu.dreamina.login())
    } catch (error) {
      showToast({ type: 'error', message: errorMessage(error) })
    } finally {
      setCliLoggingIn(false)
    }
  }

  const selected = useMemo(
    () => providers.find((provider) => provider.id === selectedId),
    [providers, selectedId]
  )

  async function chooseProvider(provider: ProviderSummary): Promise<void> {
    if (!topHubSelected && provider.id === selectedId) return
    if (!(await guardUnsavedForm('切换到其他供应商'))) return
    setTopHubSelected(false)
    setTopHubKey('')
    loadProviderIntoForm(provider)
  }

  async function chooseTopHub(): Promise<void> {
    if (topHubSelected || !(await guardUnsavedForm('切换到 TOPHUB'))) return
    setTopHubConfigured(undefined)
    setTopHubSelected(true)
  }

  async function updateTopHubKey(clear = false): Promise<void> {
    if (saving || (!clear && !topHubKey.trim())) return
    if (clear && !(await confirm({
      title: '清除 TOPHUB API Key？',
      message: '重新配置密钥后才能继续同步目录和刷新榜单。',
      danger: true,
      confirmLabel: '清除密钥'
    }))) return
    setSaving(true)
    try {
      if (clear) await window.moliu.topHub.clearKey()
      else await window.moliu.topHub.saveKey(topHubKey.trim())
      setTopHubKey('')
      setTopHubConfigured(!clear)
      showToast({ type: 'success', message: clear ? 'TOPHUB 密钥已清除' : 'TOPHUB 密钥已加密保存' })
    } catch (error) {
      showToast({ type: 'error', message: errorMessage(error) })
    } finally {
      setSaving(false)
    }
  }

  function loadProviderIntoForm(provider: ProviderSummary): void {
    clearAll()
    setSelectedId(provider.id)
    setDraftStatus(undefined)
    setParamsDrafts({})
    const next: SaveProviderInput = {
      id: provider.id,
      displayName: provider.displayName,
      protocol: provider.protocol,
      accessMode: provider.accessMode === 'dreamina-cli' ? 'dreamina-cli' : 'api',
      baseUrl: provider.baseUrl,
      defaultModel: provider.defaultModel,
      enabled: provider.enabled,
      isRelay: provider.isRelay,
      capabilities: provider.capabilities,
      models: provider.models.map((model) => ({
        id: model.id,
        modelId: model.modelId,
        displayName: model.displayName,
        kind: modelKindOf(model),
        contextLimit: model.contextLimit,
        outputLimit: model.outputLimit,
        reasoningVariants: model.reasoningVariants,
        params: model.params,
        pricePerImage: model.pricePerImage,
        isDefault: model.isDefault,
        enabled: model.enabled
      })),
      apiKey: '',
      expectedUpdatedAt: provider.updatedAt
    }
    setForm(next)
    formBaseline.current = JSON.stringify(next)
  }

  async function choosePreset(preset: ProviderPreset): Promise<void> {
    if (!(await guardUnsavedForm('选择预设'))) return
    clearAll()
    setSelectedId(undefined)
    setDraftStatus(undefined)
    setParamsDrafts({})
    const next: SaveProviderInput = {
      ...emptyForm(),
      displayName: preset.displayName,
      accessMode: preset.accessMode ?? 'api',
      baseUrl: preset.baseUrl,
      defaultModel: preset.defaultModel,
      isRelay: preset.id === 'relay',
      capabilities: preset.capabilities,
      models: preset.models?.length
        ? preset.models.map((model, index) => ({
          modelId: model.modelId,
          displayName: model.displayName,
          kind: model.kind,
          reasoningVariants: [],
          isDefault: model.isDefault ?? index === 0,
          enabled: true
        }))
        : [{
          modelId: preset.defaultModel,
          displayName: preset.defaultModel,
          kind: preset.modelKind ?? 'text',
          reasoningVariants: [],
          params: preset.modelParams,
          isDefault: true,
          enabled: true
        }]
    }
    setForm(next)
    formBaseline.current = JSON.stringify(next)
  }

  async function discoverModels(): Promise<void> {
    if (saving || draftTesting || catalogLoading || isCli) return
    const valid = validate(
      { displayName: form.displayName, baseUrl: form.baseUrl, apiKey: form.apiKey ?? '' },
      {
        baseUrl: value => isSafeUrl(value.trim()) ? null : '请先填写有效的接口地址',
        apiKey: value => value.trim() || selected?.hasApiKey ? null : '请先填写访问密钥'
      }
    )
    if (!valid) return
    setCatalogLoading(true)
    setDraftStatus(undefined)
    try {
      const result = await window.moliu.providers.listModels({
        id: form.id,
        baseUrl: form.baseUrl.trim(),
        apiKey: form.apiKey?.trim() || undefined
      })
      const existingIds = new Set(form.models.map(model => model.modelId.trim()))
      const available = result.modelIds.filter(id => !existingIds.has(id))
      const summary = result.modelIds.length
        ? `读取到 ${result.modelIds.length} 个模型 · ${result.latencyMs}ms`
        : '连接成功，供应商返回了空模型列表'
      setDraftStatus({ ok: true, message: result.modelIds.length && !available.length ? summary + ' · 都已添加' : summary })
      if (available.length) setCatalogIds(available)
    } catch (error) {
      setDraftStatus({ ok: false, message: errorMessage(error) })
    } finally {
      setCatalogLoading(false)
    }
  }

  function focusModel(index: number): void {
    requestAnimationFrame(() => {
      const input = modelList.current?.querySelectorAll<HTMLInputElement>('input[name="modelId"]')[index]
      input?.focus()
    })
  }

  function addCatalogModels(ids: string[], kind: ProviderModelKind): void {
    const first = form.models[0]
    const blankStarter = form.models.length === 1 && first &&
      !paramsDrafts[0]?.trim() && JSON.stringify(first) === JSON.stringify(newModel(true, modelKindOf(first)))
    const existing = blankStarter ? [] : form.models
    const existingIds = new Set(existing.map(model => model.modelId.trim()))
    const needsDefault = !existing.some(model => modelKindOf(model) === kind && model.enabled && model.isDefault)
    const imported = ids.filter(id => !existingIds.has(id)).map((modelId, index) => ({
      ...newModel(needsDefault && index === 0, kind),
      modelId,
      displayName: modelId.slice(0, 120)
    }))
    const models = [...existing, ...imported]
    setForm({ ...form, models, defaultModel: models.find(model => model.isDefault)?.modelId ?? '' })
    if (blankStarter) setParamsDrafts({})
    setCatalogIds(undefined)
    focusModel(existing.length)
  }

  /** 保存前先测试：文本 / 生图 / 搜索端点与即梦 CLI 各自探测（挂了哪类就测哪类） */
  async function testDraft(): Promise<boolean> {
    if (isCli) {
      setDraftTesting(true)
      setDraftStatus({ ok: true, message: '正在检测即梦 CLI…' })
      try {
        const result = await window.moliu.providers.testDraft({
          id: form.id,
          baseUrl: '',
          model: form.models.find((model) => model.isDefault && model.modelId.trim())?.modelId,
          mode: 'cli'
        })
        setDraftStatus({ ok: true, message: `${result.message} · ${result.latencyMs}ms` })
        void refreshCliStatus()
        return true
      } catch (error) {
        setDraftStatus({ ok: false, message: errorMessage(error) })
        return false
      } finally {
        setDraftTesting(false)
      }
    }
    if (!form.baseUrl.trim()) {
      setDraftStatus({ ok: false, message: '请先填写接口地址' })
      return false
    }
    if (!form.apiKey?.trim() && !(form.id && selected?.hasApiKey)) {
      setDraftStatus({ ok: false, message: '请先填写访问密钥' })
      return false
    }
    const enabled = form.models.filter((model) => model.enabled && model.modelId.trim())
    const textModel = enabled.find((model) => modelKindOf(model) === 'text' && model.isDefault)
      ?? enabled.find((model) => modelKindOf(model) === 'text')
    const imageModel = enabled.find((model) => modelKindOf(model) === 'image' && model.isDefault)
      ?? enabled.find((model) => modelKindOf(model) === 'image')
    const searchModel = enabled.find((model) => modelKindOf(model) === 'search' && model.isDefault)
      ?? enabled.find((model) => modelKindOf(model) === 'search')
    if (!textModel && !imageModel && !searchModel) {
      setDraftStatus({ ok: false, message: '请至少填写一个模型标识' })
      return false
    }
    setDraftTesting(true)
    setDraftStatus({ ok: true, message: '正在测试连接…' })
    try {
      const notes: string[] = []
      if (textModel) {
        const result = await window.moliu.providers.testDraft({
          id: form.id,
          baseUrl: form.baseUrl.trim(),
          apiKey: form.apiKey?.trim() || undefined,
          model: textModel.modelId.trim(),
          mode: 'chat'
        })
        notes.push(`文本 ${result.model} · ${result.latencyMs}ms`)
      }
      if (imageModel) {
        const result = await window.moliu.providers.testDraft({
          id: form.id,
          baseUrl: form.baseUrl.trim(),
          apiKey: form.apiKey?.trim() || undefined,
          model: imageModel.modelId.trim(),
          mode: 'image'
        })
        notes.push(`生图端点可达 · ${result.latencyMs}ms`)
      }
      if (searchModel) {
        const result = await window.moliu.providers.testDraft({
          id: form.id,
          baseUrl: form.baseUrl.trim(),
          apiKey: form.apiKey?.trim() || undefined,
          model: searchModel.modelId.trim(),
          mode: 'search'
        })
        notes.push(`搜索端点可用 · ${result.latencyMs}ms`)
      }
      setDraftStatus({ ok: true, message: `连接成功 · ${notes.join('；')}` })
      return true
    } catch (error) {
      setDraftStatus({ ok: false, message: errorMessage(error) })
      return false
    } finally {
      setDraftTesting(false)
    }
  }

  async function save(): Promise<void> {
    let models: SaveProviderModelInput[]
    try {
      models = form.models.map((model, index) => {
        const text = paramsTextFor(index, model).trim()
        let params: Record<string, unknown> | undefined
        if (text) {
          const parsed = JSON.parse(text) as unknown
          if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            throw new Error(`第 ${index + 1} 个模型的请求参数必须是 JSON 对象`)
          }
          params = parsed as Record<string, unknown>
        }
        return {
          ...model,
          modelId: model.modelId.trim(),
          displayName: model.displayName.trim(),
          contextLimit: normalizeOptionalNumber(model.contextLimit),
          outputLimit: normalizeOptionalNumber(model.outputLimit),
          params
        }
      })
    } catch (error) {
      showToast({ type: 'error', message: `请求参数不是合法 JSON：${errorMessage(error)}` })
      return
    }
    const enabledModels = models.filter((model) => model.enabled)
    const textDefault = enabledModels.find((model) => modelKindOf(model) === 'text' && model.isDefault)
    const imageDefault = enabledModels.find((model) => modelKindOf(model) === 'image' && model.isDefault)
    const searchDefault = enabledModels.find((model) => modelKindOf(model) === 'search' && model.isDefault)
    const valid = validate(
      { displayName: form.displayName, baseUrl: form.baseUrl, apiKey: form.apiKey ?? '' },
      {
        displayName: (value) => value.trim() ? null : '请填写连接显示名称',
        baseUrl: (value) => isCli ? null : !value.trim() ? '请填写接口地址' : isSafeUrl(value) ? null : '接口地址必须是有效的网址',
        apiKey: (value) => !form.id && !value.trim() && !isCli ? '首次创建时需要填写密钥' : null
      }
    )
    if (!valid) return
    if (!models.length || models.some((model) => !model.modelId || !model.displayName)) {
      showToast({ type: 'error', message: '每个模型都需要填写别名和模型标识' })
      return
    }
    if (!enabledModels.length) {
      showToast({ type: 'error', message: '请至少启用一个模型' })
      return
    }
    // 每类模型各自需要默认：纯生图（无文本模型）或纯文本供应商都合法
    if (enabledModels.some((model) => modelKindOf(model) === 'text') && !textDefault) {
      showToast({ type: 'error', message: '请为文本模型指定一个默认' })
      return
    }
    if (enabledModels.some((model) => modelKindOf(model) === 'image') && !imageDefault) {
      showToast({ type: 'error', message: '请为生图模型指定一个默认' })
      return
    }
    if (enabledModels.some((model) => modelKindOf(model) === 'search') && !searchDefault) {
      showToast({ type: 'error', message: '请为搜索模型指定一个默认' })
      return
    }
    if (new Set(models.map((model) => model.modelId)).size !== models.length) {
      showToast({ type: 'error', message: '同一连接内的模型标识不能重复' })
      return
    }

    if (saving || draftTesting || catalogLoading) return
    setSaving(true)
    try {
      const saved = await window.moliu.providers.testAndSave({
        ...form,
        enabled: true,
        models,
        defaultModel: (textDefault ?? imageDefault ?? searchDefault)!.modelId,
        // chat/image 能力由模型类型派生，避免「勾了能力但没有对应类型模型」的矛盾配置
        capabilities: {
          ...form.capabilities,
          chat: Boolean(textDefault),
          image: Boolean(imageDefault)
        },
        accessMode: isCli ? 'dreamina-cli' : 'api',
        apiKey: isCli ? undefined : form.apiKey?.trim() || undefined
      })
      loadProviderIntoForm(saved)
      await onRefresh().catch(error => showToast({ type: 'warning', message: `配置已保存，列表刷新失败：${errorMessage(error)}` }))
      // 保存后停留在本页：用户需要亲眼看到「已验证」状态确认配置生效；
      // 带 returnTo 时改为 toast 上的「继续去 XX」按钮，由用户决定何时回去
      const continueLabel = RETURN_TO_ACTION_LABEL[returnTo as ProvidersPageReturnRoute]
      if (returnTo && onNavigate && returnTo !== 'providers' && continueLabel) {
        showToast({
          type: 'success',
          message: '测试通过，供应商配置已加密保存',
          action: { label: continueLabel, onClick: () => onNavigate(returnTo as ProvidersPageReturnRoute) }
        })
      } else {
        showToast({ type: 'success', message: '测试通过，供应商配置已加密保存' })
      }
    } catch (error) {
      showToast({ type: 'error', message: errorMessage(error) })
    } finally {
      setSaving(false)
    }
  }

  async function remove(): Promise<void> {
    if (!selected || !(await confirm({
      title: `删除供应商“${selected.displayName}”？`,
      message: '加密密钥也会一并删除。此操作不可撤销。',
      danger: true,
      confirmLabel: '删除'
    }))) {
      return
    }
    try {
      await window.moliu.providers.remove(selected.id)
      setSelectedId(undefined)
      const next = emptyForm()
      setForm(next)
      setParamsDrafts({})
      formBaseline.current = JSON.stringify(next)
      await onRefresh()
      showToast({ type: 'success', message: '供应商已删除' })
    } catch (error) {
      showToast({ type: 'error', message: errorMessage(error) })
    }
  }

  /**
   * 更新单个模型。默认互斥只作用于同类型模型；切换类型时修复两类的默认：
   * 同类出现两个默认保留被操作的那个，某类失去默认则提升该类第一个启用模型。
   */
  function updateModel(index: number, patch: Partial<SaveProviderModelInput>): void {
    setForm((current) => {
      const target = current.models[index]
      if (!target) return current
      const oldKind = modelKindOf(target)
      const nextKind = patch.kind ? modelKindOf(patch) : oldKind
      const models = current.models.map((model, modelIndex) => modelIndex === index
        ? { ...model, ...patch, ...(patch.isDefault ? { enabled: true } : {}) }
        : model)
      if (patch.isDefault || nextKind !== oldKind) {
        for (const kind of ['text', 'image', 'search'] as const) {
          const defaults = models
            .map((model, modelIndex) => ({ model, modelIndex }))
            .filter(({ model }) => modelKindOf(model) === kind && model.isDefault)
          if (defaults.length > 1) {
            const keep = defaults.find(({ modelIndex }) => modelIndex === index) ?? defaults[0]
            for (const entry of defaults) {
              if (entry.modelIndex !== keep.modelIndex) models[entry.modelIndex] = { ...entry.model, isDefault: false }
            }
          } else if (defaults.length === 0) {
            const candidate = models
              .map((model, modelIndex) => ({ model, modelIndex }))
              .find(({ model, modelIndex }) => modelKindOf(model) === kind && model.enabled && modelIndex !== index)
            if (candidate) models[candidate.modelIndex] = { ...candidate.model, isDefault: true }
          }
        }
      }
      const defaultModel = models.find((model) => model.isDefault)?.modelId ?? ''
      return { ...current, models, defaultModel }
    })
  }

  function removeModel(index: number): void {
    if (form.models.length === 1) return
    setParamsDrafts(current => Object.fromEntries(Object.entries(current).flatMap(([key, value]) => {
      const position = Number(key)
      return position === index ? [] : [[position > index ? position - 1 : position, value]]
    })))
    setForm((current) => {
      const removed = current.models[index]
      const removedWasDefault = removed?.isDefault
      const removedKind = removed ? modelKindOf(removed) : 'text'
      const models = current.models.filter((_, modelIndex) => modelIndex !== index)
      // 默认被删后由同类型的第一个启用模型接任，不影响另一类的默认
      if (removedWasDefault) {
        const successorIndex = models.findIndex((model) => modelKindOf(model) === removedKind && model.enabled)
        if (successorIndex >= 0) models[successorIndex] = { ...models[successorIndex], isDefault: true }
      }
      return {
        ...current,
        models,
        defaultModel: models.find((model) => model.isDefault)?.modelId ?? ''
      }
    })
  }

  return (
    <div className="page providers-page">
      <PageHeader
        title="模型配置"
        actions={<>
          <button
            className="button secondary"
            onClick={() => void (async () => {
              if (!(await guardUnsavedForm('新增配置'))) return
              setTopHubSelected(false)
              setTopHubKey('')
              setSelectedId(undefined)
              clearAll()
              setDraftStatus(undefined)
              const next = emptyForm()
              setForm(next)
              setParamsDrafts({})
              formBaseline.current = JSON.stringify(next)
            })()}
          >
            <Plus size={16} />新增配置
          </button>
        </>}
      />

      <section className="provider-layout page-workspace">
        <div className="provider-list-column">
          <div className="section-heading">
            <div><h3>供应商与服务</h3></div>
          </div>

          <div className="provider-list">
            {providers.map(provider => {
              const active = !topHubSelected && selectedId === provider.id
              return (
                <article key={provider.id} className={`provider-card ${active ? 'selected' : ''}`}>
                  <button type="button" className="provider-select" aria-pressed={active} onClick={() => void chooseProvider(provider)}>
                    <strong title={provider.displayName}>{provider.displayName}</strong>
                  </button>
                </article>
              )
            })}
            <article className={`provider-card ${topHubSelected ? 'selected' : ''}`}>
              <button type="button" className="provider-select" aria-pressed={topHubSelected} onClick={() => void chooseTopHub()}>
                <strong>TOPHUB</strong>
              </button>
            </article>
          </div>
        </div>

        {topHubSelected ? <form className="panel provider-editor" aria-labelledby="tophub-config-title" onSubmit={event => {
          event.preventDefault()
          void updateTopHubKey()
        }}>
          <div className="section-heading">
            <h3 id="tophub-config-title">TOPHUB</h3>
            {topHubConfigured !== undefined && <span role="status" className={`status-pill ${topHubConfigured ? 'success' : 'muted'}`}>
              {topHubConfigured ? '已配置' : '未配置'}
            </span>}
          </div>

          <label className="field">
            <span>API Key</span>
            <input type="password" name="topHubApiKey" autoComplete="off" spellCheck={false}
              value={topHubKey} placeholder={topHubConfigured ? '••••••••••••••••' : undefined}
              disabled={saving} onChange={event => setTopHubKey(event.target.value)} />
          </label>

          <div className="editor-footer">
            <div className="editor-footer-actions">
              {topHubConfigured && <button type="button" className="button secondary" disabled={saving}
                onClick={() => void updateTopHubKey(true)}>清除密钥</button>}
              <button type="submit" className="button primary" disabled={saving || !topHubKey.trim()}>
                <ShieldCheck size={16} aria-hidden="true" />保存密钥
              </button>
            </div>
          </div>
        </form> : <fieldset disabled={saving || draftTesting || catalogLoading} className="panel provider-editor">
          <div className="section-heading">
            <div>
              
              <h3>{form.id ? '编辑连接' : '新建连接'}</h3>
            </div>
            {form.id && (
              <button className="icon-button danger-text" onClick={() => void remove()} title="删除" aria-label="删除">
                <Trash2 size={20} />
              </button>
            )}
          </div>

          {presets.length > 0 && (
            <div className="provider-presets">
              <div className="preset-grid" role="group" aria-label="服务商">
                {presets.map((preset) => (
                  <button key={preset.id} className="preset-chip" aria-pressed={!form.id && form.displayName === preset.displayName && form.baseUrl === preset.baseUrl && form.defaultModel === preset.defaultModel} onClick={() => choosePreset(preset)}>
                    {preset.displayName}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="form-grid">
            <label className={`field full ${errorOf('displayName') ? 'has-error' : ''}`}>
              <span>显示名称</span>
              <input
                name="displayName"
                autoComplete="off"
                ref={setErrorRef('displayName')}
                value={form.displayName}
                onChange={(event) => { setForm({ ...form, displayName: event.target.value }); clearError('displayName') }}
                placeholder="例如：DeepSeek 主账号…"
              />
              <FieldError message={errorOf('displayName')} />
            </label>
            {isCli ? (
              <div className="cli-access-panel">
                <div className="cli-access-copy">
                  <strong>即梦</strong>
                  <p className="micro-copy">
                    {cliChecking ? '检测中…' : cliStatus?.loggedIn ? '已连接' : cliStatus?.installed && cliLoginInfo ? '等待授权' : cliStatus?.installed ? '待登录' : '暂无法连接'}
                  </p>
                </div>
                <div className="cli-access-actions">
                  {!cliChecking && !cliStatus?.installed && (
                    <button className="button secondary compact" onClick={() => void copyCliHelp()}>
                      <Copy size={16} />复制说明
                    </button>
                  )}
                  {cliStatus?.installed && !cliStatus.loggedIn && (
                    <button className="button primary compact" disabled={cliLoggingIn} onClick={() => void startCliLogin()}>
                      登录即梦
                    </button>
                  )}
                  {cliStatus?.installed && cliLoginInfo && !cliStatus.loggedIn && isSafeUrl(cliLoginInfo.authUrl) && (
                    <a className="button secondary compact" href={cliLoginInfo.authUrl} target="_blank" rel="noreferrer">打开授权页</a>
                  )}
                </div>
              </div>
            ) : (
              <>
                <label className={`field full provider-url ${errorOf('baseUrl') ? 'has-error' : ''}`}>
                  <span>接口地址</span>
                  <input
                    type="url"
                    inputMode="url"
                    name="baseUrl"
                    autoComplete="off"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    ref={setErrorRef('baseUrl')}
                    value={form.baseUrl}
                    onChange={(event) => { setForm({ ...form, baseUrl: event.target.value }); clearError('baseUrl') }}
                    placeholder="https://api.example.com/v1…"
                  />
                  <FieldError message={errorOf('baseUrl')} />
                </label>
                {form.baseUrl && <button type="button" className="text-button provider-url-copy" onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(form.baseUrl)
                    showToast({ type: 'success', message: '已复制接口地址' })
                  } catch { showToast({ type: 'error', message: '复制失败，请手动复制接口地址' }) }
                }}>复制接口地址</button>}
                <label className={`field full ${errorOf('apiKey') ? 'has-error' : ''}`}>
                  <span>访问密钥 {form.id && <em>留空表示不修改</em>}</span>
                  <input
                    type="password"
                    name="apiKey"
                    autoComplete="off"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    ref={setErrorRef('apiKey')}
                    value={form.apiKey ?? ''}
                    onChange={(event) => { setForm({ ...form, apiKey: event.target.value }); clearError('apiKey') }}
                    placeholder={form.id && selected?.hasApiKey ? '••••••••••••••••' : 'sk-…'}
                  />
                  <FieldError message={errorOf('apiKey')} />
                </label>
              </>
            )}
          </div>

          <section className="model-catalog">
            <div className="model-catalog-heading">
              <h4>模型</h4>
              <div className="model-catalog-actions">
                {!isCli && !form.models.every(model => modelKindOf(model) === 'search') &&
                  <button ref={catalogTrigger} type="button" className="button secondary compact" onClick={() => void discoverModels()}>
                    <ListPlus size={16} aria-hidden="true" />{catalogLoading ? '读取中…' : '测试并拉取模型'}
                  </button>}
                <button type="button" className="button secondary compact" onClick={() => {
                  setForm(current => ({ ...current, models: [...current.models, newModel(false)] }))
                  focusModel(form.models.length)
                }}>
                  <Plus size={16} aria-hidden="true" />添加模型
                </button>
              </div>
            </div>
            <div className="model-editor-list" ref={modelList}>
              {form.models.map((model, index) => (
                <article className="model-editor-card" key={model.id ?? `new-${index}`}>
                  <div className="model-editor-topline">
                    <label className="default-model-radio">
                      <input
                        type="radio"
                        name={`default-model-${modelKindOf(model)}`}
                        autoComplete="off"
                        checked={model.isDefault}
                        onChange={() => updateModel(index, { isDefault: true })}
                      />
                      <span>{model.isDefault ? (modelKindOf(model) === 'text' ? '文本默认' : modelKindOf(model) === 'image' ? '生图默认' : '搜索默认') : '设为默认'}</span>
                    </label>
                    <div className="model-kind-picker" role="group" aria-label={`第 ${index + 1} 个模型的类型`}>
                      {(['text', 'image', 'search'] as const).map(kind => (
                        <label key={kind}>
                          <input type="radio" name={`model-kind-${index}`} checked={modelKindOf(model) === kind}
                            onChange={() => updateModel(index, { kind })} />
                          {MODEL_KIND_LABELS[kind]}
                        </label>
                      ))}
                    </div>
                    <label className="model-enabled">
                      <input
                        type="checkbox"
                        name="modelEnabled"
                        autoComplete="off"
                        checked={model.enabled}
                        onChange={(event) => updateModel(index, { enabled: event.target.checked })}
                      />
                      启用
                    </label>
                    <button
                      className="icon-button danger-text"
                      disabled={form.models.length === 1}
                      onClick={() => removeModel(index)}
                      title="移除模型"
                      aria-label="移除模型"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                  <div className="model-primary-fields">
                    <label className="field">
                      <span>显示别名</span>
                      <input
                        name="modelDisplayName"
                        autoComplete="off"
                        value={model.displayName}
                        onChange={(event) => updateModel(index, { displayName: event.target.value })}
                        placeholder="GPT-5.4 Mini…"
                      />
                    </label>
                    <label className="field">
                      <span>模型标识</span>
                      <input
                        name="modelId"
                        autoComplete="off"
                        spellCheck={false}
                        autoCapitalize="off"
                        autoCorrect="off"
                        value={model.modelId}
                        onChange={(event) => updateModel(index, { modelId: event.target.value })}
                        placeholder="gpt-4o / deepseek-chat / doubao-pro"
                        aria-label="模型标识"
                      />
                    </label>
                  </div>
                  <details className="model-advanced-fields">
                    <summary><ChevronDown size={14} aria-hidden="true" />高级参数</summary>
                    <div className="model-limit-fields">
                      <label className="field">
                        <span>上下文上限</span>
                        <NumberInput
                          inputMode="numeric"
                          name="contextLimit"
                          autoComplete="off"
                          min="1"
                          value={model.contextLimit ?? ''}
                          onChange={(event) => updateModel(index, {
                            contextLimit: event.target.value ? Number(event.target.value) : undefined
                          })}
                          placeholder="400000…"
                        />
                      </label>
                      <label className="field">
                        <span>输出上限</span>
                        <NumberInput
                          inputMode="numeric"
                          name="outputLimit"
                          autoComplete="off"
                          min="1"
                          value={model.outputLimit ?? ''}
                          onChange={(event) => updateModel(index, {
                            outputLimit: event.target.value ? Number(event.target.value) : undefined
                          })}
                          placeholder="128000…"
                        />
                      </label>
                    </div>
                    <div className="model-advanced-grid">
                      <label className="field">
                        <span>推理档位</span>
                        <input
                          name="reasoningVariants"
                          autoComplete="off"
                          spellCheck={false}
                          autoCapitalize="off"
                          autoCorrect="off"
                          value={model.reasoningVariants.join(', ')}
                          onChange={(event) => updateModel(index, {
                            reasoningVariants: event.target.value
                              .split(',')
                              .map((item) => item.trim())
                              .filter(Boolean)
                          })}
                          placeholder="low, medium, high…"
                        />
                      </label>
                      <label className="field">
                        <span>单张成本（USD）</span>
                        <NumberInput
                          inputMode="decimal"
                          name="pricePerImage"
                          autoComplete="off"
                          min="0"
                          step="0.0001"
                          value={model.pricePerImage ?? ''}
                          onChange={(event) => updateModel(index, {
                            pricePerImage: event.target.value ? Number(event.target.value) : undefined
                          })}
                          placeholder="0.02…"
                        />
                      </label>
                    </div>
                    <label className="field full">
                      <span>请求参数</span>
                      <textarea
                        name="modelParams"
                        autoComplete="off"
                        spellCheck={false}
                        rows={2}
                        value={paramsTextFor(index, model)}
                        onChange={(event) => setParamsDrafts((current) => ({ ...current, [index]: event.target.value }))}
                        placeholder='{"thinking":{"type":"disabled"}}'
                      />
                    </label>
                  </details>
                </article>
              ))}
            </div>
          </section>

          <div className="capability-row" role="group" aria-label="结构化输出"
            title="模型接口支持 JSON 模式时，向接口请求 JSON 格式。">
            <strong>结构化输出</strong>
            {[true, false].map(jsonMode => (
              <label className="model-enabled" key={String(jsonMode)}>
                <input type="radio" name="jsonMode" checked={form.capabilities.jsonMode === jsonMode}
                  onChange={() => setForm(current => ({ ...current, capabilities: { ...current.capabilities, jsonMode } }))} />
                {jsonMode ? '启用 JSON 模式' : '使用普通输出'}
              </label>
            ))}
          </div>

          <div className="editor-footer">
            <span role="status" className={`inline-security draft-status ${draftStatus ? (draftStatus.ok ? 'ok' : 'error') : ''}`}>
              {draftStatus
                ? draftStatus.ok
                  ? <><CheckCircle2 size={16} />{draftStatus.message}</>
                  : <><CircleAlert size={16} />{draftStatus.message}</>
                : null}
            </span>
            <div className="editor-footer-actions">
              <button
                className="button secondary"
                disabled={draftTesting || saving}
                onClick={() => void testDraft()}
              >
                {draftTesting ? <span className="spinner tiny" /> : <Zap size={16} />}
                {draftTesting ? '验证中…' : isCli ? '检测本机 CLI' : '验证模型能力'}
              </button>
              <button
                className="button primary"
                disabled={saving || draftTesting}
                onClick={() => void save()}
              >
                {saving || draftTesting ? <span className="spinner tiny" /> : <ShieldCheck size={16} />}
                {saving ? '保存中' : draftTesting ? '测试中' : '测试并加密保存'}
              </button>
            </div>
          </div>
        </fieldset>}
      </section>

      {catalogIds && <ProviderModelPicker
        ids={catalogIds}
        initialKind={modelKindOf(form.models.find(model => model.enabled) ?? {})}
        onAdd={addCatalogModels}
        onClose={() => {
          setCatalogIds(undefined)
          requestAnimationFrame(() => catalogTrigger.current?.focus())
        }}
      />}
      {ConfirmPortal}
    </div>
  )
}

function normalizeOptionalNumber(value: number | undefined): number | undefined {
  return value && Number.isSafeInteger(value) && value > 0 ? value : undefined
}
interface ProviderModelPickerProps {
  ids: string[]
  initialKind: ProviderModelKind
  onAdd(ids: string[], kind: ProviderModelKind): void
  onClose(): void
}

function ProviderModelPicker({ ids, initialKind, onAdd, onClose }: ProviderModelPickerProps): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState(initialKind)
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const list = useRef<HTMLDivElement>(null)
  const pageSize = 50
  const keyword = query.trim().toLocaleLowerCase()
  const matches = ids.filter(id => id.toLocaleLowerCase().includes(keyword))
  const totalPages = Math.max(1, Math.ceil(matches.length / pageSize))
  const visible = matches.slice(page * pageSize, (page + 1) * pageSize)

  useEffect(() => { list.current?.scrollTo(0, 0) }, [page, query])

  return <ModalBase open onClose={onClose} titleId="provider-model-picker-title" scrollBody className="provider-model-picker">
    <header>
      <h2 id="provider-model-picker-title">选择模型</h2>
      <button type="button" className="icon-button" aria-label="关闭" onClick={onClose}><X size={18} aria-hidden="true" /></button>
    </header>
    <div className="provider-model-picker-toolbar">
      <label className="search-field">
        <Search size={16} aria-hidden="true" />
        <input type="search" value={query} aria-label="搜索模型标识" placeholder="搜索模型标识" data-autofocus
          onChange={event => { setQuery(event.target.value); setPage(0) }} />
      </label>
      <label className="field provider-model-picker-kind">
        <span>模型类型</span>
        <select value={kind} onChange={event => setKind(event.target.value as ProviderModelKind)}>
          {Object.entries(MODEL_KIND_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
    </div>
    <div className="provider-model-picker-list" ref={list} role="group" aria-label="可添加的模型">
      {visible.map(id => <label className="provider-model-option" key={id}>
        <input type="checkbox" checked={selected.has(id)} onChange={event => {
          const checked = event.target.checked
          setSelected(current => {
            const next = new Set(current)
            if (checked) next.add(id)
            else next.delete(id)
            return next
          })
        }} />
        <span>{id}</span>
      </label>)}
      {!visible.length && <p className="micro-copy">没有匹配的模型。</p>}
    </div>
    {totalPages > 1 && <div className="provider-model-picker-pagination">
      <button type="button" className="button secondary compact" disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</button>
      <span>第 {page + 1} / {totalPages} 页</span>
      <button type="button" className="button secondary compact" disabled={page + 1 === totalPages} onClick={() => setPage(page + 1)}>下一页</button>
    </div>}
    <footer className="provider-model-picker-actions">
      <span role="status">已选 {selected.size} 个模型</span>
      <button type="button" className="button secondary" onClick={onClose}>取消</button>
      <button type="button" className="button primary" disabled={!selected.size}
        onClick={() => onAdd(ids.filter(id => selected.has(id)), kind)}>添加所选模型</button>
    </footer>
  </ModalBase>
}
