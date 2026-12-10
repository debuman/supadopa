import { ApiError } from "./api.ts";

export type ImageData = { mime: string; base64: string };
type Field = "string" | "strings";
type Options = {
  instruction: string;
  text: string;
  fields: Record<string, Field>;
  image?: ImageData;
  timeout?: number;
  outputTokens?: number;
};

// Use the same configured provider for capture descriptions, context and query interpretation.
export async function aiJson({
  instruction,
  text,
  fields,
  image,
  timeout = 30000,
  outputTokens,
}: Options) {
  const openai = Deno.env.get("OPENAI_API_KEY"),
    gemini = Deno.env.get("GEMINI_API_KEY");
  let url: string, headers: Record<string, string>, body: unknown;
  if (openai) {
    url = "https://api.openai.com/v1/chat/completions";
    headers = { Authorization: "Bearer " + openai };
    const parts: unknown[] = [{ type: "text", text }];
    if (image?.mime === "application/pdf")
      parts.push({
        type: "file",
        file: {
          filename: "document.pdf",
          file_data: "data:application/pdf;base64," + image.base64,
        },
      });
    else if (image)
      parts.push({
        type: "image_url",
        image_url: { url: "data:" + image.mime + ";base64," + image.base64 },
      });
    const properties = Object.fromEntries(
      Object.entries(fields).map(([name, type]) => [
        name,
        type === "strings"
          ? { type: "array", items: { type: "string" } }
          : { type: "string" },
      ]),
    );
    body = {
      model: "gpt-4o-mini",
      temperature: 0,
      max_tokens: outputTokens ?? 1000,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "supadopa",
          strict: true,
          schema: {
            type: "object",
            properties,
            required: Object.keys(fields),
            additionalProperties: false,
          },
        },
      },
      messages: [
        { role: "system", content: instruction },
        { role: "user", content: parts },
      ],
    };
  } else if (gemini) {
    const model = Deno.env.get("GEMINI_MODEL") || "gemini-2.5-flash";
    url =
      "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) +
      ":generateContent";
    headers = { "x-goog-api-key": gemini };
    const parts: unknown[] = [{ text }];
    if (image)
      parts.push({
        inline_data: { mime_type: image.mime, data: image.base64 },
      });
    const properties = Object.fromEntries(
      Object.entries(fields).map(([name, type]) => [
        name,
        type === "strings"
          ? { type: "ARRAY", items: { type: "STRING" } }
          : { type: "STRING" },
      ]),
    );
    body = {
      system_instruction: { parts: [{ text: instruction }] },
      contents: [{ parts }],
      generationConfig: {
        temperature: 0,
        ...(outputTokens ? { maxOutputTokens: outputTokens } : {}),
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties,
          required: Object.keys(fields),
        },
      },
    };
  } else throw new ApiError(503, "Missing AI provider");
  const res = await fetch(url, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok)
    throw new ApiError(502, "Description provider HTTP " + res.status);
  const json = await res.json();
  const value = JSON.parse(
    openai
      ? json.choices[0].message.content
      : json.candidates[0].content.parts.at(-1).text,
  );
  for (const [key, type] of Object.entries(fields)) {
    if (
      type === "string"
        ? typeof value?.[key] !== "string"
        : !Array.isArray(value?.[key]) ||
          !value[key].every((v: unknown) => typeof v === "string")
    )
      throw new ApiError(502, "Invalid AI response");
  }
  return value as Record<string, string | string[]>;
}
