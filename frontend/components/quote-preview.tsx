'use client';

import { Download, Copy, FileText, Printer, PanelRightClose } from 'lucide-react';
import type { QuoteData } from './chat-panel';
import { displayUnit } from '../lib/units.mjs';

interface QuotePreviewProps {
  quote: QuoteData | null;
  lang: 'pl' | 'en';
  onQuoteChange: (field: keyof QuoteData, value: string) => void;
  onHide?: () => void;
}

const translations = {
  pl: {
    title: 'Podgląd Oferty',
    liveDoc: 'Dokument generowany na żywo',
    noActive: 'Brak aktywnej oferty',
    noActiveDesc: 'Rozpocznij rozmowę, aby wygenerować ofertę materiałową.',
    quoteNum: 'Numer Oferty',
    client: 'Klient',
    project: 'Projekt',
    dateLabel: 'Data złożenia',
    items: 'Pozycje Materiałowe',
    subtotal: 'Suma netto',
    tax: 'VAT',
    total: 'SUMA BRUTTO',
    download: 'Pobierz CSV',
    print: 'Drukuj',
    copy: 'Kopiuj link',
    downloadSuccess: 'Pobrano plik CSV',
    linkSuccess: 'Link skopiowany',
    companyInfo: 'SmartOffer Demo',
    companyDetails: 'Syntetyczny katalog produktów',
    printTitle: 'OFERTA',
    printNo: 'Nr',
    printDate: 'Data',
    printLp: 'Lp.',
    printProduct: 'Produkt',
    printQty: 'Ilość',
    printUnitPrice: 'Cena jednostkowa',
    printFooter1:
      'Oferta handlowa przygotowana przez Asystenta AI AB Bechcicki. Dokument nie stanowi oferty w rozumieniu Kodeksu Cywilnego.',
    printFooter2: 'Oferta demonstracyjna na podstawie syntetycznych cen katalogowych.',
    printGenerated: 'Wygenerowano',
    csvHeader: 'SKU,Produkt,Ilosc,Jednostka,Cena jednostkowa PLN',
    csvFilePrefix: 'oferta',
  },
  en: {
    title: 'Quote Preview',
    liveDoc: 'Live generated document',
    noActive: 'No active quote',
    noActiveDesc: 'Start a conversation to generate a material quote.',
    quoteNum: 'Quote Number',
    client: 'Client',
    project: 'Project',
    dateLabel: 'Submission Date',
    items: 'Material Items',
    subtotal: 'Net total',
    tax: 'VAT',
    total: 'TOTAL GROSS',
    download: 'Download CSV',
    print: 'Print',
    copy: 'Copy link',
    downloadSuccess: 'CSV file downloaded',
    linkSuccess: 'Link copied',
    companyInfo: 'SmartOffer Demo',
    companyDetails: 'Synthetic product catalog',
    printTitle: 'QUOTE',
    printNo: 'No.',
    printDate: 'Date',
    printLp: '#',
    printProduct: 'Product',
    printQty: 'Qty',
    printUnitPrice: 'Unit price',
    printFooter1:
      'Commercial quote prepared by the AB Bechcicki AI Assistant. This document is not a binding offer under civil law.',
    printFooter2: 'Demo quote based on synthetic catalog prices.',
    printGenerated: 'Generated',
    csvHeader: 'SKU,Product,Qty,Unit,Unit price PLN',
    csvFilePrefix: 'quote',
  },
};

export function QuotePreview({ quote, lang, onQuoteChange, onHide }: QuotePreviewProps) {
  const t = translations[lang];

  const handlePrint = () => {
    window.print();
  };

  const handleDownload = () => {
    if (!quote) return;
    const field = (value: string) => {
      const safe = /^\s*[=+\-@]|^[\t\r\n]/.test(value) ? `'${value}` : value;
      return `"${safe.replaceAll('"', '""')}"`;
    };
    const rows = quote.items.map(({ sku, name, qty, unit, price }) =>
      [sku, name, qty, displayUnit(unit, lang), price].map(field).join(','));
    const url = URL.createObjectURL(new Blob(
      [[t.csvHeader, ...rows].join('\r\n')],
      { type: 'text/csv;charset=utf-8' },
    ));
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `${t.csvFilePrefix}_${quote.id}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (!quote) {
    return (
      <div className="flex flex-col h-full items-center justify-center text-center px-8 bg-background">
        <div className="w-16 h-16 rounded-2xl bg-muted flex items-center justify-center mb-5">
          <FileText className="w-7 h-7 text-muted-foreground" />
        </div>
        <h3 className="text-base font-semibold text-foreground mb-2">{t.noActive}</h3>
        <p className="text-[13px] text-muted-foreground leading-relaxed max-w-65">
          {t.noActiveDesc}
        </p>
      </div>
    );
  }

  const today = new Date().toLocaleDateString();

  return (
    <div className="flex flex-col h-full bg-background overflow-hidden print:bg-white print:overflow-visible">
      {/* Tylko ekran - nagłówek */}
      <header className="flex items-center justify-between gap-3 px-5 h-16 border-b border-border shrink-0 print:hidden">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">{t.title}</h2>
          <p className="text-[11px] text-muted-foreground">{t.liveDoc}</p>
        </div>
        {onHide ? (
          <button
            type="button"
            onClick={onHide}
            className="hidden md:inline-flex w-8 h-8 items-center justify-center rounded-lg border border-border bg-card text-secondary hover:bg-muted transition-colors"
            title={lang === 'pl' ? 'Ukryj ofertę' : 'Hide quote'}
          >
            <PanelRightClose className="w-4 h-4" />
          </button>
        ) : null}
      </header>

      {/* Kontener treści - kluczowy dla druku */}
      <div className="flex-1 overflow-y-auto custom-scrollbar p-5 space-y-5 print:overflow-visible print:block print:p-0">
        {/* NAGŁÓWEK TYLKO DLA DRUKU */}
        <div className="hidden print:block border-b-2 border-red-600 pb-6 mb-10">
          <table className="w-full">
            <tbody>
              <tr>
                <td>
                  <img
                    src="/logo.png"
                    alt="Logo"
                    style={{
                      width: '96px',
                      height: '96px',
                      objectFit: 'contain',
                      display: 'block',
                      marginBottom: '15px',
                    }}
                  />
                  <div
                    style={{
                      color: '#004A99',
                      fontWeight: 'bold',
                      fontSize: '20px',
                    }}
                  >
                    {t.companyInfo}
                  </div>
                  <div style={{ color: '#000', fontSize: '12px' }}>{t.companyDetails}</div>
                </td>
                <td style={{ textAlign: 'right', verticalAlign: 'top' }}>
                  <div
                    style={{
                      color: '#E30613',
                      fontWeight: 'bold',
                      fontSize: '28px',
                    }}
                  >
                    {t.printTitle}
                  </div>
                  <div
                    style={{
                      color: '#000',
                      fontWeight: 'bold',
                      fontSize: '14px',
                      marginTop: '5px',
                    }}
                  >
                    {t.printNo}: {quote.id}
                  </div>
                  <div style={{ color: '#000', fontSize: '12px' }}>{t.printDate}: {today}</div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Dane klienta i projektu */}
        <div className="glass-panel rounded-xl p-4 bg-card print:border-none print:bg-gray-100 print:p-6 print:mb-8">
          <div className="flex items-center justify-between mb-3 print:hidden">
            <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">
              {t.quoteNum}
            </span>
            <span className="text-xs text-primary font-semibold">{quote.id}</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 print:grid-cols-3">
            <div>
              <div className="text-[11px] text-muted-foreground uppercase font-semibold mb-1">
                {t.client}
              </div>
              <input
                type="text"
                value={quote.client}
                onChange={(e) => onQuoteChange('client', e.target.value)}
                className="w-full bg-transparent border-b border-transparent hover:border-border focus:border-primary focus:outline-none transition-colors text-[13px] font-bold text-foreground print:text-black p-0 m-0"
                placeholder={lang === 'pl' ? 'Wpisz nazwę klienta...' : 'Enter client name...'}
              />
            </div>
            <div>
              <div className="text-[11px] text-muted-foreground uppercase font-semibold mb-1">
                {t.project}
              </div>
              <input
                type="text"
                value={quote.project}
                onChange={(e) => onQuoteChange('project', e.target.value)}
                className="w-full bg-transparent border-b border-transparent hover:border-border focus:border-primary focus:outline-none transition-colors text-[13px] font-bold text-foreground print:text-black p-0 m-0"
                placeholder={lang === 'pl' ? 'Wpisz nazwę projektu...' : 'Enter project name...'}
              />
            </div>
            <div>
              <div className="text-[11px] text-muted-foreground uppercase font-semibold mb-1">
                {t.dateLabel}
              </div>
              <div className="text-[13px] font-bold text-foreground print:text-black">{today}</div>
            </div>
          </div>
        </div>

        {}
        <div className="print:mt-10">
          <button className="flex items-center justify-between w-full mb-3 print:hidden">
            <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">
              {t.items} ({quote.items.length})
            </span>
          </button>

          {/* Widok ekranowy */}
          <div className="space-y-2 print:hidden">
            {quote.items.map((item, i) => (
              <div key={i} className="glass-panel rounded-xl p-3.5 bg-card">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1">
                    <p className="text-[12px] font-bold text-foreground">{item.name}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {item.sku} · {item.qty} {displayUnit(item.unit, lang)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[13px] font-bold text-foreground">{item.price} PLN</p>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Widok TYLKO DLA DRUKU - klasyczna tabela */}
          <table className="hidden print:table w-full border-collapse">
            <thead>
              <tr className="border-b border-gray-400">
                <th
                  style={{
                    textAlign: 'left',
                    padding: '10px',
                    fontSize: '10px',
                    color: '#666',
                  }}
                >
                  {t.printLp}
                </th>
                <th
                  style={{
                    textAlign: 'left',
                    padding: '10px',
                    fontSize: '10px',
                    color: '#666',
                  }}
                >
                  {t.printProduct}
                </th>
                <th
                  style={{
                    textAlign: 'center',
                    padding: '10px',
                    fontSize: '10px',
                    color: '#666',
                  }}
                >
                  {t.printQty}
                </th>
                <th
                  style={{
                    textAlign: 'right',
                    padding: '10px',
                    fontSize: '10px',
                    color: '#666',
                  }}
                >
                  {t.printUnitPrice}
                </th>
              </tr>
            </thead>
            <tbody>
              {quote.items.map((item, i) => (
                <tr key={i} className="border-b border-gray-200">
                  <td style={{ padding: '10px', fontSize: '12px' }}>{i + 1}</td>
                  <td
                    style={{
                      padding: '10px',
                      fontSize: '12px',
                      fontWeight: 'bold',
                    }}
                  >
                    {item.name} ({item.sku})
                  </td>
                  <td
                    style={{
                      padding: '10px',
                      fontSize: '12px',
                      textAlign: 'center',
                    }}
                  >
                    {item.qty} {displayUnit(item.unit, lang)}
                  </td>
                  <td
                    style={{
                      padding: '10px',
                      fontSize: '12px',
                      textAlign: 'right',
                      fontWeight: 'bold',
                    }}
                  >
                    {item.price} PLN
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Podsumowanie */}
        <div className="glass-panel rounded-xl p-4 bg-card print:border-none print:mt-10 print:ml-auto print:w-1/2">
          <table className="w-full">
            <tbody>
              <tr className="print:border-none">
                <td className="text-[12px] text-muted-foreground py-1">{t.subtotal}</td>
                <td className="text-[13px] font-bold text-right py-1 print:text-black">
                  {quote.subtotal} PLN
                </td>
              </tr>
              <tr>
                <td className="text-[12px] text-muted-foreground py-1">{t.tax}</td>
                <td className="text-[13px] font-bold text-right py-1 print:text-black">
                  {quote.tax} PLN
                </td>
              </tr>
              <tr className="border-t border-border print:border-gray-400">
                <td className="text-[14px] font-black py-3 uppercase">{t.total}</td>
                <td className="text-lg font-black text-right py-3 text-primary print:text-red-600">
                  {quote.total} PLN
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Stopka druku */}
        <div className="hidden print:block mt-20 pt-10 border-t border-gray-300 text-[10px] text-gray-500">
          <p>{t.printFooter1}</p>
          <p className="mt-1">{t.printFooter2}</p>
          <p className="mt-4 font-bold">{t.printGenerated}: {new Date().toLocaleString()}</p>
        </div>
      </div>

      <div className="p-4 border-t border-border shrink-0 print:hidden">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleDownload}
            className="flex-1 h-9 rounded-lg inline-flex items-center justify-center gap-2 bg-secondary text-secondary-foreground text-sm font-semibold hover:opacity-90 transition-opacity"
            title={t.download}
          >
            <Download className="w-4 h-4" />
            <span>{t.download}</span>
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="flex-1 h-9 rounded-lg inline-flex items-center justify-center gap-2 bg-primary text-primary-foreground text-sm font-semibold hover:opacity-90 transition-opacity"
            title={t.print}
          >
            <Printer className="w-4 h-4" />
            <span>{t.print}</span>
          </button>
          <button
            type="button"
            className="w-9 h-9 rounded-lg inline-flex items-center justify-center bg-muted text-muted-foreground hover:text-foreground transition-colors border border-border"
            title={t.copy}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(window.location.href);
              } catch {
                // Silent fail — no toast over the quote document.
              }
            }}
          >
            <Copy className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
