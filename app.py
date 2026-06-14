from __future__ import annotations

import json
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, Dict, Optional

from flask import Flask, jsonify, render_template, request

try:
    from deep_translator import GoogleTranslator
except Exception:  # pragma: no cover
    GoogleTranslator = None  # type: ignore


app = Flask(__name__)

# Basic limits to keep the UI responsive and prevent very large requests.
MAX_TEXT_CHARS = 5000
ALLOWED_LANGS = {"auto", "en", "hi", "fr", "es", "de", "ja"}


# --- Simple in-memory LRU cache for translations ---
class _LRUCache:
    def __init__(self, capacity: int = 256):
        self.capacity = capacity
        self._data: "OrderedDict[str, str]" = OrderedDict()

    def get(self, key: str) -> Optional[str]:
        if key not in self._data:
            return None
        self._data.move_to_end(key)
        return self._data[key]

    def set(self, key: str, value: str) -> None:
        if key in self._data:
            self._data.move_to_end(key)
        self._data[key] = value
        if len(self._data) > self.capacity:
            self._data.popitem(last=False)


_TRANSLATION_CACHE = _LRUCache(capacity=300)


@dataclass
class TranslationPayload:
    translated_text: str
    source: str
    target: str
    detected_language: Optional[str] = None


def _bad_request(message: str, status_code: int = 400):
    return jsonify({"success": False, "error": message}), status_code


def _detect_language_heuristic(text: str) -> Optional[str]:
    # Best-effort heuristic only (no external model):
    # - Devanagari range -> hi
    # - Hiragana -> ja
    # - Katakana -> ja
    # - French-specific letters (very weak) + fallback
    if not text:
        return None

    # Unicode blocks:
    # Devanagari: U+0900–U+097F
    if any("\u0900" <= ch <= "\u097F" for ch in text):
        return "hi"

    # Hiragana: U+3040–U+309F
    if any("\u3040" <= ch <= "\u309F" for ch in text):
        return "ja"

    # Katakana: U+30A0–U+30FF
    if any("\u30A0" <= ch <= "\u30FF" for ch in text):
        return "ja"

    # Very weak hints for French/Spanish/German (accent presence)
    accented = sum(ch in "áéíóúüñäöåèêëç" for ch in text.lower())
    if accented:
        # default to auto->en-ish; we keep it None unless user picked explicit source.
        # Keeping None is safer than misleading detection.
        return None

    return None


def _estimate_timeout_guard(start_ts: float, max_seconds: float = 20.0) -> None:
    # We cannot cancel deep_translator mid-flight safely, but we can avoid
    # long-running hangs by checking elapsed time before/after provider calls.
    if (time.time() - start_ts) > max_seconds:
        raise TimeoutError("Translation timeout")


def _translate_with_provider(text: str, source: str, target: str) -> str:
    if GoogleTranslator is None:
        raise RuntimeError("Translation provider not available")
    return GoogleTranslator(source=source, target=target).translate(text)


@app.route("/")
def home():
    return render_template("index.html")


@app.route("/translate", methods=["POST"])
def translate():
    data = request.get_json(silent=True)
    if not data:
        return _bad_request("Invalid request. Expected JSON body.")

    text = data.get("text", "")
    source = data.get("source", "auto")
    target = data.get("target", "")
    style = data.get("style", "default")

    if not isinstance(text, str):
        return _bad_request("Invalid 'text' value.")

    text = text.strip()
    if not text:
        return _bad_request("Please enter some text to translate.")

    if len(text) > MAX_TEXT_CHARS:
        return _bad_request(f"Text is too long. Max {MAX_TEXT_CHARS} characters allowed.")

    if not isinstance(source, str) or source not in ALLOWED_LANGS:
        return _bad_request("Invalid 'source' language.")

    if not isinstance(target, str) or target not in ALLOWED_LANGS or target == "auto":
        return _bad_request("Invalid 'target' language.")

    if not isinstance(style, str):
        style = "default"

    # Build style instruction (simple heuristic approach):
    # We keep it provider-agnostic.
    # Note: deep_translator doesn't support structured prompts; this is best-effort.
    style_instruction = ""
    if style == "formal":
        style_instruction = "Use a more formal tone."
    elif style == "casual":
        style_instruction = "Use a more casual tone."
    elif style == "short":
        style_instruction = "Shorten slightly while keeping the meaning."
    elif style == "expand":
        style_instruction = "Expand a bit while keeping the meaning."
    elif style == "keep_meaning":
        style_instruction = "Keep meaning strictly, avoid adding extra information."

    detected = None
    if source == "auto":
        detected = _detect_language_heuristic(text)

    payload_text = text
    if style_instruction:
        payload_text = f"{text}\n\nInstruction: {style_instruction}"

    cache_key = json.dumps({"text": payload_text, "source": source, "target": target, "style": style}, ensure_ascii=False)
    cached = _TRANSLATION_CACHE.get(cache_key)
    if cached is not None:
        return jsonify(
            {
                "success": True,
                "translated_text": cached,
                "source": source,
                "target": target,
                "detected_language": detected,
            }
        )

    start_ts = time.time()
    try:
        _estimate_timeout_guard(start_ts)
        translated = _translate_with_provider(payload_text, source=source, target=target)
        _estimate_timeout_guard(start_ts, max_seconds=60.0)
    except TimeoutError:
        return jsonify({"success": False, "error": "Translation timed out. Please try again."}), 504
    except Exception:
        return jsonify({"success": False, "error": "Translation failed. Please try again."}), 500

    _TRANSLATION_CACHE.set(cache_key, translated)

    return jsonify(
        {
            "success": True,
            "translated_text": translated,
            "source": source,
            "target": target,
            "detected_language": detected,
        }
    )


if __name__ == "__main__":
    app.run(debug=True, port=5001)

