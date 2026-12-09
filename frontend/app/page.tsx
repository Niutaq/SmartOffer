'use client';

import { useState, useEffect } from 'react';
import { SidebarNav } from '@/components/sidebar-nav';
import { ChatPanel, type QuoteData } from '@/components/chat-panel';
import { QuotePreview } from '@/components/quote-preview';
import { MobileNav } from '@/components/mobile-nav';
import { PanelRightOpen } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TesterGate } from '@/components/tester-gate';

export default function Page() {
  return (
    <TesterGate>
      <Shop />
    </TesterGate>
  );
}

const quoteDefaults = {
  pl: { client: 'Nowy Klient', project: 'Wycena' },
  en: { client: 'New Client', project: 'Quote' },
} as const;

function Shop() {
  const [lang, setLang] = useState<'pl' | 'en'>('pl');
  const [isMounted, setIsMounted] = useState(false);
  const [mobilePanel, setMobilePanel] = useState<'chat' | 'quote'>('chat');
  const [showQuoteView, setShowQuoteView] = useState(true);
  const [quote, setQuote] = useState<QuoteData>(() => ({
    id:
      'QT-' +
      new Date().getFullYear() +
      '-' +
      Math.floor(Math.random() * 10000)
        .toString()
        .padStart(4, '0'),
    client: quoteDefaults.pl.client,
    project: quoteDefaults.pl.project,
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

  // Swap only stock placeholders when the UI language changes; keep custom edits.
  const changeLang = (language: 'pl' | 'en') => {
    setLang(language);
    const next = quoteDefaults[language];
    const placeholders = [quoteDefaults.pl, quoteDefaults.en];
    setQuote((prev) => ({
      ...prev,
      client: placeholders.some(({ client }) => client === prev.client) ? next.client : prev.client,
      project: placeholders.some(({ project }) => project === prev.project) ? next.project : prev.project,
    }));
  };

  const handleQuoteChange = (field: keyof QuoteData, value: string) => {
    setQuote((prev) => ({ ...prev, [field]: value }));
  };

  if (!isMounted) return null;

  return (
    <div className="flex h-full min-h-0 overflow-hidden bg-background">
      <div className="hidden md:flex no-print shrink-0">
        <SidebarNav active="chat" setActive={() => setMobilePanel('chat')} lang={lang} />
      </div>

      <div className="relative flex flex-1 min-w-0 min-h-0 pb-14 md:pb-0">
        <div
          className={cn(
            'flex min-h-0 min-w-0 flex-1 flex-col bg-background no-print',
            mobilePanel === 'quote' && 'hidden md:flex',
          )}
        >
          <ChatPanel onQuoteUpdate={setQuote} lang={lang} setLang={changeLang} />
        </div>

        {!showQuoteView && (
          <button
            type="button"
            onClick={() => setShowQuoteView(true)}
            className="absolute z-30 right-4 top-20 hidden rounded-full border border-border bg-background p-2 text-secondary shadow-md transition-colors hover:bg-muted md:flex no-print"
            title={lang === 'pl' ? 'Pokaż ofertę' : 'Show quote'}
          >
            <PanelRightOpen size={18} />
          </button>
        )}

        <div
          className={cn(
            'min-h-0 flex-col border-border bg-muted/5 print:flex print:w-full print:border-none',
            mobilePanel === 'quote' ? 'flex w-full' : 'hidden',
            showQuoteView
              ? 'md:flex md:w-[23.75rem] lg:w-[26.25rem] xl:w-[28.75rem] md:border-l'
              : 'md:hidden',
          )}
        >
          <QuotePreview
            quote={quote}
            lang={lang}
            onQuoteChange={handleQuoteChange}
            onHide={() => setShowQuoteView(false)}
          />
        </div>
      </div>

      <div className="no-print">
        <MobileNav
          activePanel={mobilePanel}
          onPanelChange={setMobilePanel}
          quoteActive={quote.items.length > 0}
          lang={lang}
        />
      </div>
    </div>
  );
}
