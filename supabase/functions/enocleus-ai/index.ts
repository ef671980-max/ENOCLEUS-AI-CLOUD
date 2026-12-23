import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type GeminiContent = {
  role: "user" | "model";
  parts: { text: string }[];
};

serve(async (req: Request): Promise<Response> => {
  const send = (data: unknown, status = 200): Response => {
    return new Response(JSON.stringify(data), {
      status,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
      },
    });
  };

  let stage = "inicialização";

  try {
    if (req.method === "OPTIONS") {
      return new Response("ok", { headers: corsHeaders });
    }

    if (req.method !== "POST") {
      return send({ error: "Método não permitido." }, 405);
    }

    stage = "configuração";

    const auth = req.headers.get("Authorization");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const geminiKey = Deno.env.get("GEMINI_API_KEY");

    if (!auth) {
      return send({
        error: "Sessão não encontrada. Inicia sessão novamente.",
      }, 401);
    }

    if (!supabaseUrl || !anonKey) {
      console.error("[ENOCLEUS AI] Configuração Supabase em falta.");

      return send({
        error: "Configuração de autenticação indisponível.",
      }, 500);
    }

    if (!geminiKey) {
      console.error("[ENOCLEUS AI] GEMINI_API_KEY não configurada.");

      return send({
        error: "A chave Gemini não está configurada.",
      }, 500);
    }

    stage = "autenticação";

    const userResponse = await fetch(
      `${supabaseUrl}/auth/v1/user`,
      {
        method: "GET",
        headers: {
          apikey: anonKey,
          Authorization: auth,
        },
      },
    );

    if (!userResponse.ok) {
      console.error(
        "[ENOCLEUS AI] Falha de autenticação:",
        userResponse.status,
      );

      return send({
        error: "A tua sessão expirou. Entra novamente.",
      }, 401);
    }

    stage = "leitura da mensagem";

    const body = await req.json();

    const message = String(body?.message ?? "").trim();

    if (!message) {
      return send({
        error: "Escreve uma mensagem antes de enviar.",
      }, 400);
    }

    if (message.length > 20000) {
      return send({
        error: "A mensagem é demasiado longa.",
      }, 400);
    }

    const history = Array.isArray(body?.history)
      ? body.history.slice(-20)
      : [];

    const contents: GeminiContent[] = [];

    for (const item of history) {
      const content = String(
        item?.content ?? item?.text ?? "",
      ).trim();

      if (!content) continue;

      contents.push({
        role:
          item?.role === "assistant" || item?.role === "model"
            ? "model"
            : "user",
        parts: [{ text: content }],
      });
    }
        // Adiciona a mensagem atual apenas uma vez.
    contents.push({
      role: "user",
      parts: [{ text: message }],
    });

    stage = "preparação da inteligência artificial";

    const language = String(
      body?.language || "automático",
    );

    const systemPrompt = `
És ENOCLEUS AI, um assistente de inteligência artificial.

As tuas regras:
- Responde no mesmo idioma do utilizador.
- Idioma solicitado: ${language}.
- Sê inteligente, claro, útil e honesto.
- Explica assuntos difíceis de forma simples.
- Ajuda com programação, educação, criatividade e tecnologia.
- Organiza respostas longas com títulos e listas.
- Não inventes informações quando não souberes a resposta.
- Mantém o contexto da conversa.
- Não afirmes que realizaste ações que não realizaste.
`;

    stage = "ligação ao Gemini 3.5 Flash Lite";

    const geminiResponse = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": geminiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [
              {
                text: systemPrompt,
              },
            ],
          },

          contents,

          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 2048,
          },
        }),
      },
    );

    stage = "processamento da resposta Gemini";

    const responseText = await geminiResponse.text();

    let result: any;

    try {
      result = JSON.parse(responseText);
    } catch {
      console.error(
        "[ENOCLEUS AI] Resposta inválida do Gemini.",
        responseText.slice(0, 500),
      );

      return send({
        error: "O Gemini devolveu uma resposta inválida.",
      }, 502);
    }

    if (!geminiResponse.ok) {
      const geminiError = String(
        result?.error?.message || "Erro desconhecido do Gemini.",
      );

      console.error(
        "[ENOCLEUS AI] Erro Gemini:",
        geminiResponse.status,
        geminiError,
      );

      return send({
        error: `Erro Gemini ${geminiResponse.status}: ${geminiError}`,
      }, 502);
    }

    stage = "extração da resposta";

    const candidate = result?.candidates?.[0];

    const reply = candidate?.content?.parts
      ?.map((part: any) => String(part?.text || ""))
      .join("")
      .trim();

    if (!reply) {
      console.error(
        "[ENOCLEUS AI] Resposta vazia.",
        JSON.stringify({
          finishReason: candidate?.finishReason,
          promptFeedback: result?.promptFeedback,
        }),
      );

      return send({
        error: "O Gemini não conseguiu produzir uma resposta.",
      }, 502);
    }

    stage = "conclusão";
        console.log(
      "[ENOCLEUS AI] Resposta gerada com sucesso.",
    );

    return send({
      reply,
    }, 200);

  } catch (error) {
    const errorMessage = error instanceof Error
      ? error.message
      : String(error);

    console.error(
      "[ENOCLEUS AI] Erro durante a execução:",
      {
        stage,
        message: errorMessage,
        stack: error instanceof Error
          ? error.stack
          : undefined,
      },
    );

    return send({
      error: "O ENOCLEUS AI encontrou um erro interno.",
      stage,
    }, 500);
  }
});
