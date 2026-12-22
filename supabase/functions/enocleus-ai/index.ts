
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const send = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    if (req.method !== "POST") {
      return send({ error: "Método não permitido." }, 405);
    }

    const auth = req.headers.get("Authorization");
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const geminiKey = Deno.env.get("GEMINI_API_KEY");

    if (!auth || !url || !anonKey) {
      return send({ error: "Autenticação necessária." }, 401);
    }

    const userResponse = await fetch(`${url}/auth/v1/user`, {
      headers: {
        apikey: anonKey,
        Authorization: auth,
      },
    });

    if (!userResponse.ok) {
      return send({ error: "Sessão inválida." }, 401);
    }

    if (!geminiKey) {
      return send({ error: "Chave Gemini não configurada." }, 500);
    }

    const body = await req.json();
    const message = String(body.message || "").trim();

    if (!message) {
      return send({ error: "Escreve uma mensagem." }, 400);
    }

    const history = Array.isArray(body.history)
      ? body.history.slice(-20)
      : [];

    const contents = history
      .map((item: any) => ({
        role: item.role === "assistant" || item.role === "model"
          ? "model"
          : "user",
        parts: [{ text: String(item.content || item.text || "") }],
      }))
      .filter((item: any) => item.parts[0].text.trim());

    contents.push({
      role: "user",
      parts: [{ text: message }],
    });

    const geminiResponse = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": geminiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text: `És ENOCLEUS AI. Responde no mesmo idioma do utilizador. 
              Idioma solicitado: ${String(body.language || "automático")}.
              Sê inteligente, claro, útil e honesto.`,
            }],
          },
          contents,
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 2048,
          },
        }),
      }
    );

    const result = await geminiResponse.json();

    if (!geminiResponse.ok) {
      return send({
        error: result.error?.message || "Erro no Gemini.",
      }, 502);
    }

    const reply = result.candidates?.[0]?.content?.parts
      ?.map((part: any) => part.text || "")
      .join("")
      .trim();

    if (!reply) {
      return send({ error: "Resposta vazia do Gemini." }, 502);
    }

    return send({ reply });

  } catch (error) {
    console.error(error);
    return send({ error: "Erro interno do ENOCLEUS AI." }, 500);
  }
});
