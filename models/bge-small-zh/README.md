# 小酥本地语义检索模型

- 基础模型为 [BAAI/bge-small-zh-v1.5](https://huggingface.co/BAAI/bge-small-zh-v1.5)，许可见同目录 LICENSE。
- 量化 ONNX 和分词器来自 [Xenova/bge-small-zh-v1.5 固定版本](https://huggingface.co/Xenova/bge-small-zh-v1.5/tree/75c43b069aac4d136ba6bc1122f995fedcfd2781)。保留 tokenizer.json 和 tokenizer_config.json，将 onnx/model_quantized.onnx 放在本目录。
- model_quantized.onnx 的 SHA-256 为 15B717C382BCB518BA457B93EA6850EDE7F4F1CD8937454AA06972366CD19BCC。

本机 CPU 推理，取首个标记的 512 维向量并归一化。索引存入各自的 SQLite 数据库，不在线下载模型。若更换向量模型，需要同步重建旧条目的向量。
