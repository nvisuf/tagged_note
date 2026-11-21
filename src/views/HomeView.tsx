import React from 'react'
import { Home, Sparkles, ArrowRight } from 'lucide-react'
import { Button } from '../components/ui/button'
import type { ActiveView } from '../store/useAppStore'

interface HomeViewProps {
  onNavigate?: (view: ActiveView) => void
}

export const HomeView: React.FC<HomeViewProps> = ({ onNavigate }) => {
  return (
    <div className="space-y-6 animate-in fade-in duration-150">
      <div className="flex items-center gap-3 border-b border-border pb-4">
        <div className="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center">
          <Home className="w-5 h-5" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">主页</h1>
          <p className="text-xs text-muted-foreground mt-0.5">欢迎使用 Tagged Note 个人知识管理系统</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-5 bg-card border border-border rounded-xl space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Sparkles className="w-4 h-4 text-amber-500" />
            <span>快速上手</span>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">
            本项目基于本地 SQLite + 积木块模型构建。你可以在侧边栏体验全新的 TipTap 富文本编辑器，或使用标签管理系统组织知识体系。
          </p>
          <div className="flex items-center gap-2 pt-1">
            {onNavigate && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onNavigate('tiptap')}
                  className="text-xs gap-1.5"
                >
                  体验 TipTap 编辑器
                  <ArrowRight className="w-3.5 h-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onNavigate('tags')}
                  className="text-xs gap-1.5"
                >
                  标签管理
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="p-5 bg-muted/30 border border-border/60 rounded-xl space-y-2 flex flex-col justify-center">
          <div className="text-xs font-medium text-foreground">当前页面状态</div>
          <p className="text-xs text-muted-foreground leading-relaxed">
            此页面为纯空白功能预留页，后续将支持仪表盘、最近访问、待办聚焦等扩展模块。
          </p>
        </div>
      </div>
    </div>
  )
}
