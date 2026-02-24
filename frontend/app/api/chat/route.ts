import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  const n8nUrl =
    process.env.NEXT_PUBLIC_N8N_WEBHOOK_URL ||
    "https://n8n.ugotit.pl/webhook/zapytanie-b2b";

  try {
    const incomingFormData = await req.formData();
    const message = incomingFormData.get("message") as string;
    const file = incomingFormData.get("file") as File | null;
    const lang = (incomingFormData.get("lang") as string) || "pl";

    const n8nFormData = new FormData();

    n8nFormData.append("chatInput", message);
    n8nFormData.append("message", message); // zostawiamy też 'message' dla kompatybilności
    n8nFormData.append("lang", lang);

    if (file && file.size > 0) {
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
      { status: 500 },
    );
  }
}
