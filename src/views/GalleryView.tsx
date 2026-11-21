import React from 'react'
import { Image } from 'lucide-react'

export const GalleryView: React.FC = () => {
  return (
    <div className="space-y-6 animate-in fade-in duration-150">

      <div className="p-12 text-center border border-dashed border-border rounded-xl space-y-3 bg-muted/10">
        <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center mx-auto text-muted-foreground">
          <Image className="w-6 h-6" />
        </div>
        <div className="text-sm font-medium text-foreground">相册视图（功能预留中）</div>
        <p className="text-xs text-muted-foreground max-w-sm mx-auto leading-relaxed">
          未来将在此集中展示笔记内插入的所有图片与媒体附件，支持按标签过滤、网格缩放与大图预览。
        </p>
      </div>
    </div>
  )
}
