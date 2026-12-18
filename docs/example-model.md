# Optional example weights

The bundled installation test uses [SmolLM2-360M-Instruct](https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct) by Hugging Face's SmolLM team under the [Apache License 2.0](example-model-license.txt). The source ZIP contains the fetch script and license only.

The optional offline kit contains the [Q4_K_M GGUF conversion by bartowski](https://huggingface.co/bartowski/SmolLM2-360M-Instruct-GGUF/tree/7be6f65f1db715fe5dc5a4634c0d459b4eed42ec) from repository revision `7be6f65f1db715fe5dc5a4634c0d459b4eed42ec`. It has been quantized from the upstream weights. Backlog Bear renames the file to `model.gguf` and makes no additional changes to its bytes.

The expected SHA-256 is `2fa3f013dcdd7b99f9b237717fa0b12d75bbb89984cc1274be1471a465bac9c2`. Use the example to verify serving and request handling. Evaluate a suitable local model separately for accuracy and workload capacity.

## Local AI quick start

The standalone `compose.ai.yaml` preset downloads the [Qwen team's Qwen2.5-1.5B-Instruct-GGUF](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) in the Q4_K_M quantization, licensed under [Apache 2.0](example-model-license.txt). The pinned revision is `91cad51170dc346986eccefdc2dd33a9da36ead9`. The one-shot downloader checks the SHA-256 digest `6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e` before exposing the model to the server. The model file stays in a separate named volume. For the disconnected deployment, the operator supplies the offline model separately.
