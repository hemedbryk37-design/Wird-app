'use client'

import { useEffect, useState } from 'react'
import { ArrowRight, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { isNative } from '@/lib/platform'
import { exitApplication } from '@/lib/native-nav'

type Props = { title: string; onBack?: () => void }

export function AppBar({ title, onBack }: Props) {
  const [native, setNative] = useState(false)

  useEffect(() => setNative(isNative()), [])

  return (
    <div className="sticky top-0 z-40 border-b border-border bg-background/95 pt-[env(safe-area-inset-top,0px)] backdrop-blur">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-2 px-3 md:px-8">
        {onBack && (
          <Button type="button" variant="ghost" size="sm" onClick={onBack} className="shrink-0">
            <ArrowRight aria-hidden />
            رجوع
          </Button>
        )}
        <p className="min-w-0 flex-1 truncate text-base font-semibold">{title}</p>
        {native && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-10 shrink-0 rounded-full"
            aria-label="إغلاق التطبيق"
            onClick={() => void exitApplication()}
          >
            <X className="size-5" aria-hidden />
          </Button>
        )}
      </div>
    </div>
  )
}
