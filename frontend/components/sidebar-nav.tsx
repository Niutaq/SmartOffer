'use client';

import { useState } from 'react';
import Image from 'next/image';
import { MessageSquare, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

const navItems = [{ icon: MessageSquare, pl: 'Czat', en: 'Chat', id: 'chat' }];

interface SidebarNavProps {
  active: string;
  setActive: (id: string) => void;
  lang: 'pl' | 'en';
}

export function SidebarNav({ active, setActive, lang }: SidebarNavProps) {
  const [collapsed, setCollapsed] = useState(true);

  return (
    <aside
      className={cn(
        'flex flex-col h-full bg-white dark:bg-slate-900 border-r border-border transition-all duration-300 ease-in-out relative print:hidden',
        collapsed ? 'w-17' : 'w-50',
      )}
    >
      <div className="flex items-center gap-3 px-4 h-16 border-b border-border bg-white dark:bg-slate-900 overflow-hidden">
        <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-full bg-black">
          <Image
            src="/logo.png"
            alt="AB Bechcicki"
            fill
            sizes="36px"
            quality={100}
            unoptimized
            className="object-contain"
          />
        </div>
        {!collapsed && (
          <div className="overflow-hidden">
            <p className="text-sm font-bold tracking-tight text-secondary dark:text-slate-100 truncate">
              AB Bechcicki
            </p>
          </div>
        )}
      </div>

      <nav className="flex-1 flex flex-col gap-1 p-2 mt-2">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          const label = lang === 'pl' ? item.pl : item.en;
          return (
            <button
              key={item.id}
              onClick={() => setActive(item.id)}
              className={cn(
                'flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-200 group relative',
                isActive
                  ? 'bg-secondary text-white'
                  : 'text-muted-foreground hover:text-secondary dark:hover:text-slate-100 hover:bg-muted dark:hover:bg-slate-800',
              )}
              title={collapsed ? label : undefined}
            >
              <Icon
                className={cn(
                  'w-4.5 h-4.5 shrink-0',
                  isActive ? 'text-white' : 'group-hover:text-primary',
                )}
              />
              {!collapsed && <span className="truncate">{label}</span>}
            </button>
          );
        })}
      </nav>

      <button
        type="button"
        onClick={() => setCollapsed(!collapsed)}
        className="absolute -right-3 top-[4.75rem] z-30 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-background text-secondary shadow-sm transition-colors hover:text-primary dark:bg-slate-800 dark:text-slate-300"
        title={lang === 'pl' ? (collapsed ? 'Rozwiń' : 'Zwiń') : collapsed ? 'Expand' : 'Collapse'}
      >
        {collapsed ? (
          <ChevronRight className="w-3.5 h-3.5" />
        ) : (
          <ChevronLeft className="w-3.5 h-3.5" />
        )}
      </button>
    </aside>
  );
}
