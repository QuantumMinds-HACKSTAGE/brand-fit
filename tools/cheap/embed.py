"""multilingual-e5-small through ONNX Runtime (the model `tools/dataset/build.py` already uses), with its
own cache under tmp/cheap/ so nothing in dataset/ is touched. Up to 8 threads (shared machine)."""
import hashlib
import json
import os

import numpy as np

from common import OUTDIR

MODEL = "intfloat/multilingual-e5-small"
THREADS = int(os.environ.get("CHEAP_THREADS", "6"))
os.environ.setdefault("HF_HOME", "/srv/brandfit/tools/hf-cache")


def clip_doc(clip: dict, limit: int = 1800) -> str:
    """The one text per clip that is embedded: caption, text on the video, then the transcript."""
    parts = []
    if clip["caption"]:
        parts.append(clip["caption"])
    if clip["sticker_texts"]:
        parts.append(" / ".join(clip["sticker_texts"]))
    parts.append(clip["transcript"]["text"])
    return " | ".join(p for p in parts if p)[:limit]


class Embedder:
    def __init__(self):
        self.path = OUTDIR / "embed_cache"
        self.path.mkdir(parents=True, exist_ok=True)
        self.keys, self.vecs, self.new = {}, None, {}
        kp, vp = self.path / "keys.json", self.path / "vecs.npy"
        if kp.exists() and vp.exists():
            ks = json.loads(kp.read_text())
            vs = np.load(vp)
            if len(ks) == len(vs):
                self.keys, self.vecs = {k: i for i, k in enumerate(ks)}, vs
        self.session = None

    def _load(self):
        import onnxruntime as ort
        from huggingface_hub import hf_hub_download
        from tokenizers import Tokenizer
        self.tok = Tokenizer.from_file(hf_hub_download(MODEL, "tokenizer.json"))
        self.tok.enable_truncation(max_length=384)
        self.tok.enable_padding()
        so = ort.SessionOptions()
        so.intra_op_num_threads = THREADS
        so.inter_op_num_threads = 1
        self.session = ort.InferenceSession(hf_hub_download(MODEL, "onnx/model.onnx"), so,
                                            providers=["CPUExecutionProvider"])
        self.inputs = {i.name for i in self.session.get_inputs()}

    def _run(self, texts):
        enc = self.tok.encode_batch(texts)
        ids = np.array([e.ids for e in enc], dtype=np.int64)
        mask = np.array([e.attention_mask for e in enc], dtype=np.int64)
        feed = {"input_ids": ids, "attention_mask": mask}
        if "token_type_ids" in self.inputs:
            feed["token_type_ids"] = np.zeros_like(ids)
        h = self.session.run(None, feed)[0]
        m = mask[..., None].astype(np.float32)
        v = (h * m).sum(1) / np.clip(m.sum(1), 1e-9, None)
        return (v / np.linalg.norm(v, axis=1, keepdims=True)).astype(np.float32)

    def embed(self, texts, kind="passage"):
        full = [f"{kind}: {t}" for t in texts]
        keys = [hashlib.sha1(t.encode()).hexdigest() for t in full]
        todo = sorted({k: t for k, t in zip(keys, full) if k not in self.keys and k not in self.new}.items(),
                      key=lambda kv: len(kv[1]))
        if todo and self.session is None:
            self._load()
        for i in range(0, len(todo), 32):
            b = todo[i:i + 32]
            for (k, _), v in zip(b, self._run([t for _, t in b])):
                self.new[k] = v
        out = np.empty((len(keys), 384), dtype=np.float32)
        for i, k in enumerate(keys):
            out[i] = self.new[k] if k in self.new else self.vecs[self.keys[k]]
        return out

    def save(self):
        if not self.new:
            return
        ks = list(self.keys) + list(self.new)
        nv = np.stack(list(self.new.values()))
        vs = nv if self.vecs is None else np.concatenate([self.vecs, nv])
        np.save(self.path / "vecs.tmp.npy", vs)
        os.replace(self.path / "vecs.tmp.npy", self.path / "vecs.npy")
        (self.path / "keys.json").write_text(json.dumps(ks))
        self.keys, self.vecs, self.new = {k: i for i, k in enumerate(ks)}, vs, {}
