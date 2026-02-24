import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  const n8nUrl = process.env.N8N_WEBHOOK_URL;

  if (!n8nUrl) {
    return NextResponse.json(
      { error: "Błąd serwera: Brak zdefiniowanego adresu Webhooka." },
      { status: 500 },
    );
  }

  try {
    const incomingFormData = await req.formData();
    const message = incomingFormData.get("message") as string;
    const file = incomingFormData.get("file") as File | null;
    const lang = (incomingFormData.get("lang") as string) || "pl";

    const n8nFormData = new FormData();
    n8nFormData.append("chatInput", message);
    n8nFormData.append("message", message);
    n8nFormData.append("lang", lang);

    if (file && file.size > 0) {
      n8nFormData.append("file", file, file.name);
    }

    const response = await fetch(n8nUrl, {
      method: "POST",
      body: n8nFormData,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`N8N Error: ${errorText}`);
    }

    const data = await response.json();
    return NextResponse.json(data);
  } catch (error: unknown) {
    console.error("Chat API Error:", error);
    return NextResponse.json(
      { error: (error as Error).message || "Internal Server Error" },
      { status: 500 },
    );
  }
}
