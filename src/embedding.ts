import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dir = new URL("../models/bge-small-zh/", import.meta.url);
async function load() {
  const [{ Tokenizer }, ort] = await Promise.all([
    import("@huggingface/tokenizers"), import("onnxruntime-node"),
  ]);
  const json = (file: string) => JSON.parse(readFileSync(new URL(file, dir), "utf8"));
  const tokenizer = new Tokenizer(json("tokenizer.json"), json("tokenizer_config.json"));
  const session = await ort.InferenceSession.create(fileURLToPath(new URL("model_quantized.onnx", dir)), {
    intraOpNumThreads: 2, interOpNumThreads: 1, executionProviders: ["cpu"],
  });
  return async (text: string) => {
    const ids = tokenizer.encode(text.slice(0, 600)).ids.slice(0, 256);
    ids[ids.length - 1] = 102; // BERT [SEP]
    const tensor = (values: number[]) =>
      new ort.Tensor("int64", BigInt64Array.from(values, BigInt), [1, ids.length]);
    const out = await session.run({
      input_ids: tensor(ids),
      attention_mask: tensor(ids.map(() => 1)),
      token_type_ids: tensor(ids.map(() => 0)),
    });
    const hidden = out.last_hidden_state;
    const cls = (hidden.data as Float32Array).slice(0, hidden.dims[2]);
    const length = Math.hypot(...cls) || 1;
    return cls.map(v => v / length);
  };
}

// 模型随项目部署，不从网络拉取文件。模型不可用时仍能按标题和关键词查找。
let encoder: ReturnType<typeof load> | undefined;
let failed = false;
export async function embed(text: string) {
  if (failed) return;
  try {
    const encode = await (encoder ??= load());
    return await encode(text);
  } catch {
    failed = true;
    console.warn("Local embedding unavailable; keyword search only");
  }
}

export function cosine(unit: Float32Array, stored: Uint8Array) {
  if (unit.byteLength !== stored.byteLength) return 0;
  const other = new Float32Array(stored.buffer, stored.byteOffset, unit.length);
  let score = 0;
  for (let i = 0; i < unit.length; i++) score += unit[i] * other[i];
  return score;
}
