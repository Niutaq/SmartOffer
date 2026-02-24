import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  const n8nUrl = process.env.NEXT_PUBLIC_N8N_WEBHOOK_URL || "https://n8n.ugotit.pl/webhook-test/zapytanie-b2b";

  try {
    const incomingFormData = await req.formData();
    const message = incomingFormData.get("message") as string;
    const file = incomingFormData.get("file") as File | null;
    const lang = incomingFormData.get("lang") as string || "pl";

    // Tworzymy nowe FormData, które wyślemy do n8n
    const n8nFormData = new FormData();
    
    // Mapujemy 'message' na 'chatInput', bo tak sugeruje Twój log z n8n
    n8nFormData.append("chatInput", message);
    n8nFormData.append("message", message); // zostawiamy też 'message' dla kompatybilności
    n8nFormData.append("lang", lang);

    if (file && file.size > 0) {
      // Przesyłamy surowy plik - n8n zobaczy go w zakładce Binary (data0)
      n8nFormData.append("file", file, file.name);
    }

    const response = await fetch(n8nUrl, {
      method: "POST",
      // WAŻNE: Nie ustawiamy Content-Type! Fetch sam ustawi boundary dla FormData
      body: n8nFormData,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`N8N Error: ${errorText}`);
    }

    const data = await response.json();
    return NextResponse.json(data);

  } catch (error: any) {
    console.error("Chat API Error:", error);
    return NextResponse.json(
      { error: error.message || "Internal Server Error" },
      { status: 500 }
    );
  }
}
