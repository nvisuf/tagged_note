import React from 'react'
import { Database } from 'lucide-react'

export const DatabaseView: React.FC = () => {
  return (
    <div className="space-y-6 animate-in fade-in duration-150">
      <div className="flex items-center gap-3 border-b border-border pb-4">
        <div className="w-10 h-10 rounded-xl bg-cyan-500/10 text-cyan-500 flex items-center justify-center">
          <Database className="w-5 h-5" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">文件管理 / 数据库</h1>
          <p className="text-xs text-muted-foreground mt-0.5">底层数据表探查与资产文件管理</p>
        </div>
      </div>

      <div className="p-12 text-center border border-dashed border-border rounded-xl space-y-3 bg-muted/10">
        <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center mx-auto text-muted-foreground">
          <Database className="w-6 h-6" />
        </div>
        <div className="text-sm font-medium text-foreground">数据库与文件管理（功能预留中）</div>
        <p className="text-xs text-muted-foreground max-w-sm mx-auto leading-relaxed">
          未来将在此提供对本地 SQLite 表结构的直观浏览、虚拟文件夹管理、导入导出与数据备份能力。
        </p>
      </div>
    </div>
  )
}

