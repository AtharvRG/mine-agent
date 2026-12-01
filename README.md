# Mine — Temporal Web Research Agent

A chat agent with a single tool (`web_search`), built with a 3-layer local episodic memory pre-processor (`chrono-node` temporal parsing, SQLite FTS5 BM25 keyword search, and local quantized IBM Granite-R2 ONNX 384-d embeddings), parallel fan-out web search, and an inline cognitive memory gate with semantic deduplication.



