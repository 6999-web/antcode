import { type Workspace } from '../lib/api'
import { WorkspaceDetail } from './WorkspaceDetail'
import { FolderOpen } from 'lucide-react'

interface ManageWorkspacesProps {
  workspaces: Workspace[]
  selectedWorkspaceId: string | null
  onSelectWorkspace: (id: string) => void
  onRenameWorkspace?: (id: string, name: string) => void
}

export function ManageWorkspaces({ workspaces, selectedWorkspaceId, onSelectWorkspace, onRenameWorkspace }: ManageWorkspacesProps) {
  const selectedWorkspace = workspaces.find((w) => w.id === selectedWorkspaceId)

  return (
    <div className="flex h-full">
      <div className="workspace-sidebar w-64 shrink-0 overflow-y-auto border-r border-[var(--border)]">
        <div className="border-b border-[var(--border)] px-4 py-4">
          <div className="flex items-center gap-2">
            <FolderOpen size={15} className="text-[var(--console-accent-strong)]" />
            <span className="text-sm font-medium text-[var(--foreground)]">工作区</span>
          </div>
        </div>
        <div className="px-2 pt-2">
          {workspaces.map((ws) => (
            <div
              key={ws.id}
              onClick={() => onSelectWorkspace(ws.id)}
              className={`group mb-2 flex cursor-pointer items-center gap-3 rounded-2xl border border-transparent px-3 py-3 text-sm transition-all hover:-translate-y-[1px] hover:bg-[var(--console-accent-muted)] ${
                selectedWorkspaceId === ws.id ? 'workspace-row-active' : 'workspace-card shadow-none'
              }`}
            >
              <div className="console-brand-mark h-9 w-9 shrink-0">
                <FolderOpen size={15} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-[var(--foreground)]">{ws.name}</div>
                <div className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">工作区</div>
              </div>
            </div>
          ))}
        </div>
        {workspaces.length === 0 && (
          <div className="workspace-card m-3 px-4 py-6 text-center text-sm text-[var(--muted-foreground)]">
            暂无工作区
          </div>
        )}
      </div>

      <div className="flex-1 overflow-hidden">
        {selectedWorkspace ? (
          <WorkspaceDetail workspace={selectedWorkspace} onRename={onRenameWorkspace} />
        ) : (
          <div className="flex h-full items-center justify-center p-6">
            <div className="workspace-card workspace-hero-card w-full max-w-lg px-8 py-10 text-center">
              <div className="console-brand-mark mx-auto mb-4 h-14 w-14">
                <FolderOpen size={26} />
              </div>
              <div className="text-xl font-semibold tracking-tight text-[var(--foreground)]">请选择一个工作区</div>
              <p className="mt-3 text-sm leading-7 text-[var(--muted-foreground)]">
                从左侧选择已有工作区，进入成员、模型配置和容器默认限制设置。
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
