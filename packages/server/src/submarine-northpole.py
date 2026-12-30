"""Hears one piece of Korean after another with a Northpole model that is on this Mac. submarine-northpole.ts starts it.

Standard input, a JSON object a line: first the setup, then {"id", "pcm"} (base64, 16 kHz mono s16le) or {"cancel": id}.
Standard output: {"ready"} or {"failed"} once, then {"id", "text", "words"} or {"id", "error"} for every piece.
Nothing is fetched or written, and what was heard is never logged. It ends as soon as its input does.
"""
import base64
import json
import os
import queue
import sys
import threading
import time
import unicodedata

RATE, HOP, FRAMES = 16000, 160, 3500
PROMPT = dict(language=["ko"], transcript_mode="verbatim")
jobs, cancelled = queue.Queue(), 0


class Refused(Exception):
    """Why this piece has no text. Only the code leaves the process."""


def read():
    global cancelled
    for line in sys.stdin.buffer:
        message = json.loads(line)
        if "cancel" in message:
            cancelled = max(cancelled, message["cancel"])
        else:
            jobs.put(message)
    os._exit(0)


def most_tokens(samples):
    """Far more than anybody says in that time. A model that goes past it repeats itself."""
    return min(240, 24 + 14 * samples // RATE)


def timed(processor, text, logits, mask, samples):
    """The words with the times that the model itself gives them, or none at all where they do not match the text."""
    try:
        found = processor.align_word_timestamps([text], logits, mask, language="ko")[0]
    except Exception:  # the text stands without times
        return []
    end = samples * 1000 // RATE
    words = [
        {"text": unicodedata.normalize("NFC", one["text"]), "from": round(one["timestamp"][0] * 1000), "to": min(end, round(one["timestamp"][1] * 1000))}
        for one in found["chunks"]
    ]
    fits = [word["text"] for word in words] == text.split() and all(word["from"] < word["to"] for word in words)
    return words if fits and not found["unaligned_words"] else []


class Torch:
    """The published base with the weights of a release laid over it, on the GPU."""

    # A length that the GPU has not seen costs up to half a second. Sound is filled up to one of these, masked.
    SIZES = (100, 200, 300, 400, 600, 800, 1200, 1800, 2600, FRAMES)

    def __init__(self, base, weights):
        import torch
        from safetensors.torch import load_file
        from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor

        if not torch.backends.mps.is_available():
            raise Refused("device")
        self.torch = torch
        self.processor = AutoProcessor.from_pretrained(base, local_files_only=True, trust_remote_code=False)
        net = AutoModelForSpeechSeq2Seq.from_pretrained(
            base, local_files_only=True, trust_remote_code=False, use_safetensors=True, dtype=torch.float32, attn_implementation="sdpa", use_kernels=False
        ).eval()
        params = dict(net.named_parameters())
        own, over = params | dict(net.named_buffers()), load_file(weights)
        # copy_ would stretch a tensor of another shape, and a missing one would leave a mix of two models.
        if any(name not in own or own[name].shape != value.shape for name, value in over.items()):
            raise Refused("model")
        if any(name not in over and not name.startswith("alignment_head.") for name in params):
            raise Refused("model")
        with torch.inference_mode():
            for name, value in over.items():
                own[name].copy_(value)
        net.generation_config.max_length = None
        self.net = net.to("mps")

    def warm(self):
        import numpy as np

        noise = np.random.default_rng(0).normal(0, 0.01, FRAMES * HOP).astype(np.float32)
        for size in self.SIZES[:-1]:
            self.generate(noise[: size * HOP - HOP // 2], 4, least=3)
        self.generate(noise[: 2 * RATE], 200, least=199)
        self.torch.mps.empty_cache()

    def generate(self, sound, most, least=None, stop=lambda: False):
        torch, pad = self.torch, self.torch.nn.functional.pad
        asked = self.processor.apply_transcription_request([sound], **PROMPT)
        features, mask, prompt = asked["input_features"], asked["attention_mask"], asked["decoder_input_ids"]
        if len(features) != 1:
            raise Refused("long")
        more = next(size for size in self.SIZES if size >= features.shape[1]) - features.shape[1]
        mask = pad(mask, (0, more)).to("mps")
        with torch.inference_mode():
            made = self.net.generate(
                input_features=pad(features, (0, 0, 0, more)).to("mps", torch.float32), attention_mask=mask, decoder_input_ids=prompt.to("mps"),
                num_beams=1, do_sample=False, max_new_tokens=most, min_new_tokens=least, return_alignment_logits=True,
                stopping_criteria=[lambda ids, scores, **_: torch.full((len(ids),), stop(), device=ids.device, dtype=torch.bool)],
            )
        return made.sequences[0, prompt.shape[1] :].tolist(), made.alignment_logits, mask

    def hear(self, sound, stop):
        most = most_tokens(len(sound))
        tokens, logits, mask = self.generate(sound, most, stop=stop)
        if stop():
            raise Refused("cancelled")
        if len(tokens) >= most and tokens[-1] != self.processor.tokenizer.eos_token_id:
            raise Refused("runaway")
        text = said(self.processor, tokens)
        return text, timed(self.processor, text, logits, mask, len(sound)) if text else []


class CoreML:
    """The three compiled parts of a release on the Neural Engine. Its input is always 35 s long, so every piece takes about as long.

    It gives no word times: the Python that has coremltools lacks torchaudio, which places the words.
    """

    def __init__(self, base, weights):
        import coremltools as ct
        from transformers import AutoProcessor

        self.processor = AutoProcessor.from_pretrained(base, local_files_only=True, trust_remote_code=False)
        load = lambda name: ct.models.CompiledMLModel(os.path.join(weights, name + ".mlmodelc"), compute_units=ct.ComputeUnit.CPU_AND_NE)
        self.encoder, self.cross, self.decoder = load("cohere_encoder_v3"), load("cohere_cross_kv"), load("cohere_decoder_cache_external_v5")

    def warm(self):
        import numpy as np

        self.hear(np.random.default_rng(0).normal(0, 0.01, 2 * RATE).astype(np.float32), lambda: False)

    def hear(self, sound, stop):
        import numpy as np

        most, end = most_tokens(len(sound)), self.processor.tokenizer.eos_token_id
        asked = self.processor.apply_transcription_request([sound], **PROMPT)
        features, mask, prompt = asked["input_features"].float(), asked["attention_mask"], asked["decoder_input_ids"][0].tolist()
        frames = int(mask[0].sum())
        if len(features) != 1 or frames > FRAMES:
            raise Refused("long")
        mel = np.zeros((1, 128, FRAMES), np.float32)
        mel[0, :, :frames] = features[0, :frames].numpy().T
        seen = self.encoder.predict({"input_features": mel, "feature_length": np.array([frames], np.int32)})
        fixed, steps = self.cross.predict({"encoder_hidden_states": seen["hidden_states"]}), (frames + 7) // 8
        fixed["cross_attention_mask"] = np.full((1, 1, 1, 438), -1e4, np.float16)
        fixed["cross_attention_mask"][..., :steps] = 0
        past = np.full((1, 1, 1, 256), -1e4, np.float16)
        cache = {f"{kind}_cache_{layer}": np.zeros((1, 4, 256, 128), np.float16) for layer in range(4) for kind in "kv"}
        tokens, now = [], prompt[0]
        for step in range(min(255, len(prompt) + most)):
            if stop():
                raise Refused("cancelled")
            past[..., step] = 0
            made = self.decoder.predict({"input_id": np.array([[now]], np.int32), "position_id": np.array([[step]], np.int32), "attention_mask": past, **fixed, **cache})
            cache = {name: made[name + "_out"] for name in cache}
            if step + 1 < len(prompt):
                now = prompt[step + 1]
                continue
            now = int(made["logits"].argmax())
            if now == end:
                break
            tokens.append(now)
        else:
            raise Refused("runaway")
        return said(self.processor, tokens), []


def said(processor, tokens):
    return " ".join(unicodedata.normalize("NFC", processor.tokenizer.decode(tokens, skip_special_tokens=True)).split())


def main():
    # Whatever a library prints must not end up between the answers.
    out = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)

    def say(**answer):
        out.write(json.dumps(answer, ensure_ascii=False) + "\n")
        out.flush()

    setup = json.loads(sys.stdin.buffer.readline())
    threading.Thread(target=read, daemon=True).start()
    began = time.perf_counter()
    try:
        sys.path[:0] = setup["paths"]
        import numpy as np
        import torch
        import transformers

        transformers.utils.logging.set_verbosity_error()
        transformers.utils.logging.disable_progress_bar()
        engine = {"torch": Torch, "coreml": CoreML}[setup["backend"]](setup["base"], setup["weights"])
        engine.warm()
    except Refused as why:
        say(failed=str(why))
        return
    except Exception:
        say(failed="failed")
        return
    say(ready=True, torch=torch.__version__, transformers=transformers.__version__, ms=round((time.perf_counter() - began) * 1000))
    while True:
        job = jobs.get()
        stop = lambda: job["id"] <= cancelled
        try:
            if stop():
                raise Refused("cancelled")
            sound = np.frombuffer(base64.b64decode(job.pop("pcm")), "<i2").astype(np.float32) / 32768
            text, words = engine.hear(sound, stop)
            say(id=job["id"], text=text, words=words)
        except Refused as why:
            say(id=job["id"], error=str(why))
        except Exception:
            say(id=job["id"], error="failed")


main()
