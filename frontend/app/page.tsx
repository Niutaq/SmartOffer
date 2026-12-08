'use client';

import { useState, useEffect } from 'react';
import { SidebarNav } from '@/components/sidebar-nav';
import { ChatPanel, type QuoteData } from '@/components/chat-panel';
import { QuotePreview } from '@/components/quote-preview';
import { MobileNav } from '@/components/mobile-nav';
import { PanelRightClose, PanelRightOpen } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TesterGate } from '@/components/tester-gate';

export default function Page() {
  return <TesterGate><Shop /></TesterGate>;
}

function Shop() {
  const [lang, setLang] = useState<'pl' | 'en'>('pl');
  const [isMounted, setIsMounted] = useState(false);
  const [quote, setQuote] = useState<QuoteData>(() => ({
    id:
      'QT-' +
      new Date().getFullYear() +
      '-' +
      Math.floor(Math.random() * 10000)
        .toString()
        .padStart(4, '0'),
    client: 'Nowy Klient',
    project: 'Wycena',
    items: [],
    subtotal: '0.00',
    tax: '0.00',
    total: '0.00',
    validUntil: new Date().toLocaleDateString(),
    status: 'draft',
  }));

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsMounted(true);
  }, []);

  const handleQuoteChange = (field: keyof QuoteData, value: string) => {
    setQuote((prev) => {
      return { ...prev, [field]: value };
    });
  };

  const [activeTab, setActiveTab] = useState('chat');
  const [showQuotePanel, setShowQuotePanel] = useState(true);

  if (!isMounted) return null;

  return (
    <div className="flex h-full overflow-hidden bg-background">
      <div className="hidden md:flex no-print">
        <SidebarNav active={activeTab} setActive={setActiveTab} lang={lang} />
      </div>

      <div className="flex flex-1 min-w-0 pb-14 md:pb-0 relative">
        <div className="flex-1 flex flex-col min-w-0 bg-background no-print">
          {activeTab === 'chat' ? (
            <ChatPanel onQuoteUpdate={setQuote} lang={lang} setLang={setLang} />
          ) : (
            <div className="flex flex-col h-full items-center justify-center text-muted-foreground p-10 text-center">
              <h2 className="text-xl font-bold">Moduł w przygotowaniu</h2>
            </div>
          )}
        </div>

        <button
          onClick={() => setShowQuotePanel(!showQuotePanel)}
          className={cn(
            'absolute z-50 p-2 rounded-full bg-background border border-border shadow-lg text-secondary hover:bg-muted transition-all duration-300 hidden md:flex no-print',
            showQuotePanel
              ? 'xl:right-112. lg:right-102.5 xl:right-112.5 top-24'
              : 'right-4 top-24',
          )}
        >
          {showQuotePanel ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
        </button>

        <div
          className={cn(
            'transition-all duration-300 ease-in-out border-l border-border flex flex-col bg-muted/5 print:w-full print:border-none',
            showQuotePanel
              ? 'w-full md:w-95 lg:w-105 xl:w-115'
              : 'w-0 opacity-0 pointer-events-none print:w-full print:opacity-100',
          )}
        >
          <QuotePreview quote={quote} lang={lang} onQuoteChange={handleQuoteChange} />
        </div>
      </div>

      <div className="no-print">
        <MobileNav
          activePanel={activeTab === 'chat' ? 'chat' : 'quote'}
          onPanelChange={(p) => setActiveTab(p === 'chat' ? 'chat' : 'quotes')}
          quoteActive={quote.items.length > 0}
          lang={lang}
        />
      </div>
    </div>
  );
}
