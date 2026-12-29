import { useEffect, useRef } from 'react'
import { useBlocker } from 'react-router-dom'

let checkAccountSwitch: (() => Promise<boolean>) | undefined
export async function allowAccountSwitch() {
  return checkAccountSwitch ? checkAccountSwitch() : true
}

/** 每个路由只挂载一个守卫。主进程只接收是否有未保存编辑，不接收内容。 */
export function useLeaveGuard(dirty: boolean, ask: () => Promise<boolean>) {
  const latest = useRef(ask)
  latest.current = ask
  const blocker = useBlocker(dirty)
  const asking = useRef(false)
  useEffect(() => {
    if (!dirty) return
    checkAccountSwitch = () => latest.current()
    window.moliu.app.setUnsaved?.(true)
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    window.addEventListener('beforeunload', prevent)
    return () => {
      checkAccountSwitch = undefined
      window.moliu.app.setUnsaved?.(false)
      window.removeEventListener('beforeunload', prevent)
    }
  }, [dirty])
  useEffect(() => {
    if (blocker.state !== 'blocked' || asking.current) return
    asking.current = true
    void latest.current().then(ok => ok ? blocker.proceed() : blocker.reset())
      .finally(() => { asking.current = false })
  }, [blocker])
}
