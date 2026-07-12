import { createContext, useContext, batch, type ParentProps } from "solid-js"
import { createStore, produce } from "solid-js/store"
import type { FileNode } from "../sdk/client"
import { useSDK } from "./sdk"

type DirState = {
  expanded: boolean
  loaded: boolean
  loading: boolean
}

type FileContent = {
  content: string
  encoding?: string
  mimeType?: string
  type?: string
}

type FileState = {
  path: string
  name: string
  loading?: boolean
  loaded?: boolean
  error?: string
  content?: FileContent
}

type FileStore = {
  dirs: Record<string, DirState>
  children: Record<string, FileNode[]>
  files: Record<string, FileState>
}

interface FileContextValue {
  tree: {
    list: (dir: string, options?: { force?: boolean }) => Promise<void>
    state: (dir: string) => DirState | undefined
    children: (dir: string) => FileNode[]
    expand: (dir: string) => void
    collapse: (dir: string) => void
    refresh: (dir?: string) => Promise<void>
    isLoaded: (dir: string) => boolean
    upsert: (dir: string, node: FileNode) => void
    remove: (path: string) => void
    rename: (path: string, newName: string) => string
  }
  load: (path: string, options?: { force?: boolean }) => Promise<void>
  get: (path: string) => FileState | undefined
}

const FileContext = createContext<FileContextValue>()

function basename(path: string) {
  const idx = path.lastIndexOf("/")
  return idx === -1 ? path : path.slice(idx + 1)
}

function parentPath(path: string) {
  const normalized = path.replace(/^\/+|\/+$/g, "")
  const idx = normalized.lastIndexOf("/")
  return idx === -1 ? "" : normalized.slice(0, idx)
}

function joinPath(dir: string, name: string) {
  const cleanDir = dir.replace(/^\/+|\/+$/g, "")
  const cleanName = name.replace(/^\/+|\/+$/g, "")
  return cleanDir ? `${cleanDir}/${cleanName}` : cleanName
}

function normalizeDir(dir?: string) {
  return (dir || "").trim().replace(/^\/+|\/+$/g, "")
}

function sortNodes(nodes: FileNode[]) {
  return [...nodes].sort((a, b) => {
    if (a.type !== b.type) return a.type === "directory" ? -1 : 1
    return a.name.localeCompare(b.name)
  })
}

export function FileProvider(props: ParentProps) {
  const { client } = useSDK()

  const [store, setStore] = createStore<FileStore>({
    dirs: {},
    children: {},
    files: {},
  })

  const inflight = new Map<string, Promise<void>>()

  async function listDir(dir: string, options?: { force?: boolean }) {
    const state = store.dirs[dir]
    if (!options?.force && state?.loaded) return
    if (state?.loading) {
      const pending = inflight.get(dir)
      if (pending) {
        if (options?.force) return pending.then(() => listDir(dir, { force: true }))
        return pending
      }
      return
    }

    // Initialize dir state
    setStore("dirs", dir, { expanded: state?.expanded ?? false, loaded: false, loading: true })

    const promise = client.file
      .list({ path: dir || "." })
      .then((res) => {
        const nodes = res.data ?? []
        batch(() => {
          setStore("children", dir, nodes)
          setStore(
            "dirs",
            dir,
            produce((d) => {
              d.loaded = true
              d.loading = false
            }),
          )
        })
      })
      .catch((e) => {
        console.error("[File] Failed to list dir:", dir, e)
        setStore(
          "dirs",
          dir,
          produce((d) => {
            d.loading = false
          }),
        )
      })
      .finally(() => {
        inflight.delete(dir)
      })

    inflight.set(dir, promise)
    return promise
  }

  function expand(dir: string) {
    const state = store.dirs[dir]
    if (!state) {
      setStore("dirs", dir, { expanded: true, loaded: false, loading: false })
      void listDir(dir)
      return
    }
    setStore("dirs", dir, "expanded", true)
    if (!state.loaded && !state.loading) {
      void listDir(dir)
    }
  }

  function collapse(dir: string) {
    setStore("dirs", dir, "expanded", false)
  }

  async function refreshTree(dir = "") {
    const root = normalizeDir(dir)
    const candidates = new Set<string>([root])

    for (const [path, state] of Object.entries(store.dirs)) {
      const normalized = normalizeDir(path)
      const isTarget = normalized === root
      const isDescendant = root ? normalized.startsWith(`${root}/`) : true
      if ((isTarget || isDescendant) && (state.loaded || state.expanded)) {
        candidates.add(normalized)
      }
    }

    const paths = [...candidates].sort((a, b) => a.split("/").length - b.split("/").length)
    await Promise.all(paths.map((path) => listDir(path, { force: true }).catch(() => undefined)))
  }

  function upsertNode(dir: string, node: FileNode) {
    setStore("children", dir, (current = []) => {
      const next = current.filter((item) => item.path !== node.path)
      next.push(node)
      return sortNodes(next)
    })
    setStore(
      "dirs",
      dir,
      produce((d) => {
        d.loaded = true
        d.loading = false
      }),
    )
  }

  function removePath(path: string) {
    const normalized = path.replace(/^\/+|\/+$/g, "")
    if (!normalized) return
    const parent = parentPath(normalized)
    setStore("children", parent, (current = []) => current.filter((item) => item.path !== normalized))
    setStore(
      produce((state) => {
        for (const key of Object.keys(state.children)) {
          if (key === normalized || key.startsWith(`${normalized}/`)) delete state.children[key]
        }
        for (const key of Object.keys(state.dirs)) {
          if (key === normalized || key.startsWith(`${normalized}/`)) delete state.dirs[key]
        }
        for (const key of Object.keys(state.files)) {
          if (key === normalized || key.startsWith(`${normalized}/`)) delete state.files[key]
        }
      }),
    )
  }

  function renamePath(path: string, newName: string) {
    const normalized = path.replace(/^\/+|\/+$/g, "")
    const parent = parentPath(normalized)
    const nextPath = joinPath(parent, newName)
    if (!normalized || !newName || normalized === nextPath) return normalized

    setStore(
      produce((state) => {
        const parentChildren = state.children[parent] ?? []
        state.children[parent] = sortNodes(parentChildren.map((node) => {
          if (node.path !== normalized) return node
          return {
            ...node,
            name: newName,
            path: nextPath,
            absolute: node.absolute?.endsWith(normalized)
              ? `${node.absolute.slice(0, -normalized.length)}${nextPath}`
              : node.absolute,
          }
        }))

        for (const collection of [state.children, state.dirs, state.files] as Array<Record<string, unknown>>) {
          for (const key of Object.keys(collection)) {
            if (key !== normalized && !key.startsWith(`${normalized}/`)) continue
            const suffix = key.slice(normalized.length)
            const value = collection[key]
            delete collection[key]
            collection[`${nextPath}${suffix}`] = value
          }
        }

        for (const children of Object.values(state.children)) {
          for (const node of children) {
            if (node.path !== normalized && !node.path.startsWith(`${normalized}/`)) continue
            const suffix = node.path.slice(normalized.length)
            node.path = `${nextPath}${suffix}`
            if (node.absolute?.endsWith(`${normalized}${suffix}`)) {
              node.absolute = `${node.absolute.slice(0, -`${normalized}${suffix}`.length)}${nextPath}${suffix}`
            }
          }
        }

        const renamedFile = state.files[nextPath]
        if (renamedFile) {
          renamedFile.path = nextPath
          renamedFile.name = basename(nextPath)
        }
      }),
    )
    return nextPath
  }

  // Auto-load root directory
  void listDir("")

  const fileInflight = new Map<string, Promise<void>>()

  async function loadFile(path: string, options?: { force?: boolean }) {
    // Check inflight map first to avoid race conditions
    const pending = fileInflight.get(path)
    if (pending) return pending

    const state = store.files[path]
    if (!options?.force && state?.loaded) return

    // Initialize file state
    setStore("files", path, { path, name: basename(path), loading: true, loaded: false })

    const promise = client.file
      .read({ path })
      .then((res) => {
        const data = res.data
        batch(() => {
          setStore(
            "files",
            path,
            produce((f) => {
              f.loaded = true
              f.loading = false
              f.content = data
                ? {
                    content: data.content,
                    encoding: data.encoding,
                    mimeType: data.mimeType,
                    type: data.type,
                  }
                : undefined
            }),
          )
        })
      })
      .catch((e) => {
        console.error("[File] Failed to load file:", path, e)
        setStore(
          "files",
          path,
          produce((f) => {
            f.loading = false
            f.error = e instanceof Error ? e.message : "Failed to load file"
          }),
        )
      })
      .finally(() => {
        fileInflight.delete(path)
      })

    fileInflight.set(path, promise)
    return promise
  }

  const value: FileContextValue = {
    tree: {
      list: listDir,
      state: (dir: string) => store.dirs[dir],
      children: (dir: string) => store.children[dir] ?? [],
      expand,
      collapse,
      refresh: refreshTree,
      isLoaded: (dir: string) => store.dirs[dir]?.loaded ?? false,
      upsert: upsertNode,
      remove: removePath,
      rename: renamePath,
    },
    load: loadFile,
    get: (path: string) => store.files[path],
  }

  return <FileContext.Provider value={value}>{props.children}</FileContext.Provider>
}

export function useFile() {
  const ctx = useContext(FileContext)
  if (!ctx) throw new Error("useFile must be used within FileProvider")
  return ctx
}
