declare namespace chrome {
  namespace storage {
    interface StorageArea {
      get(keys: string[] | Record<string, unknown>): Promise<Record<string, unknown>>
      set(items: Record<string, unknown>): Promise<void>
    }
    const local: StorageArea
  }
  namespace runtime {
    interface MessageSender {
      tab?: { id?: number }
    }
    const onMessage: {
      addListener(fn: (message: unknown, sender: MessageSender, sendResponse: (res?: unknown) => void) => boolean | void): void
      removeListener(fn: (message: unknown, sender: MessageSender, sendResponse: (res?: unknown) => void) => boolean | void): void
    }
    function sendMessage(message: unknown): Promise<unknown>
    const onInstalled: {
      addListener(fn: () => void): void
    }
  }
  namespace action {
    const onClicked: {
      addListener(fn: (tab: tabs.Tab) => void): void
    }
  }
  namespace tabs {
    interface Tab {
      id?: number
      url?: string
    }
    function query(queryInfo: { active?: boolean; currentWindow?: boolean }): Promise<Tab[]>
    function sendMessage(tabId: number, message: unknown): Promise<unknown>
    function create(props: { url: string; active?: boolean }): Promise<Tab>
    const onUpdated: {
      addListener(fn: (tabId: number, info: { status?: string }, tab: Tab) => void): void
      removeListener(fn: (tabId: number, info: { status?: string }, tab: Tab) => void): void
    }
  }
}

declare module '*.css' {
  const cssText: string
  export default cssText
}
