declare const Supabase: {
  ai: {
    Session: new (model: string) => {
      run: (text: string, options: object) => Promise<number[]>;
    };
  };
};
let model: InstanceType<typeof Supabase.ai.Session> | undefined;
export async function generateEmbedding(text: string): Promise<number[]> {
  let vector: number[];
  if (Deno.env.get("EMBEDDING_PROVIDER") === "openai") {
    const response = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + Deno.env.get("OPENAI_API_KEY"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        input: text,
        model: "text-embedding-3-small",
        dimensions: 384,
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error("Embedding provider unavailable");
    vector = (await response.json()).data[0].embedding;
  } else {
    model ??= new Supabase.ai.Session("gte-small");
    vector = Array.from(
      await model.run(text, { mean_pool: true, normalize: true }),
    );
  }
  if (vector.length !== 384 || !vector.every(Number.isFinite))
    throw new Error("Invalid embedding");
  return vector;
}
